import "server-only";

import { randomInt } from "node:crypto";

import type { User } from "@supabase/supabase-js";

import { membershipCapReached } from "@/lib/org/members";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";

import { normaliseEmail } from "./attempt-limit";
import { currentUser } from "./session";

export const inviteRefusals = [
  "not_admin",
  "other_org",
  "plan_limit",
  "rate_limit",
  "already_invited",
  "other_role",
  "send_failed",
] as const;

export type InviteRefusal = (typeof inviteRefusals)[number];

export type InviteResult =
  | { ok: true; userId: string }
  | { ok: false; reason: InviteRefusal };

/** How many Invites one organisation may send in any 24 hours (#227). */
export const inviteDailyLimit = 20;

const dayMs = 24 * 60 * 60 * 1000;

/** How often, and how many times, an Invite looks whether the one ahead of it has finished. */
const pendingPollMs = 250;
const pendingPolls = 12;

/**
 * How long a new place is held by the request that is making it. Longer than any request
 * may run, so a hold that has passed has nobody left behind it.
 *
 * Kept in the profile's `created_at`, which is ahead of the clock until the Invite is over.
 */
export const inviteHoldMs = 10 * 60 * 1000;

type Service = ReturnType<typeof createServiceClient>;

/**
 * How an invitation can end, as the Org Admin sees it: the refusals, the send that
 * worked, and the form's own empty-field case.
 *
 * Success is in the list alongside the failures on purpose. An outcome rendering as a
 * key leaves the admin unable to tell a sent invitation from a silent failure — and the
 * person waiting to be invited has no way to ask. `messages.test.ts` walks this.
 */
export const inviteStatuses = [...inviteRefusals, "sent", "incomplete"] as const;

export type InviteStatus = (typeof inviteStatuses)[number];

export const wecomUserIdRefusals = ["not_admin", "other_org", "not_found", "taken"] as const;

export type WecomUserIdRefusal = (typeof wecomUserIdRefusals)[number];

/** How saving a WeCom userid can end. Walked by `messages.test.ts`. */
export const wecomUserIdStatuses = [...wecomUserIdRefusals, "saved"] as const;

export type WecomUserIdStatus = (typeof wecomUserIdStatuses)[number];

/**
 * Invite a colleague by email.
 *
 * Accounts exist only by invitation: there is no self-signup, and `enable_signup` is
 * off at the platform level rather than merely unlinked from the UI. `is_org_admin`
 * gates this and nothing else — it confers no extra visibility.
 *
 * The gate is enforced here rather than only in the page that renders the form, because
 * a server action is a public HTTP endpoint. Anyone signed in can POST to it.
 *
 * `accountant` is the role of the place that is made. Somebody with an open place here in the
 * other role is not sent theirs again: the role is changed in People, where it can be refused.
 */
export async function invite(
  {
    email,
    name,
    accountant = false,
    shownOrgId,
  }: { email: string; name: string; accountant?: boolean; shownOrgId?: string },
  store: SessionCookieStore,
  instant: Date,
): Promise<InviteResult> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller?.isOrgAdmin) {
    return { ok: false, reason: "not_admin" };
  }

  const service = createServiceClient();
  const address = normaliseEmail(email);
  let known = await profileAt(service, address, caller.orgId, instant);

  // A place here that is still being made may yet be taken back. So it is waited for before
  // the plan is asked, and everything below goes by what is there then.
  if (known && known !== "unread" && known.openHere && known.held) {
    known = await profileSoon(service, address, caller.orgId, instant);
  }

  if (known === "unread") return { ok: false, reason: "send_failed" };
  if (known?.openHere && known.accountantHere !== accountant) {
    return { ok: false, reason: "other_role" };
  }

  // **Before anything is written** (ADR-0040): a refusal must cost no auth write, so the
  // count happens while there is still nothing to undo. Somebody who already holds an open
  // place here is counted already, and sending theirs again adds nobody.
  if (!known?.openHere && (await membershipCapReached(caller.orgId))) {
    return { ok: false, reason: "plan_limit" };
  }

  const slot = await takeInviteSlot(service, caller.orgId, instant);

  if (!slot.ok) return slot;

  // An open place here is only ever sent again, so a new one always has the plan's yes.
  const result = known && (known.openHere || !(known.unfinished || known.held))
    ? await sendAgain(service, address, known)
    : await inviteNew(service, { address, name, accountant, orgId: caller.orgId }, instant);

  // Nothing was sent, so nothing is counted.
  if (!result.ok) await service.from("invite_sends").delete().eq("id", slot.id);

  return result;
}

/** Somebody the address already belongs to. */
type Known = {
  id: string;
  /** Holds a place in the inviting organisation, and neither it nor the account is Disabled. */
  openHere: boolean;
  /** That place is an accountant's. */
  accountantHere: boolean;
  /** Holds no place anywhere: the Invite that wrote this is under way, or stopped half way. */
  unfinished: boolean;
  /** Another Invite is still making this place, and takes it back if its email is refused. */
  held: boolean;
  /** When that hold passes or was let go, exactly as the database gives it. */
  heldUntil: string;
};

/** Whose address this is, whatever capitals it was saved with, or `null` for nobody's. */
async function profileAt(
  service: Service,
  address: string,
  orgId: string,
  instant: Date,
): Promise<Known | null | "unread"> {
  const { data, error } = await service
    .from("users")
    .select("id, email, created_at, disabled_at, memberships(org_id, disabled_at, is_accountant)")
    .ilike("email", address.replace(/[\\%_]/g, "\\$&"));

  if (error) return "unread";

  // Compared here as well, because an address may hold a `*`, which the API reads as a
  // wildcard and cannot be told not to.
  const profile = data.find((row) => normaliseEmail(row.email) === address);

  if (!profile) return null;

  return {
    id: profile.id,
    openHere:
      profile.disabled_at === null &&
      profile.memberships.some((place) => place.org_id === orgId && place.disabled_at === null),
    accountantHere: profile.memberships.some(
      (place) => place.org_id === orgId && place.is_accountant,
    ),
    unfinished: profile.disabled_at === null && profile.memberships.length === 0,
    held: Date.parse(profile.created_at) > instant.getTime(),
    heldUntil: profile.created_at,
  };
}

/**
 * Invite an address that already belongs to somebody.
 *
 * Sent only to a person with an open place here. Everybody else gets the one answer, and
 * the auth server is not asked, because asking replaces the link they were sent before.
 * Whether that person has joined is the auth server's to say: it refuses once they have.
 *
 * Nothing is undone when this fails: every row here was there before.
 */
async function sendAgain(
  service: Service,
  address: string,
  known: Known,
): Promise<InviteResult> {
  if (!known.openHere) return { ok: false, reason: "already_invited" };
  // Nothing is sent for a place that may yet be taken back.
  if (known.held) return { ok: false, reason: "send_failed" };

  const { data, error } = await service.auth.admin.inviteUserByEmail(address);

  if (error) {
    return { ok: false, reason: alreadyRegistered(error) ? "already_invited" : "send_failed" };
  }

  // Another id is a new account with no place: theirs was withdrawn since it was read.
  return data.user.id === known.id
    ? { ok: true, userId: known.id }
    : { ok: false, reason: "send_failed" };
}

/**
 * Invite an address nobody has yet, or finish an Invite for it that stopped half way.
 *
 * **One request at a time writes for an address.** Of several at once exactly one creates
 * the account, or the profile, or picks up an unfinished one. It holds the place until
 * its email has gone or been refused; the others wait for that and write and send nothing
 * before. So a place is taken back only while nobody else has been written to about it.
 *
 * An error from a write is not proof that nothing was written, because the answer may
 * have been lost. What cannot be read is left standing, and can be invited again.
 */
async function inviteNew(
  service: Service,
  {
    address,
    name,
    accountant,
    orgId,
  }: { address: string; name: string; accountant: boolean; orgId: string },
  instant: Date,
): Promise<InviteResult> {
  const failed = { ok: false, reason: "send_failed" } as const;
  // This request's own hold on the profile, so that it never takes back another's.
  const hold = holdFrom(instant);
  const created = await service.auth.admin.createUser({ email: address });
  const ours = created.data.user !== null;
  let userId = created.data.user?.id ?? "";
  let sentBefore: string | undefined;
  let pickedUp: Known | null = null;

  /** Somebody else has the address: what holds for theirs, once it is written. */
  const goByTheirs = async () => {
    const theirs = await profileSoon(service, address, orgId, instant);

    return theirs && theirs !== "unread" && !theirs.unfinished
      ? sendAgain(service, address, theirs)
      : failed;
  };

  if (!ours) {
    // Refused outright, as a mistyped address is. Two at once can also end in a 5xx.
    if (!alreadyRegistered(created.error) && (created.error?.status ?? 500) < 500) return failed;

    const other = await profileSoon(service, address, orgId, instant);

    if (other === "unread") return failed;
    if (other && !other.unfinished) return sendAgain(service, address, other);

    if (other?.held) return failed;

    const account = await accountAt(service, address);

    if (!account) return failed;
    if (account.email_confirmed_at) return { ok: false, reason: "already_invited" };

    userId = account.id;
    sentBefore = account.confirmation_sent_at;
    pickedUp = other;
  }

  if (pickedUp) {
    // The one that stopped may have been another organisation's, under another name. This
    // is a claim, because it is made on the profile exactly as it was read: of several
    // that read it, one finds it so, and nobody does once it has become a place.
    const { data, error } = await service
      .from("users")
      .update({ name, active_org_id: orgId, created_at: hold })
      .eq("id", userId)
      .eq("created_at", pickedUp.heldUntil)
      .select("id");

    if (error || data.length === 0) return goByTheirs();
  } else {
    const { error } = await service.from("users").insert({
      id: userId,
      name,
      email: address,
      created_at: hold,
      // The Active Org, defaulted to the org the Membership below is of — the one org this
      // new account holds a place in (ADR-0037). `setup.ts` does the same for the first
      // admin; only the switcher ever changes it afterwards.
      active_org_id: orgId,
      // `locale` is left null deliberately: first start-up asks rather than inferring.
    });

    if (error?.code === "23505") return goByTheirs();
    if (error) {
      await undo();

      return failed;
    }
  }

  // Takes back what this Invite wrote and nothing else, or the address could never be
  // invited again. The place goes with the profile. An Invite that was picked up stays as
  // it is: its profile was there before, and a place on it can be invited again.
  async function undo() {
    if (pickedUp) return letGo();

    await service.from("users").delete().eq("id", userId).eq("created_at", hold);

    // The database refuses this while anybody's profile still stands on the account.
    if (ours) await service.auth.admin.deleteUser(userId);
  }

  /** The place stays. Lost, this only makes the next Invite wait for the hold to pass. */
  async function letGo() {
    await service
      .from("users")
      .update({ created_at: instant.toISOString() })
      .eq("id", userId)
      .eq("created_at", hold);
  }

  // An Invite grants Membership — of the org the admin is looking at, and only that.
  // `is_org_admin` is not written and so defaults false: becoming an Org Admin is a
  // separate deliberate act by an existing one (CONTEXT.md, **Invite**), and
  // `conventions.test.ts` holds this file to never spelling the column with a colon.
  const { error: membershipError } = await service
    .from("memberships")
    .insert({ user_id: userId, org_id: orgId, is_accountant: accountant });

  if (membershipError) {
    await undo();

    return failed;
  }

  const { error: sendError } = await service.auth.admin.inviteUserByEmail(address);

  if (!sendError) {
    await letGo();

    return { ok: true, userId };
  }

  const { data: account } = await service.auth.admin.getUserById(userId);

  // It went and the answer was lost.
  if (account.user && account.user.confirmation_sent_at !== sentBefore) {
    await letGo();

    return { ok: true, userId };
  }

  // Undone only when the auth server has said no. Without its answer the email may still
  // be on its way, so the place stays for it.
  if (account.user && !unanswered(sendError)) await undo();
  else await letGo();

  return failed;
}

/** When a hold taken now passes, told apart from another's in the same millisecond. */
function holdFrom(instant: Date): string {
  const passes = new Date(instant.getTime() + inviteHoldMs);

  return passes.toISOString().replace("Z", `${String(randomInt(1000)).padStart(3, "0")}Z`);
}

/**
 * The account an address has, read from the auth server's own list. Asking it for a link
 * would say so too, and would replace the one somebody was sent.
 */
async function accountAt(service: Service, address: string): Promise<User | null> {
  const perPage = 1000;

  for (let page = 1; ; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage });

    if (error) return null;

    const account = data.users.find((user) => user.email === address);

    if (account || data.users.length < perPage) return account ?? null;
  }
}

/** Whether the auth server never answered, or only something in front of it did. */
function unanswered({ status }: { status?: number }): boolean {
  return !status || [502, 503, 504].includes(status);
}

/** {@link profileAt}, waiting for an Invite under way to be over. */
async function profileSoon(service: Service, address: string, orgId: string, instant: Date) {
  for (let poll = 0; ; poll++) {
    const profile = await profileAt(service, address, orgId, instant);

    if (profile === "unread" || poll === pendingPolls) return profile;
    if (profile && !profile.unfinished && !profile.held) return profile;

    await new Promise((resolve) => setTimeout(resolve, pendingPollMs));
  }
}

/** The auth server's way of saying an address has an account. `signup.ts` reads the same. */
function alreadyRegistered(error: { code?: string; message: string } | null): boolean {
  return (
    error?.code === "email_exists" ||
    (error?.message.includes("already been registered") ?? false)
  );
}

/**
 * Log this Invite against the organisation's day, or refuse it.
 *
 * Written first and counted second, so parallel requests can never pass the limit
 * between them: at worst two racing for the last place are both refused. Anything the
 * database will not answer is a refusal, because a limit that fails open is no limit.
 */
async function takeInviteSlot(
  service: Service,
  orgId: string,
  instant: Date,
): Promise<{ ok: true; id: string } | { ok: false; reason: InviteRefusal }> {
  const { data: slot, error } = await service
    .from("invite_sends")
    .insert({ org_id: orgId, sent_at: instant.toISOString() })
    .select("id")
    .single();

  if (error !== null || !slot) return { ok: false, reason: "send_failed" };

  const { count, error: countError } = await service
    .from("invite_sends")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .gt("sent_at", new Date(instant.getTime() - dayMs).toISOString());

  if (countError === null && count !== null && count <= inviteDailyLimit) {
    return { ok: true, id: slot.id };
  }

  await service.from("invite_sends").delete().eq("id", slot.id);

  return {
    ok: false,
    reason: countError !== null || count === null ? "send_failed" : "rate_limit",
  };
}

/**
 * Set a colleague's WeCom userid, copied by hand from the WeCom console under
 * Contacts → member → Account.
 *
 * It is not a login credential and confers nothing; it is only the handle the group
 * robot needs to @mention someone. Admin-gated because it is a field about somebody
 * else's account, and because a typo drops that one person from every reminder silently.
 */
export async function setWecomUserid(
  {
    userId,
    wecomUserid,
    shownOrgId,
  }: { userId: string; wecomUserid: string | null; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<{ ok: true } | { ok: false; reason: WecomUserIdRefusal }> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { ok: false, reason: "other_org" };
  if (!caller?.isOrgAdmin) {
    return { ok: false, reason: "not_admin" };
  }

  const service = createServiceClient();

  // The boundary is read before the write rather than expressed inside it, which is the
  // one structural change here. A WeCom userid is a column on the person — it follows them
  // between organisations exactly as their name does — so the row being written is still
  // the `users` row, and there is no `org_id` on the update to scope it with any more. What
  // scopes it is this: an admin may set it for a colleague who holds a Membership of the
  // org the admin is looking at, and for nobody else.
  //
  // Live or ended, deliberately. A Disabled colleague is @-mentioned by nothing, but the
  // People screen still lists them and still offers the field — a userid corrected after
  // somebody has left is the fix that makes readmitting them work first time.
  const { data: membership } = await service
    .from("memberships")
    .select("user_id")
    .eq("user_id", userId)
    .eq("org_id", caller.orgId)
    .maybeSingle();

  if (!membership) return { ok: false, reason: "not_found" };

  const { data, error } = await service
    .from("users")
    .update({ wecom_userid: wecomUserid })
    .eq("id", userId)
    .select("id");

  if (error !== null) {
    return { ok: false, reason: error.code === "23505" ? "taken" : "not_found" };
  }

  return data.length === 1 ? { ok: true } : { ok: false, reason: "not_found" };
}
