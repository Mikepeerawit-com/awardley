import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { signIn } from "@/lib/auth/session";
import { listLimits } from "@/lib/item-list/lines";
import { createQuote, type QuoteFields } from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { addAssignee, createTender, getTender } from "@/lib/tenders/tenders";

import { getComparisonSheet, selectQuote, setLandedCost, setSellingPrice } from "./sheet";

/**
 * The comparison working sheet's read and its one write, against the real local Postgres.
 *
 * Two things here only exist in the database and do not survive being lifted out of it.
 * The Selected Quote is a **composite** foreign key — `(selected_quote_id, id)` against
 * `quotes(id, tender_item_id)` — so an Item pointing at another Item's Quote is refused
 * by the schema rather than by a check in the app; the test for it is worth having
 * precisely because there is no code to read. And `unit_price_reporting` is a generated column,
 * so the THB figures the sheet ranks on are the database's arithmetic, not ours.
 *
 * Ranking itself is tested next door in `ranking.test.ts`, where it is arithmetic over
 * fixtures rather than an afternoon of staged Tenders.
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

/**
 * Supplier names are scoped to this run. They are unique on `lower(name)` within an org
 * but not across the database, and another test file asserting globally on a supplier it
 * created would see this one's too.
 */
const suppliers = {
  ace: `Ace Medical ${run}`,
  beta: `Beta Supply ${run}`,
  gamma: `Gamma Trading ${run}`,
};

const owner = { id: "", email: `sheet-owner-${run}@example.test` };
const rival = { id: "", email: `sheet-rival-${run}@example.test` };

let orgId = "";
let tenderId = "";
let glovesId = "";
let syringesId = "";

/**
 * The plan this suite's org is on, and one without the money layer.
 *
 * Rows of this suite's own rather than the seeded `free` and `paid`: those are the
 * product's public promise, and every suite in the repo runs against the same database at
 * the same time, so a test that edited one would be changing what a dozen others were
 * half-way through asking. This sheet is the money, so the org sits on the first of these
 * throughout and moves to the second only inside the tests about what a plan without it
 * refuses.
 */
const planId = `plan-${run}`;
const noMoneyPlanId = `plan-${run}-no-money`;

async function signedInAs(email: string): Promise<SessionCookieStore> {
  const store = memoryCookieStore();
  const result = await signIn({ email, password }, store);

  if (!result.ok) throw new Error(`could not sign in as ${email}`);

  return store;
}

async function createMember(who: { id: string; email: string }) {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service
    .from("users")
    .insert({ id: who.id, active_org_id: orgId, name: who.email, email: who.email });

  if (profileError) throw profileError;

  const { error: membershipError } = await service
    .from("memberships")
    .insert({ user_id: who.id, org_id: orgId });

  if (membershipError) throw membershipError;
}

/** A Quote as somebody actually gives one, in THB so no rate has to be fetched. */
function aQuote(overrides: Partial<QuoteFields> & { tenderItemId: string }): QuoteFields {
  return {
    supplierName: suppliers.ace,
    unitPrice: 620,
    currency: "THB",
    quotedUnit: "box of 50",
    leadTimeDays: 14,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-18",
    ...overrides,
  };
}

beforeAll(async () => {
  const { error: planError } = await service.from("plans").insert([
    {
      id: planId,
      open_tender_cap: null,
      membership_cap: null,
      photos_per_item_cap: null,
      money_layer: true,
    },
    {
      id: noMoneyPlanId,
      open_tender_cap: null,
      membership_cap: null,
      photos_per_item_cap: null,
      money_layer: false,
    },
  ]);

  if (planError) throw planError;

  const { data, error } = await service
    .from("orgs")
    .insert({ name: `Sheet ${run}`, plan_id: planId })
    .select("id")
    .single();

  if (error) throw error;

  orgId = data.id;

  await createMember(owner);
  await createMember(rival);

  const store = await signedInAs(owner.email);
  const created = await createTender(
    {
      clientName: "Bangkok General Hospital",
      title: "Surgical consumables Q3",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-08-28",
      expectedDecisionDate: null,
      ownerUserId: owner.id,
      notes: null,
      items: [
        {
          productName: "Nitrile gloves, powder-free",
          description: null,
          quantity: 500,
          unit: "box of 50",
        },
        {
          productName: "Syringes, 10ml luer lock",
          description: null,
          quantity: 200,
          unit: "box of 100",
        },
      ],
    },
    store,
  );

  if (!created.ok) throw new Error(`could not create a Tender: ${created.reason}`);

  tenderId = created.tenderId;

  const tender = await getTender(tenderId, store);

  glovesId = tender!.items[0].id;
  syringesId = tender!.items[1].id;

  // Both on both Items — the competing shape, which is what the sheet ranks.
  for (const who of [owner, rival]) {
    for (const tenderItemId of [glovesId, syringesId]) {
      await addAssignee({ tenderItemId, userId: who.id }, store);
    }
  }
});

afterEach(async () => {
  await service
    .from("tender_items")
    .update({
      selected_quote_id: null,
      landed_cost_per_unit: null,
      landed_cost_confirmed_at: null,
      selling_price_per_unit: null,
    })
    .eq("tender_id", tenderId);
  await service.from("quotes").delete().in("tender_item_id", [glovesId, syringesId]);
  await service.from("suppliers").delete().eq("org_id", orgId);
});

afterAll(async () => {
  await service.from("tenders").delete().eq("org_id", orgId);
  await service.from("suppliers").delete().eq("org_id", orgId);

  const memberIds = [owner.id, rival.id].filter(Boolean);

  await service.from("users").delete().in("id", memberIds);

  for (const id of memberIds) {
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().eq("id", orgId);

  // After the org, never before: `orgs.plan_id` references these rows, and a plan deleted
  // out from under an organisation still pointing at it is a foreign key refusing the
  // teardown rather than the teardown happening.
  await service.from("plans").delete().in("id", [planId, noMoneyPlanId]);
});

describe("reading the whole Tender at once", () => {
  it("puts every Item's competing Quotes under it, in the Items' own order", async () => {
    const store = await signedInAs(owner.email);

    await createQuote(aQuote({ tenderItemId: glovesId }), store);
    await createQuote(
      aQuote({ tenderItemId: glovesId, supplierName: suppliers.beta, unitPrice: 595 }),
      store,
    );
    await createQuote(
      aQuote({
        tenderItemId: syringesId,
        supplierName: suppliers.gamma,
        quotedUnit: "box of 100",
      }),
      store,
    );

    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items.map((item) => item.productName)).toEqual([
      "Nitrile gloves, powder-free",
      "Syringes, 10ml luer lock",
    ]);
    expect(sheet.items.map((item) => item.quotes.length)).toEqual([2, 1]);
    expect(sheet.items[0].quotes.map((quote) => quote.supplierName)).toEqual([
      suppliers.ace,
      suppliers.beta,
    ]);
  });

  it("carries the Tender's Reporting Currency, so no renderer has to ask for it", async () => {
    // One fact about the whole read (ADR-0036), and the sheet is where it belongs: every
    // Item, Quote and total under this Tender is in it, so a renderer reaching back to the
    // database for a label would be asking a question this query already answered.
    const store = await signedInAs(owner.email);
    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.reportingCurrency).toBe("THB");
  });

  it("carries the sourcing of an Item nobody has quoted as the third state", async () => {
    const store = await signedInAs(owner.email);
    const sheet = await getComparisonSheet(tenderId, store);

    // Not Yet Sourced is an absence, and stays one: no Quotes and nobody having said
    // they could not find a supplier are different facts from a row of zeroes.
    expect(sheet.items[0].sourcing).toEqual({ quoteCount: 0, noSupplierFound: [] });
  });

  it("opens with nothing selected and no pricing on it", async () => {
    const store = await signedInAs(owner.email);
    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0]).toMatchObject({
      selectedQuoteId: null,
      landedCostPerUnit: null,
      landedCostConfirmedAt: null,
      sellingPricePerUnit: null,
      quantity: 500,
      unit: "box of 50",
    });
  });
});

it("still finds the Quotes at the far end of 500 Items", async () => {
  // Asked for in one URL, so many Items are refused, and the sheet draws without a Quote.
  const store = await signedInAs(owner.email);
  const count = listLimits.lines;
  const aCap = { productName: "Example cap", description: null, quantity: 5, unit: "box of 50" };
  const created = await createTender(
    {
      clientName: "Example Clinic",
      title: "A long list",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-08-28",
      expectedDecisionDate: null,
      ownerUserId: owner.id,
      notes: null,
      items: Array.from({ length: count }, () => aCap),
    },
    store,
  );

  if (!created.ok) throw new Error(created.reason);

  const last = (await getTender(created.tenderId, store))!.items[count - 1].id;

  await addAssignee({ tenderItemId: last, userId: owner.id }, store);
  await createQuote(aQuote({ tenderItemId: last }), store);

  const { items } = await getComparisonSheet(created.tenderId, store);

  expect(items[count - 1].quotes).toHaveLength(1);
  expect(items[count - 1].sourcing.quoteCount).toBe(1);

  await service.from("tenders").delete().eq("id", created.tenderId);
});

describe("selecting the winning Quote", () => {
  it("records it in one call, with nothing to confirm", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    expect(await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store))
      .toEqual({ ok: true });

    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0].selectedQuoteId).toBe(created.quoteId);
  });

  it("moves the selection when a different Quote wins", async () => {
    const store = await signedInAs(owner.email);
    const first = await createQuote(aQuote({ tenderItemId: glovesId }), store);
    const second = await createQuote(
      aQuote({ tenderItemId: glovesId, supplierName: suppliers.beta, unitPrice: 595 }),
      store,
    );

    if (!first.ok || !second.ok) throw new Error("could not record both Quotes");

    await selectQuote({ tenderItemId: glovesId, quoteId: first.quoteId }, store);
    await selectQuote({ tenderItemId: glovesId, quoteId: second.quoteId }, store);

    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0].selectedQuoteId).toBe(second.quoteId);
  });

  it("takes the selection back off the Quote already carrying it", async () => {
    // The undo, and the only one there is: selecting has no confirm step to cancel out
    // of, so pressing the Selected row again is what an accidental click costs.
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);
    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);

    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0].selectedQuoteId).toBeNull();
  });

  it("refuses a Quote that belongs to another Item, and leaves the selection alone", async () => {
    // The composite foreign key is what refuses this, not a check in the app. Without it
    // the Item's Selected price, its THB conversion and every total built on
    // `per_unit × quantity` would come from an unrelated product.
    const store = await signedInAs(owner.email);
    const gloves = await createQuote(aQuote({ tenderItemId: glovesId }), store);
    const syringes = await createQuote(
      aQuote({
        tenderItemId: syringesId,
        supplierName: suppliers.gamma,
        quotedUnit: "box of 100",
      }),
      store,
    );

    if (!gloves.ok || !syringes.ok) throw new Error("could not record both Quotes");

    await selectQuote({ tenderItemId: glovesId, quoteId: gloves.quoteId }, store);

    expect(
      await selectQuote({ tenderItemId: glovesId, quoteId: syringes.quoteId }, store),
    ).toEqual({ ok: false, reason: "not_found" });

    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0].selectedQuoteId).toBe(gloves.quoteId);
  });

  it("refuses an Assignee, because choosing is the Owner's", async () => {
    // An Assignee is shown nobody's Quotes but their own (ADR-0020), so the choice between
    // them is not one they can make.
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    const theirs = await signedInAs(rival.email);

    expect(await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, theirs))
      .toEqual({ ok: false, reason: "not_owner" });
  });

  it("leaves a Confirmed Landed Cost alone when it refuses somebody who is not the Owner", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    const landedCostPerUnit = 688;
    const confirmedAt = new Date("2026-08-22T09:00:00.000Z");

    await setLandedCost({ tenderItemId: glovesId, landedCostPerUnit, confirmedAt }, store);
    expect(
      await selectQuote(
        { tenderItemId: glovesId, quoteId: created.quoteId },
        await signedInAs(rival.email),
      ),
    ).toEqual({ ok: false, reason: "not_owner" });

    expect((await getComparisonSheet(tenderId, store)).items[0]).toMatchObject({
      selectedQuoteId: null,
      landedCostPerUnit,
    });
  });

  it("neither pre-fills nor undoes for a member who is not the Owner", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    const theirs = await signedInAs(rival.email);
    const choice = { tenderItemId: glovesId, quoteId: created.quoteId };

    expect(await selectQuote(choice, theirs)).toEqual({ ok: false, reason: "not_owner" });
    expect((await getComparisonSheet(tenderId, store)).items[0]).toMatchObject({
      selectedQuoteId: null,
      landedCostPerUnit: null,
    });

    expect(await selectQuote(choice, store)).toEqual({ ok: true });
    expect(await selectQuote(choice, theirs)).toEqual({ ok: false, reason: "not_owner" });
    expect((await getComparisonSheet(tenderId, store)).items[0]).toMatchObject({
      selectedQuoteId: created.quoteId,
      landedCostPerUnit: 620,
    });
  });

  it("reads a mistyped address as an empty sheet, so the page can say not found", async () => {
    const store = await signedInAs(owner.email);

    expect((await getComparisonSheet("not-a-tender", store)).items).toEqual([]);
  });

  it("refuses an Item that is not there", async () => {
    const store = await signedInAs(owner.email);

    expect(
      await selectQuote(
        { tenderItemId: crypto.randomUUID(), quoteId: crypto.randomUUID() },
        store,
      ),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("pricing an Item inline", () => {
  // A literal, not `new Date()`: the clock is resolved at the request boundary and
  // passed down (ADR-0010), so this is what a confirmation is stamped with here.
  const confirmedAt = new Date("2026-08-22T09:00:00.000Z");

  /** The gloves Item's own pricing, as the sheet reads it back. */
  async function pricingOfGloves(store: SessionCookieStore) {
    const sheet = await getComparisonSheet(tenderId, store);

    return sheet.items[0];
  }

  it("pre-fills the landed cost from the Quote just selected", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);

    // The supplier quoted in THB, so the frozen rate is 1 and the pre-fill is the
    // price itself. Nothing is confirmed by a pre-fill: nobody has added freight yet.
    expect(await pricingOfGloves(store)).toMatchObject({
      landedCostPerUnit: 620,
      landedCostConfirmedAt: null,
    });
  });

  it("re-prefills when a different Quote wins", async () => {
    const store = await signedInAs(owner.email);
    const first = await createQuote(aQuote({ tenderItemId: glovesId }), store);
    const second = await createQuote(
      aQuote({ tenderItemId: glovesId, supplierName: suppliers.beta, unitPrice: 595 }),
      store,
    );

    if (!first.ok || !second.ok) throw new Error("could not record both Quotes");

    await selectQuote({ tenderItemId: glovesId, quoteId: first.quoteId }, store);
    await selectQuote({ tenderItemId: glovesId, quoteId: second.quoteId }, store);

    expect((await pricingOfGloves(store)).landedCostPerUnit).toBe(595);
  });

  it("leaves a hand-edited landed cost alone when a different Quote wins", async () => {
    // The other direction of the same rule, and the one that matters: the edit carries
    // the shipping, duty and handling the supplier's price excludes, and it is the more
    // recent human judgment. Re-prefilling would discard it silently, at the exact
    // moment somebody is switching between two suppliers.
    const store = await signedInAs(owner.email);
    const first = await createQuote(aQuote({ tenderItemId: glovesId }), store);
    const second = await createQuote(
      aQuote({ tenderItemId: glovesId, supplierName: suppliers.beta, unitPrice: 595 }),
      store,
    );

    if (!first.ok || !second.ok) throw new Error("could not record both Quotes");

    await selectQuote({ tenderItemId: glovesId, quoteId: first.quoteId }, store);
    await setLandedCost(
      { tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt },
      store,
    );
    await selectQuote({ tenderItemId: glovesId, quoteId: second.quoteId }, store);

    expect((await pricingOfGloves(store)).landedCostPerUnit).toBe(688);
  });

  it("clears an unconfirmed pre-fill when the selection comes back off", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);
    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);

    expect(await pricingOfGloves(store)).toMatchObject({
      selectedQuoteId: null,
      landedCostPerUnit: null,
    });
  });

  it("keeps a hand-edited cost even when the selection comes back off", async () => {
    const store = await signedInAs(owner.email);
    const created = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!created.ok) throw new Error(created.reason);

    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);
    await setLandedCost(
      { tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt },
      store,
    );
    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);

    expect((await pricingOfGloves(store)).landedCostPerUnit).toBe(688);
  });

  it("pre-fills nothing from a Quote priced in another unit", async () => {
    // The sheet refuses to rank this Item at all. A landed cost pre-filled from the
    // same Quote would be out by whatever the pack size is, and would look ordinary.
    const store = await signedInAs(owner.email);
    const created = await createQuote(
      aQuote({ tenderItemId: glovesId, quotedUnit: "piece", unitPrice: 13 }),
      store,
    );

    if (!created.ok) throw new Error(created.reason);

    await selectQuote({ tenderItemId: glovesId, quoteId: created.quoteId }, store);

    expect((await pricingOfGloves(store)).landedCostPerUnit).toBeNull();
  });

  it("confirms the landed cost by the act of writing one", async () => {
    // Hand-edited and Confirmed are the same fact (ADR-0014): somebody who has typed a
    // landed cost has looked at it and said it is the cost, which is what turns a
    // provisional margin into a number.
    const store = await signedInAs(owner.email);

    expect(
      await setLandedCost(
        { tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt },
        store,
      ),
    ).toEqual({ ok: true });

    const priced = await pricingOfGloves(store);

    expect(priced.landedCostPerUnit).toBe(688);
    // The instant the request ran at, not one this module read off the wall clock
    // (ADR-0010).
    expect(new Date(priced.landedCostConfirmedAt!).toISOString()).toBe(
      confirmedAt.toISOString(),
    );
  });

  it("takes the confirmation off again when the cost is emptied", async () => {
    const store = await signedInAs(owner.email);

    await setLandedCost(
      { tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt },
      store,
    );
    await setLandedCost(
      { tenderItemId: glovesId, landedCostPerUnit: null, confirmedAt },
      store,
    );

    expect(await pricingOfGloves(store)).toMatchObject({
      landedCostPerUnit: null,
      landedCostConfirmedAt: null,
    });
  });

  it("records a selling price without confirming anything", async () => {
    const store = await signedInAs(owner.email);

    expect(
      await setSellingPrice({ tenderItemId: glovesId, sellingPricePerUnit: 700 }, store),
    ).toEqual({ ok: true });

    expect(await pricingOfGloves(store)).toMatchObject({
      sellingPricePerUnit: 700,
      landedCostConfirmedAt: null,
    });
  });

  it("refuses an amount below zero, on either figure", async () => {
    const store = await signedInAs(owner.email);

    expect(
      await setLandedCost(
        { tenderItemId: glovesId, landedCostPerUnit: -1, confirmedAt },
        store,
      ),
    ).toEqual({ ok: false, reason: "invalid_amount" });
    expect(
      await setSellingPrice({ tenderItemId: glovesId, sellingPricePerUnit: -1 }, store),
    ).toEqual({ ok: false, reason: "invalid_amount" });
  });

  it("accepts a line priced at zero, which is a real way to bid", async () => {
    const store = await signedInAs(owner.email);

    expect(
      await setSellingPrice({ tenderItemId: glovesId, sellingPricePerUnit: 0 }, store),
    ).toEqual({ ok: true });
  });

  it("refuses an Item that is not there", async () => {
    const store = await signedInAs(owner.email);

    expect(
      await setLandedCost(
        { tenderItemId: crypto.randomUUID(), landedCostPerUnit: 10, confirmedAt },
        store,
      ),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

/**
 * **A plan without the money layer, at the endpoint rather than at the screen** (#179).
 *
 * The Owner on such a plan is handed a sheet with the figures already subtracted and a
 * component that draws no fields to type them into, so nobody reaches these refusals by
 * using the app. What reaches them is a POST, and a server action is a public HTTP
 * endpoint — the same argument `setFxBuffer` makes for gating the admin check in the
 * function rather than in the page.
 *
 * The second claim is the one that makes the free tier a product rather than a demo:
 * **selecting a Quote is not money.** The whole sourcing mechanism stays — Quotes ranked,
 * converted into the Reporting Currency, selected, ruled out — and what the paid tier
 * adds is what we pay and what we charge. A gate drawn one field too wide here would take
 * the decision itself off the free tier, which is the product.
 */
describe("a plan without the money layer", () => {
  /** The clock the request boundary would have supplied (ADR-0010). */
  const confirmedAt = new Date("2026-08-22T09:00:00.000Z");

  /** The suite's org, moved onto a plan with no money for the length of one test. */
  async function onThatPlan(act: () => Promise<void>): Promise<void> {
    await service.from("orgs").update({ plan_id: noMoneyPlanId }).eq("id", orgId);

    try {
      await act();
    } finally {
      await service.from("orgs").update({ plan_id: planId }).eq("id", orgId);
    }
  }

  it("refuses a Landed Cost, and writes nothing", async () => {
    const store = await signedInAs(owner.email);

    await onThatPlan(async () => {
      expect(
        await setLandedCost({ tenderItemId: glovesId, landedCostPerUnit: 640, confirmedAt }, store),
      ).toEqual({ ok: false, reason: "not_on_plan" });
    });

    // Asserted after the plan is back, because a refusal that had written the column
    // anyway would leave a figure the sheet draws the moment anybody upgrades — which is
    // the one way this could fail while looking like it passed.
    const sheet = await getComparisonSheet(tenderId, store);

    expect(sheet.items[0].landedCostPerUnit).toBeNull();
    expect(sheet.items[0].landedCostConfirmedAt).toBeNull();
  });

  it("refuses a selling price, and writes nothing", async () => {
    const store = await signedInAs(owner.email);

    await onThatPlan(async () => {
      expect(
        await setSellingPrice({ tenderItemId: glovesId, sellingPricePerUnit: 900 }, store),
      ).toEqual({ ok: false, reason: "not_on_plan" });
    });

    expect((await getComparisonSheet(tenderId, store)).items[0].sellingPricePerUnit).toBeNull();
  });

  it("still lets the Owner select a Quote, because deciding is not money", async () => {
    const store = await signedInAs(owner.email);
    const quote = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!quote.ok) throw new Error(quote.reason);

    await onThatPlan(async () => {
      expect(await selectQuote({ tenderItemId: glovesId, quoteId: quote.quoteId }, store)).toEqual(
        { ok: true },
      );
    });

    expect((await getComparisonSheet(tenderId, store)).items[0].selectedQuoteId).toBe(
      quote.quoteId,
    );
  });

  it("keeps a hand-typed Landed Cost through a selection made while the plan has lapsed", async () => {
    // The Owner on this plan is told that the cost is Confirmed and not what it is, which
    // is enough to leave it alone.
    const store = await signedInAs(owner.email);
    const quote = await createQuote(aQuote({ tenderItemId: glovesId }), store);

    if (!quote.ok) throw new Error(quote.reason);

    await setLandedCost({ tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt }, store);
    await onThatPlan(async () => {
      expect((await getComparisonSheet(tenderId, store)).items[0].landedCostPerUnit).toBeNull();
      await selectQuote({ tenderItemId: glovesId, quoteId: quote.quoteId }, store);
    });

    expect((await getComparisonSheet(tenderId, store)).items[0]).toMatchObject({
      selectedQuoteId: quote.quoteId,
      landedCostPerUnit: 688,
    });
  });

  it("refuses a signed-out caller as forbidden rather than telling them the plan", async () => {
    // The order again, the other way round: an organisation's plan is not a fact to
    // report to somebody who is not in it.
    await onThatPlan(async () => {
      expect(
        await setLandedCost(
          { tenderItemId: glovesId, landedCostPerUnit: 10, confirmedAt },
          memoryCookieStore(),
        ),
      ).toEqual({ ok: false, reason: "forbidden" });
    });
  });
});
