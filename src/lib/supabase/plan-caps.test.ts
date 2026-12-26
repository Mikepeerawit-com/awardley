import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { signIn } from "@/lib/auth/session";
import { imagesBucket } from "@/lib/images/images";
import { onePixelJpeg } from "@/lib/images/one-pixel-jpeg";
import { recordQuotePhotos } from "@/lib/images/quote-photos";
import { recordReferenceImages } from "@/lib/images/reference-images";

import { planCapRefusal } from "./plan-cap-refusal";
import { createServiceClient } from "./service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "./session-client";

/**
 * The plan's caps, asked of the database itself (#225).
 *
 * Every write under test goes straight to the table with a signed-in member's own
 * session and past every server action, because that is the door the server actions
 * cannot hold. The service client only stages: it is exempt from the caps, which is what
 * lets a fixture stand an organisation over one.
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

/** A Tender with one Item per Outcome given, staged past the caps. */
async function stagedTender(...outcomes: (typeof decided | typeof undecided)[]) {
  const tenderId = await staged("tenders", tenderRow());
  const itemIds: string[] = [];

  for (const outcome of outcomes) {
    itemIds.push(
      await staged("tender_items", {
        org_id: orgId,
        tender_id: tenderId,
        ordinal: itemIds.length,
        product_name: "Nitrile gloves",
        quantity: 500,
        unit: "box of 50",
        ...outcome,
      }),
    );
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

async function rowsIn(table: string): Promise<number | null> {
  const { count } = await service
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId);

  return count;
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

  const { data, error } = await service.auth.admin.createUser({
    email: member.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  member.id = data.user.id;
  await staged("users", {
    id: member.id,
    active_org_id: orgId,
    name: member.email,
    email: member.email,
  });

  const { error: membershipError } = await service
    .from("memberships")
    .insert({ user_id: member.id, org_id: orgId });

  if (membershipError) throw membershipError;

  supplierId = await staged("suppliers", { org_id: orgId, name: `Ace ${run}` });

  store = memoryCookieStore();
  const signedIn = await signIn({ email: member.email, password }, store);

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
    await staged("tenders", tenderRow(otherOrgId));

    expect(await openTender(otherOrgId)).toBe("42501");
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
    const { data, error } = await client
      .from("tender_items")
      .update(to)
      .in("id", itemIds)
      .select("id");

    return error?.code ?? data?.length;
  }

  it("checks new Items and last-Item deletion only when they reopen a Tender", async () => {
    const open = await stagedTender();
    const closed = await stagedTender(decided, decided);
    const add = (tenderId: string) =>
      answer(
        client.from("tender_items").insert({
          org_id: orgId,
          tender_id: tenderId,
          ordinal: 2,
          product_name: "Gloves",
          quantity: 1,
          unit: "box",
        }),
      );
    const remove = (id: string) =>
      answer(client.from("tender_items").delete().eq("id", id));

    expect(await add(open.tenderId)).toBe("ok");
    expect(await add(closed.tenderId)).toBe(planCapRefusal);
    expect(await remove(closed.itemIds[0])).toBe("ok");
    expect(await remove(closed.itemIds[1])).toBe(planCapRefusal);
    expect(await rowsIn("tender_items")).toBe(2);

    expect(await answer(client.from("tenders").delete().eq("id", open.tenderId))).toBe("ok");
    expect(await remove(closed.itemIds[1])).toBe("ok");
    expect(await rowsIn("tender_items")).toBe(0);
    expect(await openTender()).toBe(planCapRefusal);
  });

  it("allows a new Item to reopen a Tender with room and permits cascading delete", async () => {
    const closed = await stagedTender(decided);
    const result = await client.from("tender_items").insert({
      org_id: orgId,
      tender_id: closed.tenderId,
      ordinal: 1,
      product_name: "Gloves",
      quantity: 1,
      unit: "box",
    });

    expect(result.error).toBeNull();
    expect(await openTender()).toBe(planCapRefusal);
    await stagedTender(undecided);
    expect(await answer(client.from("tenders").delete().eq("id", closed.tenderId))).toBe("ok");
    expect(await rowsIn("tender_items")).toBe(1);
  });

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

  it("can be recorded while over the cap", async () => {
    const { itemIds } = await stagedTender(undecided);
    await stagedTender(undecided);

    expect(await setOutcome(decided, itemIds)).toBe(1);
  });
});

describe("photos", () => {
  it("blocks moves between parents but allows Reference Image placement", async () => {
    const full = await stagedTender(decided);
    const source = await stagedTender(undecided);
    const targetQuote = await stagedQuote(full.itemIds[0]);
    const sourceQuote = await stagedQuote(source.itemIds[0]);
    for (let i = 0; i < 2; i += 1) {
      await staged("quote_photos", { ...image(), quote_id: targetQuote });
      await staged("reference_images", { ...image(), tender_id: full.tenderId });
    }
    const photo = await staged("quote_photos", { ...image(), quote_id: sourceQuote });
    const reference = await staged("reference_images", {
      ...image(),
      tender_id: source.tenderId,
    });
    const move = (table: string, id: string, fields: Record<string, string>) =>
      answer(client.from(table).update(fields).eq("id", id).select("id").single());

    expect(await move("tender_items", source.itemIds[0], { tender_id: full.tenderId })).toBe(
      "23514",
    );
    expect(await move("quotes", sourceQuote, { tender_item_id: full.itemIds[0] })).toBe(
      "23514",
    );
    expect(await move("quote_photos", photo, { quote_id: targetQuote })).toBe("23514");
    expect(await move("reference_images", reference, { tender_id: full.tenderId })).toBe(
      "23514",
    );
    expect(
      await move("reference_images", reference, { tender_item_id: source.itemIds[0] }),
    ).toBe("ok");
  });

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

    const { data, error } = await client
      .from("tenders")
      .update({ title: "Still editable" })
      .eq("org_id", orgId)
      .select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(2);

    const oneMore = client.from("quote_photos").insert({ ...image(), quote_id });

    expect(await openTender()).toBe(planCapRefusal);
    expect(await answer(oneMore)).toBe(planCapRefusal);
  });
});
