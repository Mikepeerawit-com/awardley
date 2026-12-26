import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { requiredEnv } from "@/lib/env";
import { imagesBucket } from "@/lib/images/images";
import { onePixelJpeg } from "@/lib/images/one-pixel-jpeg";

import { createServiceClient } from "./service-client";

/**
 * RLS is the only thing between the anon key — which reaches the browser — and every
 * table in `public`. It is deliberately not a permission model: inside an org everyone
 * sees everything, cost and margin included. So what it has to prove is narrow and
 * total: the org boundary holds, and a disabled user reads nothing.
 *
 * This sits outside the project's route-handler seam on purpose. The policies have to
 * be right before the first handler that depends on them is written, and no handler
 * can reach them yet.
 */

const password = "correct-horse-battery-staple";

// A real database, shared across runs — every fixture is namespaced so a re-run cannot
// collide with the rows a previous one left behind.
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

const orgs: Record<"a" | "b", string> = { a: "", b: "" };
const members: Record<"a" | "mate" | "b" | "disabled", { id: string; email: string }> = {
  a: { id: "", email: `a-${run}@example.test` },
  // A second *active member of org A*. `b` is across the org boundary, so a write aimed
  // at it proves only that the boundary holds — anything about what one colleague may
  // do to another has to be asked inside a single org.
  mate: { id: "", email: `mate-${run}@example.test` },
  b: { id: "", email: `b-${run}@example.test` },
  disabled: { id: "", email: `disabled-${run}@example.test` },
};
const tenders: Record<"a" | "b", string> = { a: "", b: "" };

function anonClient(): SupabaseClient {
  return createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function signedInAs(email: string): Promise<SupabaseClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({ email, password });

  if (error) throw error;

  return client;
}

/**
 * An org, reporting in a currency of its own.
 *
 * The two fixture orgs are deliberately given *different* Reporting Currencies, and
 * neither is the column's THB default. A Tender stamped THB under an org that reports in
 * THB says nothing about where the value came from, and the guarantee the stamp exists
 * for — ADR-0036's, that the organisation answers this and the caller does not — is only
 * visible when the two possible answers differ.
 */
async function createOrg(name: string, reportingCurrency: string): Promise<string> {
  const { data, error } = await service
    .from("orgs")
    .insert({ name, reporting_currency: reportingCurrency })
    .select("id")
    .single();

  if (error) throw error;

  return data.id as string;
}

async function createMember(
  orgId: string,
  member: { id: string; email: string },
  disabledAt: string | null = null,
): Promise<void> {
  const { data, error } = await service.auth.admin.createUser({
    email: member.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  member.id = data.user.id;

  const { error: profileError } = await service.from("users").insert({
    id: member.id,
    active_org_id: orgId,
    name: member.email,
    email: member.email,
  });

  if (profileError) throw profileError;

  const { error: membershipError } = await service.from("memberships").insert({
    user_id: member.id,
    org_id: orgId,
    disabled_at: disabledAt,
  });

  if (membershipError) throw membershipError;
}

async function createTender(orgId: string, ownerId: string): Promise<string> {
  const { data, error } = await service
    .from("tenders")
    .insert({
      org_id: orgId,
      reference: `T-${run}`,
      client_name: "Bangkok General",
      title: "Examination gloves",
      date_received: "2026-08-01",
      internal_quote_deadline: "2026-08-10",
      client_submission_deadline: "2026-08-17",
      owner_user_id: ownerId,
    })
    .select("id")
    .single();

  if (error) throw error;

  return data.id as string;
}

beforeAll(async () => {
  orgs.a = await createOrg(`Org A ${run}`, "SGD");
  orgs.b = await createOrg(`Org B ${run}`, "USD");

  await createMember(orgs.a, members.a);
  await createMember(orgs.a, members.mate);
  await createMember(orgs.b, members.b);
  await createMember(orgs.a, members.disabled, "2026-08-01T00:00:00.000Z");

  tenders.a = await createTender(orgs.a, members.a.id);
  tenders.b = await createTender(orgs.b, members.b.id);
});

afterAll(async () => {
  // Ordered by the foreign keys: users are `on delete restrict` from auth, and nothing
  // cascades from orgs, so the graph has to be torn down the way it was built.
  //
  // Every id is filtered for emptiness first. A `beforeAll` that fails halfway leaves
  // the ids it never reached at "", and an empty string thrown at `deleteUser` raises
  // an invalid-UUID error *out of the hook* — which is then the only failure reported,
  // hiding the one that actually mattered and stranding the rows already created.
  const memberIds = Object.values(members)
    .map((member) => member.id)
    .filter((id) => id !== "");
  const created = (ids: Record<string, string>) =>
    Object.values(ids).filter((id) => id !== "");

  await service.from("tenders").delete().in("id", created(tenders));
  await service.from("users").delete().in("id", memberIds);

  for (const id of memberIds) {
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", created(orgs));
});

describe("reminder_deliveries", () => {
  // Written only by the cron, through the service role. What a member may do is read
  // what their own org's runs delivered — and nothing across the boundary (ADR-0034).
  let reminderId = "";

  beforeAll(async () => {
    const { data, error } = await service
      .from("reminders")
      .insert({
        org_id: orgs.b,
        tender_id: tenders.b,
        milestone: "internal_quote",
        days_before: 3,
        due_date: "2026-08-07",
        // Settled already, so the send suite's concurrent runs — which sweep every
        // org and deliver by email (ADR-0034) — leave this fixture's rows alone.
        sent: true,
      })
      .select("id")
      .single();

    if (error) throw error;

    reminderId = data.id as string;

    const { error: deliveryError } = await service.from("reminder_deliveries").insert({
      reminder_id: reminderId,
      channel: "email",
      org_id: orgs.b,
      delivered_at: "2026-08-10T01:00:00.000Z",
    });

    if (deliveryError) throw deliveryError;
  });

  it("hides another org's deliveries", async () => {
    const client = await signedInAs(members.a.email);

    const { data, error } = await client
      .from("reminder_deliveries")
      .select("reminder_id");

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("shows a member what their own org's runs delivered", async () => {
    const client = await signedInAs(members.b.email);

    const { data, error } = await client.from("reminder_deliveries").select("channel");

    expect(error).toBeNull();
    expect(data).toEqual([{ channel: "email" }]);
  });

  it("refuses a member's write even inside the org — only the cron delivers", async () => {
    const client = await signedInAs(members.b.email);

    const { error } = await client.from("reminder_deliveries").insert({
      reminder_id: reminderId,
      channel: "wecom",
      org_id: orgs.b,
      delivered_at: "2026-08-10T01:00:00.000Z",
    });

    expect(error).not.toBeNull();
  });
});

describe("row-level security", () => {
  it("shows a member only their own org's rows", async () => {
    const client = await signedInAs(members.a.email);

    const { data, error } = await client.from("tenders").select("id");

    expect(error).toBeNull();
    expect(data?.map((row) => row.id)).toEqual([tenders.a]);
  });

  it("hides another org's row even when asked for it by id", async () => {
    const client = await signedInAs(members.a.email);

    const { data } = await client.from("tenders").select("id").eq("id", tenders.b);

    expect(data).toEqual([]);
  });

  it("refuses a write into another org", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client.from("tenders").insert({
      org_id: orgs.b,
      reference: `T-${run}-smuggled`,
      client_name: "Bangkok General",
      title: "Smuggled across the boundary",
      date_received: "2026-08-01",
      internal_quote_deadline: "2026-08-10",
      client_submission_deadline: "2026-08-17",
      owner_user_id: members.b.id,
    });

    expect(error).not.toBeNull();
  });

  it("keeps the client's codes on an Item inside the org", async () => {
    const item = {
      product_name: "Example caps",
      quantity: 5,
      unit: "box",
      ordinal: 0,
      material_code: "ZX-1",
      client_request_number: "REQ-7",
    };
    const theirs = await signedInAs(members.b.email);
    const written = await theirs
      .from("tender_items")
      .insert({ ...item, org_id: orgs.b, tender_id: tenders.b })
      .select("id")
      .single();

    expect(written.error).toBeNull();

    const client = await signedInAs(members.a.email);
    const read = await client
      .from("tender_items")
      .select("material_code")
      .eq("id", written.data!.id);
    const changed = await client
      .from("tender_items")
      .update({ material_code: "ZX-2" })
      .eq("id", written.data!.id)
      .select("id");
    const smuggled = await client
      .from("tender_items")
      .insert({ ...item, org_id: orgs.b, tender_id: tenders.b });

    expect(read.data).toEqual([]);
    expect(changed.data).toEqual([]);
    expect(smuggled.error).not.toBeNull();
  });

  it("refuses to let a member move a row into another org", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("tenders")
      .update({ org_id: orgs.b })
      .eq("id", tenders.a);

    expect(error).not.toBeNull();
  });

  // The Reporting Currency is asked here, through a member's own key, rather than only
  // of the triggers in `schema.test.ts`. The stamp is `security definer` precisely so it
  // can read `orgs` under a caller whose own rights might not reach the row, and a
  // function that worked for the service role and left `reporting_currency` null for
  // everybody else would pass there and fail here. This is the seam that proves it.
  it("stamps a member's new Tender with their own org's currency", async () => {
    const client = await signedInAs(members.a.email);

    // Sent in the shape a hand-rolled client would send it — the currency included, and
    // the wrong one on purpose. There is one right answer and it is on the org row, so
    // whatever the caller supplies is overwritten rather than honoured: honouring it is
    // how a Tender ends up denominated in something no screen under it expects.
    const { data, error } = await client
      .from("tenders")
      .insert({
        org_id: orgs.a,
        client_name: "Bangkok General",
        title: "Currency the caller does not get to choose",
        date_received: "2026-08-01",
        internal_quote_deadline: "2026-08-10",
        client_submission_deadline: "2026-08-17",
        owner_user_id: members.a.id,
        reporting_currency: "USD",
      })
      .select("id, reporting_currency")
      .single();

    expect(error).toBeNull();
    expect(data?.reporting_currency).toBe("SGD");

    await service.from("tenders").delete().eq("id", data?.id);
  });

  it("keeps a Tender in the currency it opened in, whatever an update sends", async () => {
    const client = await signedInAs(members.a.email);

    // Sent alongside a legitimate edit, because that is the only way it realistically
    // arrives: a client posting back every column it read. The title has to land and the
    // currency has to not — pinning by refusing the whole update would lose honest work
    // over a column nobody meant to change, which is why `pin_tender_immutables` is
    // silent rather than an error.
    const { error } = await client
      .from("tenders")
      .update({ reporting_currency: "USD", title: "Retitled by a member" })
      .eq("id", tenders.a);

    expect(error).toBeNull();

    const { data } = await service
      .from("tenders")
      .select("reporting_currency, title")
      .eq("id", tenders.a)
      .single();

    expect(data).toEqual({
      reporting_currency: "SGD",
      title: "Retitled by a member",
    });
  });

  it("shows a disabled user nothing, including their own org", async () => {
    const client = await signedInAs(members.disabled.email);

    const { data, error } = await client.from("tenders").select("id");

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("lets no disabled user write", async () => {
    const client = await signedInAs(members.disabled.email);

    const { error } = await client.from("suppliers").insert({
      org_id: orgs.a,
      name: `Supplier ${run}`,
    });

    expect(error).not.toBeNull();
  });

  it("shows a signed-out caller nothing", async () => {
    // **Two layers stand here now, and this asserts the outer one.** Every policy in
    // this schema is `to authenticated`, so the anon key has always matched no row —
    // but until 20260825010000 it still held a table grant it could never use, and the
    // refusal came from RLS as a silent empty set. The grants migration takes the
    // privilege away, so PostgREST now refuses before RLS is consulted at all.
    //
    // The assertion is on what the caller ends up with rather than on which layer said
    // no, because both are correct answers to "shows a signed-out caller nothing" and
    // the schema is entitled to change which one it leans on. An explicit refusal is
    // the better of the two: an empty set is also what a working query over no data
    // looks like.
    const { data, error } = await anonClient().from("tenders").select("id");

    expect(data ?? []).toEqual([]);
    expect(error === null || error.code === "42501").toBe(true);
  });
});

describe("membership is not business data", () => {
  // RLS scopes rows to an org and deliberately stops there: inside one, everyone reads
  // and writes everything, cost and margin included. Three columns cannot live under
  // that rule. `is_org_admin` gates inviting (buildspec_2.md:154) and story 48 wants
  // the Org Admin to be the only person who can invite — a gate you can grant yourself
  // is not a gate. `disabled_at` is the same in reverse. `org_id` is the boundary
  // itself. Column-level privileges handle those, because they are the layer that
  // answers "which columns", where RLS answers "which rows".

  // "Refuses to let a member make themselves an Org Admin" used to be asked here, of
  // `users.is_org_admin`. The column is gone (#206) and the question moved with it: the
  // `memberships` block below asks it of the row the capability now lives on. Asked here
  // it would pass because the column does not exist, which proves nothing.

  it("refuses to let a member re-enable a disabled colleague", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      .update({ disabled_at: null })
      .eq("id", members.disabled.id);

    expect(error).not.toBeNull();
  });

  it("refuses to let a member conjure an account", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      // No `org_id`: the column is gone (#206), and a payload naming it would be refused
      // on schema grounds before the grant was ever consulted.
      .insert({
        id: crypto.randomUUID(),
        name: "Uninvited",
        email: `uninvited-${run}@example.test`,
      });

    expect(error).not.toBeNull();
  });

  it("refuses to let a member delete an account", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client.from("users").delete().eq("id", members.b.id);

    // Users are never deleted — they are soft-disabled, because a Quote records who
    // sourced it and that attribution has to survive someone leaving.
    expect(error).not.toBeNull();
  });

  it("still lets a member edit their own name and language", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      .update({ name: "Nok", locale: "zh-Hans" })
      .eq("id", members.a.id);

    expect(error).toBeNull();
  });

  it("refuses to let a member edit a colleague's name or language", async () => {
    // Their *own* org's colleague, so the org boundary is not what is being tested.
    // The column grant says which columns are writable and nothing about whose row, so
    // without a row-scoped rule `name` and `locale` are two of the org's columns rather
    // than two of your own — and flipping a colleague's `locale` switches the language
    // of their app on next load.
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      .update({ name: "Renamed by a colleague", locale: "zh-Hans" })
      .eq("id", members.mate.id);

    // PostgREST reports an update that matches no updatable row as a success over zero
    // rows, so the row itself is what has to be checked.
    expect(error).toBeNull();

    const { data } = await service
      .from("users")
      .select("name, locale")
      .eq("id", members.mate.id)
      .single();

    expect(data?.name).not.toBe("Renamed by a colleague");
    expect(data?.locale).not.toBe("zh-Hans");
  });

  it("still lets a member repaint their own app", async () => {
    // The column grant is what this asks about: `theme` joins `name` and `locale` on the
    // list of columns a member may write, or the switcher is a control that silently does
    // nothing (#133).
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      .update({ theme: "dark" })
      .eq("id", members.a.id);

    expect(error).toBeNull();
  });

  it("refuses to let a member repaint a colleague's app", async () => {
    // The other half, and the reason the two are asserted separately: a column added to
    // the grant and *not* covered by the own-row policy would pass the test above and hand
    // every signed-in browser one PostgREST call that turns a colleague's phone dark in
    // the middle of a meeting. The policy names no column, so this passes by inheritance —
    // which is exactly the claim worth pinning, since the new migration does not restate it.
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("users")
      .update({ theme: "dark" })
      .eq("id", members.mate.id);

    // A write matching no updatable row is a success over zero rows, as above.
    expect(error).toBeNull();

    const { data } = await service
      .from("users")
      .select("theme")
      .eq("id", members.mate.id)
      .single();

    expect(data?.theme).toBe("system");
  });

  it("refuses to let a member rewrite the org's settings", async () => {
    // `fx_buffer_pct` now has a screen (#123), and this is what that screen is gated
    // *against*: the write goes through a server action that checks `is_org_admin` and
    // then uses the service role. The browser's own key must still be refused, because a
    // column one PostgREST call from any signed-in member is one that silently re-prices
    // every future Quote in the org.
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("orgs")
      .update({ fx_buffer_pct: 0.5 })
      .eq("id", orgs.a);

    expect(error).not.toBeNull();
  });

  it("still lets a member read the org, for its timezone and buffer", async () => {
    const client = await signedInAs(members.a.email);

    const { data, error } = await client.from("orgs").select("timezone").eq("id", orgs.a);

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });
});

describe("memberships", () => {
  /**
   * The table every policy in the schema now turns on, and the one whose own policy has
   * to be right before any of theirs can be. `current_org_id()` reads it, so a member who
   * could write a row here could write themselves into any organisation that exists —
   * which is not a leak of one table, it is the org boundary itself.
   *
   * The checks below are the three sentences the table makes. Nothing a member does writes
   * it — neither promoting themselves in the org they are in nor conjuring a place in one
   * they are not, which are the two shapes that attempt takes; what they read is one org's
   * worth; and holding two Memberships without having said which one they are in is a
   * state that reads *nothing*, rather than one that guesses.
   */

  // Somebody the two-org case can be asked about. Every other fixture member holds one
  // Membership, which is the whole world today and exactly the case that cannot tell an
  // Active Org apart from the only org there is.
  const traveller = { id: "", email: `traveller-${run}@example.test` };

  // An organisation nobody in this suite belongs to, which is the only way to write an
  // Active Org that names somewhere the reader is not. Org A and org B are both places the
  // traveller holds, and a stale pointer at a place you hold is not stale.
  let unheld = "";

  beforeAll(async () => {
    unheld = await createOrg(`Org C ${run}`, "EUR");

    await createMember(orgs.a, traveller);

    // Written with the service role because that is the only thing that can write this
    // table at all — which is the first of the three sentences, asserted below.
    const { error } = await service
      .from("memberships")
      .insert({ user_id: traveller.id, org_id: orgs.b });

    if (error) throw error;
  });

  afterAll(async () => {
    if (traveller.id === "") return;

    // The Memberships go with the person: `memberships.user_id` is `on delete cascade`,
    // because a place somebody holds has no reading at all without them.
    await service.from("users").delete().eq("id", traveller.id);
    await service.auth.admin.deleteUser(traveller.id);

    if (unheld !== "") await service.from("orgs").delete().eq("id", unheld);
  });

  it("refuses to let a member write one", async () => {
    const client = await signedInAs(members.a.email);

    // The one that would matter: an ordinary member making themselves an Org Admin of the
    // org they are already in. It is refused twice over — `authenticated` holds no
    // `update` on the table, and the policy is `for select` — and it is written as an
    // update of their own live row so that neither half can be the only reason.
    const { error } = await client
      .from("memberships")
      .update({ is_org_admin: true })
      .eq("user_id", members.a.id);

    expect(error).not.toBeNull();
  });

  it("refuses to let a member conjure one in another org", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("memberships")
      .insert({ user_id: members.a.id, org_id: orgs.b });

    expect(error).not.toBeNull();
  });

  it("shows a member the Memberships of the org they are looking at, and no others", async () => {
    const client = await signedInAs(traveller.email);

    const { data, error } = await client.from("memberships").select("user_id, org_id");

    expect(error).toBeNull();
    // Org A's four — the three fixture members plus this one — and not the Membership
    // this very person holds of org B. A window into every org you belong to at once is
    // the thing the Active Org exists to prevent; what a member reads is one org, and it
    // is the one they are in.
    expect(new Set(data?.map((row) => row.org_id))).toEqual(new Set([orgs.a]));
    expect(new Set(data?.map((row) => row.user_id))).toEqual(
      new Set([members.a.id, members.mate.id, members.disabled.id, traveller.id]),
    );
  });

  it("shows nothing at all to somebody in two orgs pointed at a third", async () => {
    // An Active Org naming an organisation this person holds no Membership of. It is the
    // shape a stale value takes — an org they were Disabled out of, a pointer left behind
    // by a switch that raced a Disable — and the one `current_org_id()` is written to
    // answer with null rather than with a guess, because the guess would be an
    // organisation the column does not name.
    //
    // It needs *two* live Memberships to ask at all. With one, the fallback in
    // `current_org_id()` answers with it and is right to: one Membership is not a choice,
    // it is the only org there is, and no stale pointer can make it ambiguous.
    const { error: pointed } = await service
      .from("users")
      .update({ active_org_id: unheld })
      .eq("id", traveller.id);

    if (pointed) throw pointed;

    const client = await signedInAs(traveller.email);

    // Reading nothing is the right way for this to fail. The wrong way would be quietly
    // showing org A because it sorts first or was written first — a person entering a
    // Quote into an organisation they did not choose, on a screen that looks exactly like
    // the one they meant.
    const { data: theirMemberships } = await client.from("memberships").select("org_id");
    const { data: theirTenders } = await client.from("tenders").select("id");
    const { data: theirColleagues } = await client.from("users").select("id");

    expect(theirMemberships).toEqual([]);
    expect(theirTenders).toEqual([]);
    expect(theirColleagues).toEqual([]);

    // Put it back, so this block leaves the fixture as it found it rather than as a trap
    // for whatever is added below it.
    await service
      .from("users")
      .update({ active_org_id: orgs.a })
      .eq("id", traveller.id);
  });
});

describe("an organisation", () => {
  /**
   * Signing up creates one through the service role, and nothing else does (ADR-0039).
   * That sentence is only true if the browser's key cannot: the two cases below are a
   * member — a real stranger to every org but their own — and somebody signed out, each
   * trying to make an organisation exist.
   *
   * Both are refused by the **grant**, and the assertion names the code so that a policy
   * cannot be the reason. `authenticated` holds `select` on `orgs` and nothing else
   * (`20260825010000`), so the answer is `permission denied` — 42501 — rather than an
   * insert that went through and a row the policy then hid. The second shape still
   * creates an organisation, and this is the table every `org_id` in the schema points
   * at.
   */

  const conjured = `Conjured ${run}`;

  afterAll(async () => {
    // Only ever a row if one of the assertions below failed; removed so that a failure
    // reads as one failure and not as a fixture the next run trips over.
    await service.from("orgs").delete().eq("name", conjured);
  });

  it("cannot be created by a member", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client.from("orgs").insert({ name: conjured }).select("id");

    expect(error?.code).toBe("42501");
  });

  it("cannot be created by a signed-out caller", async () => {
    const { error } = await anonClient().from("orgs").insert({ name: conjured }).select("id");

    expect(error?.code).toBe("42501");
  });
});

describe("fx_rates", () => {
  // Shared reference data with no org to scope by. The only legitimate writer is the
  // daily Frankfurter fetch, which runs with the service role.
  //
  // `rate_per_eur` since #176: one EUR-relative row per currency per day answers every
  // pair from the same fetch — `per_eur[to] / per_eur[from]` — where `rate_to_thb` could
  // only ever answer one. The table stays global and unowned for the reason it always
  // was, and the reason is now stronger: an ECB reference rate is the same for everyone,
  // and a second org reporting in SGD costs no extra rows.
  beforeAll(async () => {
    await service
      .from("fx_rates")
      .upsert({ currency: "CNY", as_of: "2026-08-10", rate_per_eur: 5 });
  });

  afterAll(async () => {
    // fx_rates is keyed by (currency, as_of), not by anything run-scoped, so it is the
    // one fixture here that a parallel or repeated run could collide on.
    await service
      .from("fx_rates")
      .delete()
      .eq("as_of", "2026-08-10")
      .in("currency", ["CNY", "USD"]);
  });

  it("is readable by any member", async () => {
    const client = await signedInAs(members.a.email);

    const { data, error } = await client
      .from("fx_rates")
      .select("rate_per_eur")
      .eq("currency", "CNY")
      .eq("as_of", "2026-08-10");

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("is not writable from the browser's key", async () => {
    // A bad write here corrupts the rate every subsequent Quote freezes at entry.
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("fx_rates")
      .insert({ currency: "USD", as_of: "2026-08-10", rate_per_eur: 1 });

    expect(error).not.toBeNull();
  });

  it("cannot have a rate rewritten by a member", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("fx_rates")
      .update({ rate_per_eur: 999 })
      .eq("currency", "CNY")
      .eq("as_of", "2026-08-10");

    // Refused outright since 20260825010000: `fx_rates` carries a read-only policy, and
    // the grants migration now matches it with a read-only *privilege*, so the write is
    // rejected rather than silently matching zero updatable rows. Either answer leaves
    // the rate alone, which is the thing that actually matters — so the rate is checked
    // below regardless, exactly as it was when the refusal was the quiet kind.
    expect(error === null || error.code === "42501").toBe(true);

    const { data } = await service
      .from("fx_rates")
      .select("rate_per_eur")
      .eq("currency", "CNY")
      .eq("as_of", "2026-08-10")
      .single();

    expect(Number(data?.rate_per_eur)).toBe(5);
  });

  it("shows a disabled user no rates either", async () => {
    const client = await signedInAs(members.disabled.email);

    const { data } = await client.from("fx_rates").select("rate_per_eur");

    expect(data).toEqual([]);
  });
});

describe("plans", () => {
  // Reference data with no owner, in exactly the posture `fx_rates` has above, and for a
  // sharper reason: a plan is what caps this organisation, so a plan a member could edit
  // is a cap a member could lift. Every signed-in member reads them — their own screens
  // are shaped by one — and the only writer is the service role, which is what a Stripe
  // webhook (#180) will hold.
  //
  // The seeded rows are read and never written here: `free` and `paid` are shared by
  // every suite in the run, and a write that succeeded when it should not have would be
  // the kind of failure that shows up in somebody else's file.
  it("is readable by any member", async () => {
    const client = await signedInAs(members.a.email);

    const { data, error } = await client
      .from("plans")
      .select("id, open_tender_cap, money_layer")
      .eq("id", "free");

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("cannot have a new tier conjured from the browser's key", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("plans")
      .insert({ id: `conjured-${run}`, open_tender_cap: 999, money_layer: true });

    expect(error).not.toBeNull();

    const { data } = await service.from("plans").select("id").eq("id", `conjured-${run}`);

    expect(data).toEqual([]);
  });

  it("cannot have a cap lifted by the member it caps", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client
      .from("plans")
      .update({ open_tender_cap: null, membership_cap: null })
      .eq("id", "free");

    // The same two acceptable answers `fx_rates` has: refused outright by the grant, or
    // silently matching no updatable row. Either leaves the tier alone, which is the part
    // that matters — so the row is read back regardless.
    expect(error === null || error.code === "42501").toBe(true);

    const { data } = await service
      .from("plans")
      .select("open_tender_cap, membership_cap")
      .eq("id", "free")
      .single();

    expect(data?.open_tender_cap).not.toBeNull();
    expect(data?.membership_cap).not.toBeNull();
  });

  it("shows a disabled user no plans either", async () => {
    // The policy asks `current_org_id() is not null`, which a Disabled Membership does
    // not answer — so somebody who has been let go cannot read what their old org is on.
    const client = await signedInAs(members.disabled.email);

    const { data } = await client.from("plans").select("id");

    expect(data).toEqual([]);
  });
});

/**
 * The one value in this schema the org boundary is not enough for.
 *
 * Everywhere else, "inside an org everyone sees everything" is the deliberate design —
 * cost and margin included. The Group Robot's webhook is different in kind: it is a
 * bearer credential, and anyone holding it can post to the company WeCom group *as the
 * app*. So the question here is not whether the org boundary holds. It is whether a
 * perfectly ordinary, active member of the org that owns the row can reach it at all.
 *
 * They must not. Not to read it — the URL is the credential, and it reaches nothing
 * less than the whole company's group chat. And not to write it either: an unnoticed
 * repoint is worse than a leak, because every reminder and Digest the org sends would
 * keep reporting success while arriving somewhere nobody is watching.
 */
describe("the Group Robot's webhook", () => {
  const webhook = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret-${run}`;

  async function storedWebhook(): Promise<string | null> {
    const { data } = await service
      .from("group_robots")
      .select("webhook_url")
      .eq("org_id", orgs.a)
      .maybeSingle();

    return data?.webhook_url ?? null;
  }

  beforeAll(async () => {
    const { error } = await service
      .from("group_robots")
      .insert({ org_id: orgs.a, webhook_url: webhook });

    if (error) throw error;
  });

  it("cannot be read by a member of the org that owns it", async () => {
    const client = await signedInAs(members.a.email);

    const { data } = await client.from("group_robots").select("webhook_url");

    // Asserted on the value, not just the row count: whether the database refuses with
    // a permission error or hands back an empty set, what must never happen is the URL
    // arriving at something holding the anon key.
    expect(data ?? []).toEqual([]);
    expect(JSON.stringify(data ?? [])).not.toContain(`secret-${run}`);
  });

  it("cannot be read across the org boundary either", async () => {
    const client = await signedInAs(members.b.email);

    const { data } = await client.from("group_robots").select("webhook_url");

    expect(data ?? []).toEqual([]);
  });

  it("cannot be repointed by a member", async () => {
    // The dangerous write. It would not look like an attack or like a bug: every send
    // afterwards still returns errcode 0, from a group nobody is reading.
    const client = await signedInAs(members.mate.email);

    await client
      .from("group_robots")
      .update({ webhook_url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=theirs" })
      .eq("org_id", orgs.a);

    // PostgREST reports an update matching no updatable row as a success over zero
    // rows, so the stored value is what has to be checked.
    await expect(storedWebhook()).resolves.toBe(webhook);
  });

  it("cannot be given to an org that has none", async () => {
    const client = await signedInAs(members.b.email);

    await client
      .from("group_robots")
      .insert({ org_id: orgs.b, webhook_url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=theirs" });

    const { data } = await service.from("group_robots").select("org_id").eq("org_id", orgs.b);

    expect(data ?? []).toEqual([]);
  });

  it("cannot be deleted by a member", async () => {
    // Deleting it silences the org without a trace: nothing is misconfigured, there is
    // simply no robot any more.
    const client = await signedInAs(members.a.email);

    await client.from("group_robots").delete().eq("org_id", orgs.a);

    await expect(storedWebhook()).resolves.toBe(webhook);
  });
});

describe("the images bucket", () => {
  // One private bucket holds every image the app stores — Reference Images now, Quote
  // Photos next — with the path carrying the org boundary: `{org_id}/{entity}/{id}/…`
  // (A13). Storage has no `org_id` column to write a policy against, so the leading
  // path segment *is* the tenancy check, and a naming convention that nothing enforces
  // is not one. Everything below asks the database the way the browser's anon key
  // would, because that is the only key a signed upload URL is ever minted with.
  // Every path any test here names, so the bucket is left as it was found: nothing
  // cascades from an org into Storage, and `afterAll` only tears down rows.
  const objects: string[] = [];

  const objectIn = (orgId: string, tenderId: string) => {
    const path = `${orgId}/tenders/${tenderId}/${crypto.randomUUID()}.jpg`;

    objects.push(path);

    return path;
  };

  it("lets a member upload into their own org's folder through a signed URL", async () => {
    const client = await signedInAs(members.a.email);
    const path = objectIn(orgs.a, tenders.a);

    const { data: signed, error: signError } = await client.storage
      .from(imagesBucket)
      .createSignedUploadUrl(path);

    expect(signError).toBeNull();

    // The browser's half. It carries the token and no session at all, which is the
    // whole point of the route: the upload leaves the phone for Storage directly.
    const { error: uploadError } = await client.storage
      .from(imagesBucket)
      .uploadToSignedUrl(path, signed!.token, onePixelJpeg());

    expect(uploadError).toBeNull();
  });

  it("refuses to sign an upload into another org's folder", async () => {
    const client = await signedInAs(members.a.email);

    const { error } = await client.storage
      .from(imagesBucket)
      .createSignedUploadUrl(objectIn(orgs.b, tenders.b));

    expect(error).not.toBeNull();
  });

  it("will not sign a read of another org's object", async () => {
    const path = objectIn(orgs.b, tenders.b);
    const { error: seedError } = await service.storage
      .from(imagesBucket)
      .upload(path, onePixelJpeg(), { contentType: "image/jpeg" });

    expect(seedError).toBeNull();

    const client = await signedInAs(members.a.email);
    const { error } = await client.storage.from(imagesBucket).createSignedUrl(path, 60);

    expect(error).not.toBeNull();
  });

  it("will not sign an upload for a disabled user", async () => {
    // `current_org_id()` is null for them, and `= null` is null rather than true, so the
    // same policy that scopes an org also ends a disabled member's uploads.
    const client = await signedInAs(members.disabled.email);

    const { error } = await client.storage
      .from(imagesBucket)
      .createSignedUploadUrl(objectIn(orgs.a, tenders.a));

    expect(error).not.toBeNull();
  });

  afterAll(async () => {
    if (objects.length > 0) await service.storage.from(imagesBucket).remove(objects);
  });

  it("is not public", async () => {
    // A public bucket serves every object to anyone who can guess a uuid, and these are
    // a client's Reference Images and a supplier's price evidence.
    const { data } = await service.storage.getBucket(imagesBucket);

    expect(data?.public).toBe(false);
  });
});
