import type { SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { signIn } from "@/lib/auth/session";
import { imagesBucket } from "@/lib/images/images";
import { onePixelJpeg } from "@/lib/images/one-pixel-jpeg";
import { recordQuotePhotos } from "@/lib/images/quote-photos";
import { recordReferenceImages } from "@/lib/images/reference-images";
import { addTenderItems, createTender, removeTenderItem } from "@/lib/tenders/tenders";

import { planCapRefusal } from "./plan-cap-refusal";
import { createServiceClient } from "./service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "./session-client";

/**
 * The plan's caps, asked of the database itself (ADR-0040). Every write under test is a
 * signed-in member's own. The service client only stages, and is exempt, which is how a fixture stands over a cap.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);
const service = createServiceClient();

// Rows of this suite's own: the seeded `free` and `paid` are never written by a test.
const cappedPlan = `caps-${run}`;
const uncappedPlan = `caps-${run}-none`;

const member = { id: "", email: `caps-${run}@example.test` };
let orgId = "";
let otherOrgId = "";
let supplierId = "";
let store: SessionCookieStore;
let client: SupabaseClient;

const objects: string[] = [];

function tenderRow(org = orgId) {
  return {
    org_id: org,
    client_name: "Bangkok General",
    title: "Examination gloves",
    date_received: "2026-08-01",
    internal_quote_deadline: "2026-08-10",
    client_submission_deadline: "2026-08-17",
    owner_user_id: member.id,
  };
}

function image() {
  return {
    org_id: orgId,
    storage_path: `${orgId}/caps/${crypto.randomUUID()}.jpg`,
    uploaded_by_user_id: member.id,
  };
}

const decided = { outcome: "won", outcome_at: "2026-08-20T00:00:00.000Z" };
const undecided = { outcome: null, outcome_at: null };

async function staged(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id;
}

function itemRow(tenderId: string, outcome: typeof decided | typeof undecided = undecided) {
  return {
    id: crypto.randomUUID(),
    org_id: orgId,
    tender_id: tenderId,
    ordinal: 0,
    product_name: "Nitrile gloves",
    quantity: 500,
    unit: "box of 50",
    ...outcome,
  };
}

/** A Tender with one Item per Outcome given, staged past the caps. */
async function stagedTender(...outcomes: (typeof decided | typeof undecided)[]) {
  const tenderId = await staged("tenders", tenderRow());
  const itemIds: string[] = [];

  for (const outcome of outcomes) {
    const row = { ...itemRow(tenderId, outcome), ordinal: itemIds.length };

    itemIds.push(await staged("tender_items", row));
  }

  return { tenderId, itemIds };
}

async function stagedQuote(tenderItemId: string): Promise<string> {
  return staged("quotes", {
    org_id: orgId,
    tender_item_id: tenderItemId,
    supplier_id: supplierId,
    created_by_user_id: member.id,
    unit_price: 125.5,
    currency: "THB",
    quoted_unit: "box of 50",
    fx_rate_mid: 1,
    fx_rate_applied: 1,
    fx_rate_as_of: "2026-08-18",
    match_type: "exact",
    quoted_at: "2026-08-18",
  });
}

/** What the database said to a write: the SQLSTATE it refused with, or `ok`. */
async function answer(write: PromiseLike<{ error: { code: string } | null }>) {
  return (await write).error?.code ?? "ok";
}

const openTender = (org = orgId) => answer(client.from("tenders").insert(tenderRow(org)));

async function rowsIn(table: string) {
  return (await service.from(table).select("id").eq("org_id", orgId)).data?.length;
}

async function putOnPlan(planId: string) {
  const { error } = await service.from("orgs").update({ plan_id: planId }).eq("id", orgId);

  if (error) throw error;
}

beforeAll(async () => {
  const caps = { membership_cap: null, money_layer: false };
  const { error: planError } = await service.from("plans").insert([
    { id: cappedPlan, open_tender_cap: 1, photos_per_item_cap: 2, ...caps },
    { id: uncappedPlan, open_tender_cap: null, photos_per_item_cap: null, ...caps },
  ]);

  if (planError) throw planError;

  orgId = await staged("orgs", { name: `Caps ${run}`, plan_id: cappedPlan });
  otherOrgId = await staged("orgs", { name: `Caps other ${run}`, plan_id: cappedPlan });

  const { email } = member;
  const account = { email, password, email_confirm: true };
  const { data, error } = await service.auth.admin.createUser(account);

  if (error) throw error;

  member.id = data.user.id;
  await staged("users", { id: member.id, active_org_id: orgId, name: email, email });

  const membership = { user_id: member.id, org_id: orgId };
  const { error: membershipError } = await service.from("memberships").insert(membership);

  if (membershipError) throw membershipError;

  supplierId = await staged("suppliers", { org_id: orgId, name: `Ace ${run}` });

  store = memoryCookieStore();
  const signedIn = await signIn({ email, password }, store);

  if (!signedIn.ok) throw new Error("could not sign in");

  client = createSessionClient(store);
});

beforeEach(() => putOnPlan(cappedPlan));

afterEach(async () => {
  await service.from("tenders").delete().in("org_id", [orgId, otherOrgId]);
});

afterAll(async () => {
  if (objects.length > 0) await service.storage.from(imagesBucket).remove(objects);

  await service.from("tenders").delete().in("org_id", [orgId, otherOrgId]);
  await service.from("suppliers").delete().eq("org_id", orgId);
  await service.from("users").delete().eq("id", member.id);
  await service.auth.admin.deleteUser(member.id);
  await service.from("orgs").delete().in("id", [orgId, otherOrgId]);
  await service.from("plans").delete().in("id", [cappedPlan, uncappedPlan]);
});

describe("opening a Tender", () => {
  it("refuses the one past the cap, until the first is decided", async () => {
    // A Tender with no Items yet is open, which is what every Tender is as it is inserted.
    expect(await openTender()).toBe("ok");
    expect(await openTender()).toBe(planCapRefusal);

    await service.from("tenders").delete().eq("org_id", orgId);
    await stagedTender(undecided);
    expect(await openTender()).toBe(planCapRefusal);

    await service.from("tender_items").update(decided).eq("org_id", orgId);
    expect(await openTender()).toBe("ok");
  });

  it("refuses a multi-row insert that crosses the cap whole", async () => {
    const both = client.from("tenders").insert([tenderRow(), tenderRow()]);

    expect(await answer(both)).toBe(planCapRefusal);
    expect(await rowsIn("tenders")).toBe(0);
  });

  it("lets exactly one of two simultaneous inserts through", async () => {
    // Several rounds, because one could be serialised by luck.
    for (let round = 0; round < 5; round += 1) {
      const answers = await Promise.all([openTender(), openTender()]);

      expect(answers.sort()).toEqual([planCapRefusal, "ok"]);
      await service.from("tenders").delete().eq("org_id", orgId);
    }
  });

  it("leaves another organisation's row to RLS, even when that one is full", async () => {
    // In both organisations and looking at this one, so that no foreign key can refuse first.
    const membershipId = await staged("memberships", {
      user_id: member.id,
      org_id: otherOrgId,
    });
    const tenderId = await staged("tenders", tenderRow(otherOrgId));

    try {
      expect(await openTender(otherOrgId)).toBe("42501");
    } finally {
      // The Tender first: its Owner's Membership cannot go while it names them.
      await service.from("tenders").delete().eq("id", tenderId);
      await service.from("memberships").delete().eq("id", membershipId);
    }
  });

  it("holds the service role to nothing", async () => {
    await stagedTender(undecided);
    await stagedTender(undecided);

    expect(await rowsIn("tenders")).toBe(2);
  });
});

describe("an Item's Outcome", () => {
  /** How many rows a member's own update reached, or what refused it. */
  async function setOutcome(to: typeof decided | typeof undecided, itemIds: string[]) {
    const written = client.from("tender_items").update(to).in("id", itemIds);
    const { data, error } = await written.select("id");

    return error?.code ?? data?.length;
  }

  it("cannot be cleared on a decided Tender when the cap is reached", async () => {
    await stagedTender(undecided);
    const { itemIds } = await stagedTender(decided);

    expect(await setOutcome(undecided, itemIds)).toBe(planCapRefusal);

    // With the other one decided there is room, and the same act goes through.
    await service.from("tender_items").update(decided).eq("org_id", orgId);
    expect(await setOutcome(undecided, itemIds)).toBe(1);
  });

  it("cannot be cleared on two decided Tenders in one statement at a cap of one", async () => {
    const [one, two] = [await stagedTender(decided), await stagedTender(decided)];

    expect(await setOutcome(undecided, [...one.itemIds, ...two.itemIds])).toBe(
      planCapRefusal,
    );
  });

  it("can be cleared on a Tender that is already open, which adds nothing", async () => {
    const { itemIds } = await stagedTender(undecided, decided);

    expect(await setOutcome(undecided, [itemIds[1]])).toBe(1);
  });

  it("cannot reopen a decided Tender by way of a move between Tenders", async () => {
    const open = await stagedTender(undecided, undecided);
    const closed = await stagedTender(decided);
    const update = (itemId: string, change: Record<string, unknown>) =>
      client.from("tender_items").update(change).eq("id", itemId).select("tender_id");

    // An undecided Item stays on the open Tender it was entered on.
    expect(await update(open.itemIds[0], { tender_id: closed.tenderId })).toMatchObject({
      error: null,
      data: [{ tender_id: open.tenderId }],
    });

    // Naming an open Tender while clearing the Outcome does not pass for being on one.
    const disguised = update(closed.itemIds[0], { ...undecided, tender_id: open.tenderId });

    expect(await answer(disguised)).toBe(planCapRefusal);
  });

  it("can be recorded while over the cap", async () => {
    const { itemIds } = await stagedTender(undecided);
    await stagedTender(undecided);

    expect(await setOutcome(decided, itemIds)).toBe(1);
  });
});

describe("adding and deleting Items", () => {
  const add = (...rows: ReturnType<typeof itemRow>[]) =>
    answer(client.from("tender_items").insert(rows));
  const remove = (...itemIds: string[]) =>
    answer(client.from("tender_items").delete().in("id", itemIds));
  const product = { productName: "Gauze", description: null, quantity: 1, unit: "roll" };

  it("refuses an undecided Item on a decided Tender at the cap, whole batch and all", async () => {
    const open = await stagedTender(undecided);
    const { tenderId } = await stagedTender(decided);

    expect(await add(itemRow(tenderId))).toBe(planCapRefusal);
    expect(await add(itemRow(tenderId, decided), itemRow(tenderId))).toBe(planCapRefusal);
    // Beside an Item for a Tender that is open, too.
    expect(await add(itemRow(open.tenderId), itemRow(tenderId))).toBe(planCapRefusal);
    expect(await rowsIn("tender_items")).toBe(2);

    // An Item already decided reopens nothing.
    expect(await add(itemRow(tenderId, decided))).toBe("ok");
  });

  it("lets a decided Tender be reopened by an Item while there is room", async () => {
    const { tenderId } = await stagedTender(decided);

    expect(await add(itemRow(tenderId), itemRow(tenderId))).toBe("ok");
    // It is the one open Tender now, and takes more.
    expect(await add(itemRow(tenderId))).toBe("ok");
    expect(await openTender()).toBe(planCapRefusal);
  });

  it("refuses to reopen two decided Tenders in one insert at a cap of one", async () => {
    const [one, two] = [await stagedTender(decided), await stagedTender(decided)];

    expect(await add(itemRow(one.tenderId), itemRow(two.tenderId))).toBe(planCapRefusal);
    expect(await rowsIn("tender_items")).toBe(2);
  });

  it("cannot be passed by adding an Item and clearing an Outcome in one upsert", async () => {
    await stagedTender(undecided);
    const { tenderId, itemIds } = await stagedTender(decided);
    const added = itemRow(tenderId);
    const cleared = { ...itemRow(tenderId), id: itemIds[0] };

    for (const rows of [
      [added, cleared],
      [cleared, added],
    ]) {
      expect(await answer(client.from("tender_items").upsert(rows))).toBe(planCapRefusal);
    }
  });

  it("takes many Items on an open or a new Tender, at the cap and over it", async () => {
    const open = await stagedTender(undecided, decided);
    const many = (tenderId: string) => Array.from({ length: 500 }, () => itemRow(tenderId));

    expect(await add(...many(open.tenderId))).toBe("ok");

    // A second open Tender puts the organisation over. It has no Items yet, as a Tender
    // being recorded has none when its Items arrive.
    const fresh = await stagedTender();

    expect(await add(...many(fresh.tenderId))).toBe("ok");
    expect(await add(itemRow(open.tenderId), itemRow(fresh.tenderId))).toBe("ok");
  });

  it("refuses to delete a decided Tender's last Item at the cap, and not under it", async () => {
    const open = await stagedTender(undecided);
    const { itemIds } = await stagedTender(decided, decided);

    expect(await remove(...itemIds)).toBe(planCapRefusal);
    expect(await remove(itemIds[0])).toBe("ok");
    expect(await remove(itemIds[1])).toBe(planCapRefusal);
    expect(await rowsIn("tender_items")).toBe(2);

    // An open Tender's last Item adds nothing by going: it was open and still is.
    expect(await remove(open.itemIds[0])).toBe("ok");

    await service.from("tenders").delete().eq("id", open.tenderId);
    expect(await remove(itemIds[1])).toBe("ok");
  });

  it("lets whole Tenders be deleted at the cap and over it", async () => {
    await stagedTender(undecided);
    const over = await stagedTender(undecided);
    const [one, two] = [await stagedTender(decided), await stagedTender(decided, decided)];
    const deleted = (...ids: string[]) =>
      answer(client.from("tenders").delete().in("id", ids));

    expect(await deleted(one.tenderId)).toBe("ok");
    expect(await deleted(two.tenderId, over.tenderId)).toBe("ok");
    expect(await rowsIn("tenders")).toBe(1);
  });

  it("is answered plan_limit by the app, which otherwise works as before", async () => {
    const recorded = await createTender(
      {
        clientName: "Bangkok General",
        title: "Consumables",
        dateReceived: "2026-08-01",
        internalQuoteDeadline: "2026-08-20",
        clientSubmissionDeadline: "2026-08-28",
        expectedDecisionDate: null,
        ownerUserId: member.id,
        notes: null,
        items: [product, product, product],
      },
      store,
    );

    if (!recorded.ok) throw new Error(recorded.reason);

    const { tenderId, itemIds } = await stagedTender(decided);
    const addTo = (id: string) => addTenderItems({ tenderId: id, items: [product] }, store);

    expect(await addTo(recorded.tenderId)).toMatchObject({ ok: true });
    expect(await addTo(tenderId)).toEqual({ ok: false, reason: "plan_limit" });
    // The app never empties a Tender, at the cap or under it.
    expect(await removeTenderItem(itemIds[0], store)).toEqual({
      ok: false,
      reason: "last_item",
    });

    await service.from("tenders").delete().eq("id", recorded.tenderId);
    expect(await addTo(tenderId)).toMatchObject({ ok: true });
  });
});

describe("photos", () => {
  it("caps Quote Photos per Item, across every Quote on it", async () => {
    const { itemIds } = await stagedTender(undecided, undecided);
    const [first, second, elsewhere] = [
      await stagedQuote(itemIds[0]),
      await stagedQuote(itemIds[0]),
      await stagedQuote(itemIds[1]),
    ];
    const add = (quoteId: string, count = 1) =>
      answer(
        client
          .from("quote_photos")
          .insert(Array.from({ length: count }, () => ({ ...image(), quote_id: quoteId }))),
      );

    expect(await add(first, 3)).toBe(planCapRefusal);
    expect(await rowsIn("quote_photos")).toBe(0);

    expect(await add(first, 2)).toBe("ok");
    expect(await add(first)).toBe(planCapRefusal);
    expect(await add(second)).toBe(planCapRefusal);
    expect(await add(elsewhere)).toBe("ok");
  });

  it("caps Reference Images at the per-Item figure times the Items, placed or not", async () => {
    const one = await stagedTender(undecided);
    const two = await stagedTender(undecided, undecided);
    const add = (tenderId: string, count: number, itemId: string | null = null) =>
      answer(
        client.from("reference_images").insert(
          Array.from({ length: count }, () => ({
            ...image(),
            tender_id: tenderId,
            tender_item_id: itemId,
          })),
        ),
      );

    expect(await add(one.tenderId, 1, one.itemIds[0])).toBe("ok");
    expect(await add(one.tenderId, 1)).toBe("ok");
    expect(await add(one.tenderId, 1)).toBe(planCapRefusal);

    expect(await add(two.tenderId, 4)).toBe("ok");
    expect(await add(two.tenderId, 1)).toBe(planCapRefusal);
  });

  it("cannot be moved to where there is no room, but can still be placed", async () => {
    const { tenderId, itemIds } = await stagedTender(undecided, undecided);
    const elsewhere = await stagedTender(undecided);
    const [from, to] = [await stagedQuote(itemIds[0]), await stagedQuote(itemIds[1])];
    const photo = await staged("quote_photos", { ...image(), quote_id: from });
    const reference = await staged("reference_images", { ...image(), tender_id: tenderId });
    /** What the row holds after a member's own update reached it. */
    async function after(table: string, id: string, change: Record<string, string>) {
      const written = client.from(table).update(change).eq("id", id);
      const { data, error } = await written.select(Object.keys(change)[0]).single();

      return error ?? data;
    }

    expect(await after("quote_photos", photo, { quote_id: to })).toEqual({ quote_id: from });
    expect(await after("quotes", from, { tender_item_id: itemIds[1] })).toEqual({
      tender_item_id: itemIds[0],
    });
    expect(
      await after("reference_images", reference, { tender_id: elsewhere.tenderId }),
    ).toEqual({ tender_id: tenderId });

    const placed = { tender_item_id: itemIds[1] };
    expect(await after("reference_images", reference, placed)).toEqual(placed);
  });

  it("answers plan_limit when the room went between signing and recording", async () => {
    const { tenderId, itemIds } = await stagedTender(undecided);
    const quoteId = await stagedQuote(itemIds[0]);
    const photo = `${orgId}/quotes/${quoteId}/late.jpg`;
    const reference = `${orgId}/tenders/${tenderId}/late.jpg`;

    // Uploaded, as a signed batch is by the time the phone reports back.
    for (const path of [photo, reference]) {
      const { error } = await service.storage.from(imagesBucket).upload(path, onePixelJpeg());

      if (error) throw error;
      objects.push(path);
    }

    // Somebody else fills both.
    for (let taken = 0; taken < 2; taken += 1) {
      await staged("quote_photos", { ...image(), quote_id: quoteId });
      await staged("reference_images", { ...image(), tender_id: tenderId });
    }

    const refused = { ok: false, reason: "plan_limit" };
    const answers = [
      await recordQuotePhotos({ quoteId, storagePaths: [photo] }, store),
      await recordReferenceImages({ tenderId, storagePaths: [reference] }, store),
    ];

    expect(answers).toEqual([refused, refused]);
  });
});

describe("a plan", () => {
  it("whose caps are null refuses nothing", async () => {
    await putOnPlan(uncappedPlan);

    const { tenderId, itemIds } = await stagedTender(decided);
    const quote_id = await stagedQuote(itemIds[0]);
    const three = [image(), image(), image()];
    const results = [
      await client.from("tenders").insert([tenderRow(), tenderRow(), tenderRow()]),
      await client.from("tender_items").update(undecided).eq("id", itemIds[0]),
      await client.from("quote_photos").insert(three.map((row) => ({ ...row, quote_id }))),
      await client
        .from("reference_images")
        .insert(three.map((row) => ({ ...row, tender_id: tenderId }))),
    ];

    expect(results.map((result) => result.error)).toEqual([null, null, null, null]);
  });

  it("that shrinks leaves what is over it readable and editable, and refuses the next", async () => {
    await putOnPlan(uncappedPlan);

    const { itemIds } = await stagedTender(undecided);
    await stagedTender(undecided);
    const quote_id = await stagedQuote(itemIds[0]);

    await client
      .from("quote_photos")
      .insert([image(), image(), image()].map((row) => ({ ...row, quote_id })));
    await putOnPlan(cappedPlan);

    expect((await client.from("quote_photos").select("id")).data).toHaveLength(3);

    const edited = client.from("tenders").update({ title: "Still editable" });
    const { data, error } = await edited.eq("org_id", orgId).select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(2);

    const oneMore = client.from("quote_photos").insert({ ...image(), quote_id });

    expect(await openTender()).toBe(planCapRefusal);
    expect(await answer(oneMore)).toBe(planCapRefusal);
  });
});

/**
 * A person in two organisations, switching between them while a write is running.
 *
 * PostgREST gives no way to hold a statement half way, so the member's write is made on a
 * connection of its own, as PostgREST makes one: their role, their claims, one transaction.
 * It is stopped by a real lock on a row it needs *after* it has begun and *before* the cap
 * is asked, and the switch is committed only once Postgres reports it blocked. Nothing here
 * is a matter of timing: a write that never blocks fails the test.
 */
describe("a switch of Active Org while a write runs", () => {
  let sql: postgres.Sql;

  const switchTo = async (org: string) => {
    const changed = { active_org_id: org };
    const { error } = await service.from("users").update(changed).eq("id", member.id);

    if (error) throw error;
  };

  beforeAll(async () => {
    sql = postgres(process.env.SUPABASE_DB_URL!, { max: 2, onnotice: () => {} });

    // The other organisation has no cap at all, which is what there is to gain by it.
    await service.from("orgs").update({ plan_id: uncappedPlan }).eq("id", otherOrgId);

    const membership = { user_id: member.id, org_id: otherOrgId };
    const { error } = await service.from("memberships").insert(membership);

    if (error) throw error;
  });

  afterEach(() => switchTo(orgId));

  afterAll(async () => {
    const theirs = service.from("memberships").delete().eq("user_id", member.id);

    await theirs.eq("org_id", otherOrgId);
    await sql.end();
  });

  async function switchedDuring(
    hold: (blocker: postgres.ReservedSql) => PromiseLike<unknown>,
    write: (writer: postgres.ReservedSql) => PromiseLike<unknown>,
  ) {
    const [blocker, writer] = [await sql.reserve(), await sql.reserve()];
    const claims = JSON.stringify({ sub: member.id, role: "authenticated" });

    try {
      await blocker`begin`;
      await hold(blocker);
      const [{ pid }] = await writer`select pg_backend_pid() as pid`;

      await writer`begin`;
      await writer`select set_config('request.jwt.claims', ${claims}, true)`;
      await writer`set local role authenticated`;

      const answered = write(writer).then(
        () => "ok",
        (error: { code: string }) => error.code,
      );
      const blocked = async () => {
        const [row] = await blocker`select cardinality(pg_blocking_pids(${pid})) as by`;

        return row.by > 0;
      };

      await expect.poll(blocked, { timeout: 4000 }).toBe(true);
      await switchTo(otherOrgId);
      await blocker`commit`;

      return await answered;
    } finally {
      await blocker`rollback`;
      await writer`rollback`;
      blocker.release();
      writer.release();
    }
  }

  it("does not let a new Tender past the cap", async () => {
    await stagedTender(undecided);

    // The reference counter, which a new Tender takes its number from before the cap.
    const answered = await switchedDuring(
      (blocker) =>
        blocker`select 1 from tender_reference_counters where org_id = ${orgId} for update`,
      (writer) => writer`insert into tenders ${writer(tenderRow())}`,
    );

    expect(answered).toBe(planCapRefusal);
  });

  it("does not let a cleared Outcome past the cap", async () => {
    await stagedTender(undecided);
    const [id] = (await stagedTender(decided)).itemIds;

    const answered = await switchedDuring(
      (blocker) => blocker`select 1 from tender_items where id = ${id} for update`,
      (writer) =>
        writer`update tender_items set outcome = null, outcome_at = null where id = ${id}`,
    );

    expect(answered).toBe(planCapRefusal);
  });

  it("does not let an Item reopen a decided Tender past the cap, but does under it", async () => {
    const open = await stagedTender(undecided);
    const { tenderId } = await stagedTender(decided);
    // The Tender, which the Item's foreign key has to lock before the cap is asked.
    const adding = () =>
      switchedDuring(
        (blocker) => blocker`select 1 from tenders where id = ${tenderId} for update`,
        (writer) => writer`insert into tender_items ${writer(itemRow(tenderId))}`,
      );

    expect(await adding()).toBe(planCapRefusal);

    await switchTo(orgId);
    await service.from("tenders").delete().eq("id", open.tenderId);
    expect(await adding()).toBe("ok");
  });
});
