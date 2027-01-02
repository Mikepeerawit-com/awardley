import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, memoryCookieStore } from "@/lib/supabase/session-client";

import { invite, inviteDailyLimit, setWecomUserid, inviteHoldMs } from "./invite";
import { joinWithInvite } from "./invite-join";
import { signIn } from "./session";

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

/** When every Invite here is sent. The log the daily limit counts is dated from it. */
const instant = new Date("2026-12-27T09:00:00Z");

/**
 * The plan both of this suite's orgs are on — this run's own row, never a seeded one.
 *
 * `free` allows three Memberships and both orgs here are smaller than that, so the
 * default would have left the cap silently untested rather than in the way. It is a row
 * of its own anyway, for the reason every fixture in this repo is run-scoped: `free` and
 * `paid` are read by every suite running in parallel, and a test that put a number on
 * either would fail somebody else's org.
 */
const planId = `plan-${run}`;

const admin = { id: "", email: `admin-${run}@example.test` };
const member = { id: "", email: `member-${run}@example.test` };
const otherOrgAdmin = { id: "", email: `other-admin-${run}@example.test` };

let orgId = "";
let otherOrgId = "";

// Anything an invite creates, so it can be removed however the test ended.
const invited: string[] = [];

async function createOrg(name: string): Promise<string> {
  const { data, error } = await service
    .from("orgs")
    .insert({ name, plan_id: planId })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

/** Puts a cap on this suite's own plan for the length of one test, or takes it off. */
async function capMembershipsAt(cap: number | null): Promise<void> {
  const { error } = await service
    .from("plans")
    .update({ membership_cap: cap })
    .eq("id", planId);

  if (error) throw error;
}

/** Fills an org's log with Invites sent `hoursAgo`, without sending one. */
async function logSends(org: string, count: number, hoursAgo: number): Promise<void> {
  const sentAt = new Date(instant.getTime() - hoursAgo * 60 * 60 * 1000).toISOString();
  const { error } = await service
    .from("invite_sends")
    .insert(Array.from({ length: count }, () => ({ org_id: org, sent_at: sentAt })));

  if (error) throw error;
}

async function sendsLogged(org: string): Promise<number> {
  const { count, error } = await service
    .from("invite_sends")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org);

  if (error) throw error;

  return count ?? 0;
}

/** Lets every request to this path be carried out, and loses its answer. */
function loseAnswersFrom(path: string): void {
  const real = globalThis.fetch;

  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await real(input, init);
    const { pathname } = new URL(input instanceof Request ? input.url : input);

    if (init?.method === "POST" && pathname === path) throw new TypeError("fetch failed");

    return response;
  });
}

/** An account and a profile with no place, as another organisation's Invite may leave them. */
async function unfinishedInvite(email: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email });

  if (error) throw error;

  invited.push(data.user.id);

  const { error: profileError } = await service.from("users").insert({
    id: data.user.id,
    active_org_id: otherOrgId,
    name: "Left behind",
    email,
    created_at: new Date(instant.getTime() + inviteHoldMs).toISOString(),
  });

  if (profileError) throw profileError;

  return data.user.id;
}

/** Once nobody can still be writing what {@link unfinishedInvite} left. */
const later = new Date(instant.getTime() + inviteHoldMs + 1);

async function profileAndPlaces(id: string) {
  const { data, error } = await service
    .from("users")
    .select("name, active_org_id, memberships(org_id)")
    .eq("id", id)
    .single();

  if (error) throw error;

  return data;
}

/** The one-use token in the newest Invite the local mailbox holds for this address. */
async function emailedToken(email: string): Promise<string> {
  const mailbox = "http://127.0.0.1:54324/api/v1";
  const found = await fetch(`${mailbox}/search?query=${encodeURIComponent(`to:${email}`)}`);
  const { messages } = (await found.json()) as { messages: { ID: string }[] };
  const message = await fetch(`${mailbox}/message/${messages[0].ID}`);
  const { HTML } = (await message.json()) as { HTML: string };

  return /token_hash=([^&"]+)/.exec(HTML)?.[1] ?? "";
}

/** Ends or restores somebody's Membership behind the app's back, as a fixture. */
async function setDisabled(
  who: { id: string },
  disabledAt: string | null,
): Promise<void> {
  const { error } = await service
    .from("memberships")
    .update({ disabled_at: disabledAt })
    .eq("user_id", who.id)
    .eq("org_id", orgId);

  if (error) throw error;
}

async function createMember(
  org: string,
  who: { id: string; email: string },
  isOrgAdmin: boolean,
): Promise<void> {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service.from("users").insert({
    id: who.id,
    active_org_id: org,
    name: who.email,
    email: who.email,
    // By the clock these Invites are sent at, like everything else here.
    created_at: instant.toISOString(),
  });

  if (profileError) throw profileError;

  const { error: membershipError } = await service.from("memberships").insert({
    user_id: who.id,
    org_id: org,
    is_org_admin: isOrgAdmin,
  });

  if (membershipError) throw membershipError;
}

async function signedInAs(email: string) {
  const store = memoryCookieStore();
  const result = await signIn({ email, password }, store);

  if (!result.ok) throw new Error(`could not sign in as ${email}`);

  return store;
}

beforeAll(async () => {
  const { error } = await service.from("plans").insert({
    id: planId,
    open_tender_cap: null,
    membership_cap: null,
    photos_per_item_cap: null,
    money_layer: true,
  });

  if (error) throw error;

  orgId = await createOrg(`Invite ${run}`);
  otherOrgId = await createOrg(`Invite other ${run}`);

  await createMember(orgId, admin, true);
  await createMember(orgId, member, false);
  await createMember(otherOrgId, otherOrgAdmin, true);
});

afterEach(async () => {
  vi.unstubAllGlobals();

  // Uncapped again, and everybody back where the fixture put them, so that a test about
  // the plan cannot change what any later test's org looks like.
  await capMembershipsAt(null);
  await setDisabled(member, null);
  await service.from("invite_sends").delete().in("org_id", [orgId, otherOrgId]);

  if (invited.length === 0) return;

  await service.from("users").delete().in("id", invited);

  for (const id of invited) {
    await service.auth.admin.deleteUser(id);
  }

  invited.length = 0;
});

afterAll(async () => {
  const ids = [admin.id, member.id, otherOrgAdmin.id].filter((id) => id !== "");

  await service.from("users").delete().in("id", ids);

  for (const id of ids) {
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", [orgId, otherOrgId].filter(Boolean));

  // After the orgs: `orgs.plan_id` references this row, and a plan dropped while an org
  // still points at it makes the teardown report a foreign key instead of the suite.
  await service.from("plans").delete().eq("id", planId);
});

describe("invite", () => {
  it("lets an Org Admin invite a colleague", async () => {
    const store = await signedInAs(admin.email);

    const result = await invite(
      { email: `new-${run}@example.test`, name: "Nok" },
      store,
      instant,
    );

    expect(result.ok).toBe(true);

    if (result.ok) invited.push(result.userId);
  });

  it("gives the invitee a profile in the inviter's org, with no locale yet", async () => {
    const store = await signedInAs(admin.email);

    const result = await invite(
      { email: `profile-${run}@example.test`, name: "Nok" },
      store,
      instant,
    );

    if (!result.ok) throw new Error("invite failed");

    invited.push(result.userId);

    const { data } = await service
      .from("users")
      .select("name, locale")
      .eq("id", result.userId)
      .single();

    expect(data).toEqual({ name: "Nok", locale: null });

    const { data: membership } = await service
      .from("memberships")
      .select("org_id, is_org_admin")
      .eq("user_id", result.userId)
      .single();

    expect(membership).toEqual({ org_id: orgId, is_org_admin: false });
  });

  it("refuses a member who is not an Org Admin", async () => {
    // The action is a public endpoint. Hiding the form is not the gate.
    const store = await signedInAs(member.email);

    const result = await invite(
      { email: `refused-${run}@example.test`, name: "Nobody" },
      store,
      instant,
    );

    expect(result).toEqual({ ok: false, reason: "not_admin" });
  });

  it("refuses a caller with no session at all", async () => {
    const result = await invite(
      { email: `anon-${run}@example.test`, name: "Nobody" },
      memoryCookieStore(),
      instant,
    );

    expect(result).toEqual({ ok: false, reason: "not_admin" });
  });

  it("creates no account when it refuses", async () => {
    const email = `refused-${run}@example.test`;
    const store = await signedInAs(member.email);

    await invite({ email, name: "Nobody" }, store, instant);

    const { data } = await service.from("users").select("id").eq("email", email);

    expect(data).toEqual([]);
  });

  it("reports an address that already has an account", async () => {
    const store = await signedInAs(admin.email);

    const result = await invite({ email: member.email, name: "Again" }, store, instant);

    expect(result).toEqual({ ok: false, reason: "already_invited" });
  });

  it("makes an accountant's place when it is for one, and does not change the role of a place", async () => {
    const store = await signedInAs(admin.email);
    const email = `accountant-${run}@example.test`;
    const first = await invite({ email, name: "Somsri", accountant: true }, store, instant);

    if (!first.ok) throw new Error(`invite failed: ${first.reason}`);

    invited.push(first.userId);

    const role = async () =>
      (await service.from("memberships").select("is_accountant").eq("user_id", first.userId)).data;

    expect(await role()).toEqual([{ is_accountant: true }]);
    expect(await invite({ email, name: "Somsri" }, store, instant)).toEqual({ ok: false, reason: "other_role" });
    expect(await role()).toEqual([{ is_accountant: true }]);
  });

  it("sends an open Invite again, on a full plan too, and adds nobody", async () => {
    const store = await signedInAs(admin.email);
    const email = `again-${run}@example.test`;
    const first = await invite({ email, name: "Nok" }, store, instant);

    if (!first.ok) throw new Error(`invite failed: ${first.reason}`);

    invited.push(first.userId);
    await capMembershipsAt(3);

    // Two at once, and in other capitals.
    const again = { email: email.toUpperCase(), name: "Nok" };
    const sent = await Promise.all([invite(again, store, instant), invite(again, store, instant)]);

    expect(sent).toEqual([first, first]);
    expect(await sendsLogged(orgId)).toBe(3);

    const { data } = await service
      .from("users")
      .select("name, memberships(org_id, disabled_at)")
      .ilike("email", email);

    expect(data).toEqual([{ name: "Nok", memberships: [{ org_id: orgId, disabled_at: null }] }]);

    // A place that has ended is not an open Invite.
    await setDisabled({ id: first.userId }, "2026-09-01T00:00:00Z");
    await capMembershipsAt(null);
    expect(await invite(again, store, instant)).toEqual({ ok: false, reason: "already_invited" });
  });

  it("keeps the first organisation's Invite when another invites the same address", async () => {
    const here = await signedInAs(admin.email);
    const elsewhere = await signedInAs(otherOrgAdmin.email);
    const email = `both-${run}@example.test`;
    const lastSent = async (id: string) =>
      (await service.auth.admin.getUserById(id)).data.user?.confirmation_sent_at;

    const first = await invite({ email, name: "Nok" }, here, instant);

    if (!first.ok) throw new Error(`invite failed: ${first.reason}`);

    invited.push(first.userId);

    const sentAt = await lastSent(first.userId);
    const refused = { ok: false, reason: "already_invited" };

    expect(sentAt).toBeDefined();
    expect(
      await invite({ email: email.toUpperCase(), name: "Nok" }, elsewhere, instant),
    ).toEqual(refused);
    expect(await lastSent(first.userId)).toBe(sentAt);
    expect(await sendsLogged(otherOrgId)).toBe(0);

    // At the same moment, one of them has the address and the other hears the same answer.
    const race = { email: `moment-${run}@example.test`, name: "Nok" };
    const results = await Promise.all([
      invite(race, here, instant),
      invite({ ...race, email: race.email.toUpperCase() }, elsewhere, instant),
    ]);

    for (const result of results) if (result.ok) invited.push(result.userId);

    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(results).toContainEqual(refused);
  });

  it("can invite an address again after the answer to its profile was lost", async () => {
    const email = `half-${run}@example.test`;

    loseAnswersFrom("/rest/v1/users");
    expect(
      await invite({ email, name: "Nok" }, await signedInAs(otherOrgAdmin.email), instant),
    ).toEqual({ ok: false, reason: "send_failed" });
    vi.unstubAllGlobals();

    const again = await invite({ email, name: "Noi" }, await signedInAs(admin.email), instant);

    if (!again.ok) throw new Error(`invite failed: ${again.reason}`);

    invited.push(again.userId);

    expect(await profileAndPlaces(again.userId)).toEqual({
      name: "Noi",
      active_org_id: orgId,
      memberships: [{ org_id: orgId }],
    });
  });

  it("lets one organisation finish an Invite that stopped half way", { timeout: 20_000 }, async () => {
    const email = `claimed-${run}@example.test`;
    const id = await unfinishedInvite(email);
    const here = { store: await signedInAs(admin.email), org: orgId, name: "Noi" };
    const elsewhere = { store: await signedInAs(otherOrgAdmin.email), org: otherOrgId, name: "Nid" };
    const from = ({ store, name }: typeof here, at: Date) => invite({ email, name }, store, at);

    // Whoever was writing it may still be.
    expect(await from(here, instant)).toEqual({ ok: false, reason: "send_failed" });
    expect((await profileAndPlaces(id)).memberships).toEqual([]);

    // Both at once, while nobody's places can be read.
    const real = globalThis.fetch;

    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET" && String(input).includes("/rest/v1/memberships")
        ? Response.json({ message: "oops" }, { status: 500 })
        : real(input, init),
    );

    await Promise.all([from(here, later), from(elsewhere, later)]);
    vi.unstubAllGlobals();

    const { name, active_org_id, memberships } = await profileAndPlaces(id);
    const [winner, loser] = active_org_id === orgId ? [here, elsewhere] : [elsewhere, here];

    expect({ name, memberships }).toEqual({
      name: winner.name,
      memberships: [{ org_id: winner.org }],
    });
    expect(await from(winner, later)).toEqual({ ok: true, userId: id });
    expect(await from(loser, later)).toEqual({ ok: false, reason: "already_invited" });
  });

  it("keeps a colleague's Invite when another for the same person fails", { timeout: 20_000 }, async () => {
    const email = `colleagues-${run}@example.test`;
    const id = await unfinishedInvite(email);
    const store = await signedInAs(admin.email);
    const real = globalThis.fetch;
    let writes = 0;

    // The second write to the profile is refused, once the first Invite has had time to go.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== "PATCH" || ++writes === 1) return real(input, init);

      await new Promise((resolve) => setTimeout(resolve, 1000));

      return Response.json({ message: "oops" }, { status: 500 });
    });

    const both = [1, 2].map(() => invite({ email, name: "Noi" }, store, later));

    expect(await Promise.all(both)).toContainEqual({ ok: true, userId: id });
    vi.unstubAllGlobals();

    expect((await profileAndPlaces(id)).memberships).toEqual([{ org_id: orgId }]);
    await expect(joinWithInvite(await emailedToken(email), memoryCookieStore())).resolves.toEqual({
      ok: true,
    });
  });

  it("sends nothing for a place while the Invite that is making it is running", { timeout: 20_000 }, async () => {
    const email = `overtaken-${run}@example.test`;
    const store = await signedInAs(admin.email);
    const real = globalThis.fetch;
    const failed = { ok: false, reason: "send_failed" };
    const colleague: unknown[] = [];

    // The place is written, a colleague invites the same person, and then the answer is lost.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await real(input, init);

      if (init?.method === "POST" && String(input).includes("/rest/v1/memberships")) {
        vi.stubGlobal("fetch", real);
        colleague.push(await invite({ email, name: "Noi" }, store, instant));
        throw new TypeError("fetch failed");
      }

      return response;
    });

    expect(await invite({ email, name: "Noi" }, store, instant)).toEqual(failed);
    expect(colleague).toEqual([failed]);
    await expect(emailedToken(email)).rejects.toThrow();

    // And the next one leads to a place.
    const sent = await invite({ email, name: "Noi" }, store, instant);

    if (!sent.ok) throw new Error(`invite failed: ${sent.reason}`);

    invited.push(sent.userId);

    expect((await profileAndPlaces(sent.userId)).memberships).toEqual([{ org_id: orgId }]);
    await expect(joinWithInvite(await emailedToken(email), memoryCookieStore())).resolves.toEqual({
      ok: true,
    });
  });

  it("leaves nobody behind when two Invites at once are both refused", { timeout: 20_000 }, async () => {
    const email = `refused-twice-${run}@example.test`;
    const store = await signedInAs(admin.email);
    const real = globalThis.fetch;
    const failed = { ok: false, reason: "send_failed" };
    const second: unknown[] = [];
    let emails = 0;

    await capMembershipsAt(3);

    // The first email's refusal arrives only once the second Invite has ended.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("/auth/v1/invite")) return real(input, init);
      if (++emails === 1) second.push(await invite({ email, name: "Noi" }, store, instant));

      return Response.json({ message: "oops" }, { status: 500 });
    });

    expect(await invite({ email, name: "Noi" }, store, instant)).toEqual(failed);
    expect(second).toEqual([failed]);
    vi.unstubAllGlobals();

    const { data } = await service.from("users").select("id").eq("email", email);

    expect(data).toEqual([]);

    // So the last place on the plan is free for somebody else.
    const other = await invite({ email: `free-${run}@example.test`, name: "Nok" }, store, instant);

    expect(other.ok).toBe(true);

    if (other.ok) invited.push(other.userId);
  });

  it("asks the plan again once the place it waited for is gone", { timeout: 20_000 }, async () => {
    const email = `seat-${run}@example.test`;
    const store = await signedInAs(admin.email);
    const real = globalThis.fetch;

    // One seat is free, and the address has an account with no profile.
    await capMembershipsAt(3);

    const { data: account, error } = await service.auth.admin.createUser({ email });

    if (error) throw error;

    invited.push(account.user.id);

    let again: ReturnType<typeof invite> | undefined;
    let sawThePlace = () => {};
    const placeSeen = new Promise<void>((resolve) => (sawThePlace = resolve));

    // The first email is refused once the second Invite has read the place being made.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.includes("/auth/v1/invite") && !again) {
        again = invite({ email, name: "Noi" }, store, instant);
        await placeSeen;

        return Response.json({ message: "oops" }, { status: 500 });
      }

      const response = await real(input, init);

      if (again && url.includes("email=ilike.")) sawThePlace();

      return response;
    });

    expect(await invite({ email, name: "Noi" }, store, instant)).toEqual({
      ok: false,
      reason: "send_failed",
    });

    // Somebody else takes the seat while the second Invite waits.
    const other = await invite({ email: `taken-${run}@example.test`, name: "Nok" }, store, instant);

    if (!other.ok) throw new Error(`invite failed: ${other.reason}`);

    invited.push(other.userId);

    expect(await again).toEqual({ ok: false, reason: "plan_limit" });
    expect(await sendsLogged(orgId)).toBe(1);

    const { data } = await service.from("users").select("id").eq("email", email);

    expect(data).toEqual([]);
  });

  it("leaves one organisation the place when its email is refused and another waits", { timeout: 20_000 }, async () => {
    const email = `waiting-${run}@example.test`;
    const id = await unfinishedInvite(email);
    const here = await signedInAs(admin.email);
    const elsewhere = await signedInAs(otherOrgAdmin.email);
    const real = globalThis.fetch;
    const refused = () => Response.json({ message: "oops" }, { status: 500 });
    let finished = () => {};
    const firstIsDone = new Promise<void>((resolve) => (finished = resolve));
    let emails = 0;
    let waited = false;

    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (init?.method === "DELETE" && url.includes("/rest/v1/memberships")) return refused();
      if (url.includes("/auth/v1/invite") && ++emails === 1) return refused();
      // The other one has read the unfinished profile, and asks for it only now.
      if (init?.method === "PATCH" && String(init.body).includes(otherOrgId)) {
        waited = true;
        await firstIsDone;
      }

      return real(input, init);
    });

    const first = invite({ email, name: "Noi" }, here, later).finally(() => finished());
    const second = invite({ email, name: "Nid" }, elsewhere, later);

    expect(await first).toEqual({ ok: false, reason: "send_failed" });
    expect(await second).toEqual({ ok: false, reason: "already_invited" });
    expect(waited).toBe(true);
    vi.unstubAllGlobals();

    expect(await profileAndPlaces(id)).toEqual({
      name: "Noi",
      active_org_id: orgId,
      memberships: [{ org_id: orgId }],
    });
    expect(await invite({ email, name: "Noi" }, here, later)).toEqual({ ok: true, userId: id });
  });

  it("keeps the place when the email went and the answer was lost", { timeout: 15_000 }, async () => {
    const email = `lost-${run}@example.test`;

    // An account with no profile, as an Invite that stopped earlier leaves one.
    const { data, error } = await service.auth.admin.createUser({ email });

    if (error) throw error;

    invited.push(data.user.id);

    const store = await signedInAs(admin.email);

    loseAnswersFrom("/auth/v1/invite");
    expect(await invite({ email, name: "Nok" }, store, instant)).toEqual({
      ok: true,
      userId: data.user.id,
    });
    vi.unstubAllGlobals();

    const { data: places } = await service
      .from("memberships")
      .select("org_id")
      .eq("user_id", data.user.id);

    expect(places).toEqual([{ org_id: orgId }]);
    await expect(joinWithInvite(await emailedToken(email), memoryCookieStore())).resolves.toEqual({
      ok: true,
    });
  });

  /**
   * The plan's cap on live Memberships, at the way in (ADR-0040).
   *
   * The org is two people and the plan allows two, which is the shape the cap is
   * interesting in: the refusal is about the *next* one, so nothing an organisation
   * already has is touched by it.
   */
  describe("the plan's cap on Memberships", () => {
    it("refuses a third colleague on a plan that allows two", async () => {
      await capMembershipsAt(2);

      const result = await invite(
        { email: `capped-${run}@example.test`, name: "Nok" },
        await signedInAs(admin.email),
        instant,
      );

      expect(result).toEqual({ ok: false, reason: "plan_limit" });
    });

    it("mints no account when it refuses, so the address is still invitable", async () => {
      // The cap is asked *before* `inviteUserByEmail`, and this is the whole reason it
      // has to be. An auth account created and then found to be over the plan cannot be
      // taken back cleanly — a second attempt at the same address comes back
      // `already_invited` forever, and the colleague has an invitation email either way.
      //
      // Proved through the address itself, because the auth account is the half the
      // profile read below cannot see: Supabase answers `already_invited` for an address
      // that already has one, so an invitation that goes through afterwards is an account
      // that was never minted.
      const email = `unminted-${run}@example.test`;
      const store = await signedInAs(admin.email);

      await capMembershipsAt(2);
      await invite({ email, name: "Nok" }, store, instant);

      const { data } = await service.from("users").select("id").eq("email", email);

      expect(data).toEqual([]);

      await setDisabled(member, "2026-09-01T00:00:00Z");

      const second = await invite({ email, name: "Nok" }, store, instant);

      expect(second.ok).toBe(true);

      if (second.ok) invited.push(second.userId);
    });

    it("counts the live Memberships only, so Disabling somebody frees their place", async () => {
      // A colleague who has left keeps every row they ever owned — nobody is deleted —
      // and occupies nothing the plan counts. That is what makes "Disable somebody, or
      // upgrade" a sentence an admin can act on rather than a demand for money.
      await capMembershipsAt(2);
      await setDisabled(member, "2026-09-01T00:00:00Z");

      const result = await invite(
        { email: `freed-${run}@example.test`, name: "Nok" },
        await signedInAs(admin.email),
        instant,
      );

      expect(result.ok).toBe(true);

      if (result.ok) invited.push(result.userId);
    });

    it("refuses nothing on a plan with no cap", async () => {
      // Null is how the row says uncapped, and the suite's plan is left that way.
      const result = await invite(
        { email: `uncapped-${run}@example.test`, name: "Nok" },
        await signedInAs(admin.email),
        instant,
      );

      expect(result.ok).toBe(true);

      if (result.ok) invited.push(result.userId);
    });
  });

  describe("the limit on Invites in any 24 hours", () => {
    async function inviteSomebody(name: string) {
      const email = `${name}-${run}@example.test`;
      const result = await invite(
        { email, name: "Nok" },
        await signedInAs(admin.email),
        instant,
      );

      if (result.ok) invited.push(result.userId);

      return result;
    }

    it("refuses the twenty-first, mints no account and logs nothing for it", async () => {
      await logSends(orgId, inviteDailyLimit, 23);

      expect(await inviteSomebody("over")).toEqual({ ok: false, reason: "rate_limit" });
      expect(await sendsLogged(orgId)).toBe(20);

      // An address that already had an account would answer `already_invited`.
      await service.from("invite_sends").delete().eq("org_id", orgId);
      expect((await inviteSomebody("over")).ok).toBe(true);
    });

    it("forgets an Invite once 24 hours have passed", async () => {
      await logSends(orgId, inviteDailyLimit - 1, 23);
      await logSends(orgId, 1, 24);

      expect((await inviteSomebody("twentieth")).ok).toBe(true);
    });

    it("counts each organisation on its own", async () => {
      await logSends(otherOrgId, inviteDailyLimit, 1);

      expect((await inviteSomebody("own-count")).ok).toBe(true);
    });

    it("lets no more than the limit through when requests arrive together", async () => {
      await logSends(orgId, inviteDailyLimit - 1, 1);

      const results = await Promise.all(["a", "b", "c"].map((n) => inviteSomebody(`race-${n}`)));

      expect(results.filter((result) => result.ok).length).toBeLessThanOrEqual(1);
      expect(await sendsLogged(orgId)).toBeLessThanOrEqual(inviteDailyLimit);
    });

    it("logs the Invites that were sent, and only those", async () => {
      expect((await inviteSomebody("logged")).ok).toBe(true);
      expect(await sendsLogged(orgId)).toBe(1);

      const store = await signedInAs(admin.email);
      expect(await invite({ email: member.email, name: "Again" }, store, instant)).toEqual({
        ok: false,
        reason: "already_invited",
      });

      await capMembershipsAt(2);
      expect(await inviteSomebody("capped-log")).toEqual({ ok: false, reason: "plan_limit" });
      expect(await sendsLogged(orgId)).toBe(1);
    });

    it("keeps the log closed to everybody signed in, the Org Admin included", async () => {
      const client = createSessionClient(await signedInAs(admin.email));

      expect((await client.from("invite_sends").select("id")).error?.code).toBe("42501");
      expect(
        (await client.from("invite_sends").delete().eq("org_id", orgId)).error?.code,
      ).toBe("42501");
    });
  });
});

describe("setWecomUserid", () => {
  it("lets an Org Admin set it by hand", async () => {
    const store = await signedInAs(admin.email);

    const result = await setWecomUserid(
      { userId: member.id, wecomUserid: `NokW-${run}` },
      store,
    );

    expect(result).toEqual({ ok: true });

    const { data } = await service
      .from("users")
      .select("wecom_userid")
      .eq("id", member.id)
      .single();

    expect(data?.wecom_userid).toBe(`NokW-${run}`);
  });

  it("refuses a member who is not an Org Admin", async () => {
    const store = await signedInAs(member.email);

    const result = await setWecomUserid(
      { userId: admin.id, wecomUserid: "Sneaky" },
      store,
    );

    expect(result).toEqual({ ok: false, reason: "not_admin" });
  });

  it("refuses to reach into another org", async () => {
    const store = await signedInAs(otherOrgAdmin.email);

    const result = await setWecomUserid(
      { userId: member.id, wecomUserid: "Reached" },
      store,
    );

    expect(result).toEqual({ ok: false, reason: "not_found" });
  });
});
