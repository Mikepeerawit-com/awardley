import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { listLimits } from "@/lib/item-list/lines";
import { decisionsOn } from "@/lib/quotes/decisions";
import {
  clearRuledOut,
  createQuote,
  deleteQuote,
  ruleOutQuote,
  updateQuote,
  type QuoteFields,
} from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import {
  addAssignee,
  createTender,
  getTender,
  removeTenderItem,
  updateTenderItem,
} from "@/lib/tenders/tenders";

import { prefillLandedCost } from "./pricing";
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

  const tender = await getTender(tenderId, orgId, store);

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

  const last = (await getTender(created.tenderId, orgId, store))!.items[count - 1].id;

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

  /** Two prices for the gloves, and what is Selected and costed after each step. */
  async function twoPrices() {
    const store = await signedInAs(owner.email);
    const [a, b] = [
      await createQuote(aQuote({ tenderItemId: glovesId }), store),
      await createQuote(
        aQuote({ tenderItemId: glovesId, supplierName: suppliers.beta, unitPrice: 595 }),
        store,
      ),
    ];

    if (!a.ok || !b.ok) throw new Error("could not record both Quotes");

    const ask = (act: "choose" | "take_back", quoteId: string) =>
      selectQuote({ tenderItemId: glovesId, quoteId, act }, store);
    const decided = async () => {
      const [gloves] = (await getComparisonSheet(tenderId, store)).items;

      return [gloves.selectedQuoteId, gloves.landedCostPerUnit];
    };

    return { a: a.quoteId, b: b.quoteId, ask, decided };
  }

  it("leaves a Quote Selected that is chosen again", async () => {
    // Pressed again because the first answer was lost, or on two devices at once.
    const { a, ask, decided } = await twoPrices();

    expect(await ask("choose", a)).toEqual({ ok: true });
    expect(await ask("choose", a)).toEqual({ ok: true });
    expect(await decided()).toEqual([a, 620]);
  });

  it("takes back the choice that is asked for, and the Unconfirmed cost with it", async () => {
    const { a, ask, decided } = await twoPrices();

    await ask("choose", a);
    expect(await ask("take_back", a)).toEqual({ ok: true });
    expect(await decided()).toEqual([null, null]);
    // Taken back already, on another device: there is nothing to do, and nothing is chosen.
    expect(await ask("take_back", a)).toEqual({ ok: false, reason: "changed" });
    expect(await decided()).toEqual([null, null]);
  });

  it("changes nothing when another Quote was Selected before the choice was taken back", async () => {
    const { a, b, ask, decided } = await twoPrices();

    await ask("choose", a);
    await ask("choose", b);
    expect(await ask("take_back", a)).toEqual({ ok: false, reason: "changed" });
    expect(await decided()).toEqual([b, 595]);
  });

  describe("when who may choose changes after the Owner was read, and before the write", () => {
    const service = createServiceClient();
    /** Runs `first` once, with the write to the Item already on its way. */
    const before = (first: () => PromiseLike<{ error: unknown }>) => {
      const real = globalThis.fetch;
      let isDone = false;

      vi.stubGlobal("fetch", async (...asked: Parameters<typeof fetch>) => {
        const [to, init] = asked;

        if (!isDone && init?.method === "PATCH" && String(to).includes("/rest/v1/tender_items?")) {
          isDone = true;
          expect((await first()).error).toBeNull();
        }

        return real(...asked);
      });

      return () => isDone;
    };
    const ownedBy = (id: string) =>
      service.from("tenders").update({ owner_user_id: id }).eq("id", tenderId);
    const disabled = (at: string | null) =>
      service.from("memberships").update({ disabled_at: at }).eq("user_id", owner.id);

    afterEach(async () => {
      vi.unstubAllGlobals();
      await disabled(null);
      await ownedBy(owner.id);
    });

    it.each(["take_back", "choose"] as const)("changes nothing for the last Owner: %s", async (act) => {
      const { a, b, ask, decided } = await twoPrices();

      await ask("choose", a);

      const wasHandedOver = before(() => ownedBy(rival.id));

      expect(await ask(act, act === "choose" ? b : a)).toEqual({
        ok: false,
        reason: "handed_over",
      });
      expect(wasHandedOver()).toBe(true);
      vi.unstubAllGlobals();
      await ownedBy(owner.id);
      expect(await decided()).toEqual([a, 620]);
    });

    it("tells the last Owner whose the cost and the selling price are", async () => {
      const store = await signedInAs(owner.email);
      const confirmedAt = new Date("2026-08-10T02:00:00Z");

      for (const save of [
        () =>
          setLandedCost(
            { tenderItemId: glovesId, landedCostPerUnit: 10, confirmedAt },
            store,
          ),
        () => setSellingPrice({ tenderItemId: glovesId, sellingPricePerUnit: 10 }, store),
      ]) {
        const wasHandedOver = before(() => ownedBy(rival.id));

        expect(await save()).toEqual({ ok: false, reason: "not_owner" });
        expect(wasHandedOver()).toBe(true);
        vi.unstubAllGlobals();
        await ownedBy(owner.id);
      }
    });

    it("takes nothing back for somebody who is no longer a member", async () => {
      const { a, ask, decided } = await twoPrices();

      await ask("choose", a);

      const wasDisabled = before(() => disabled("2026-08-01T00:00:00Z"));

      expect(await ask("take_back", a)).toEqual({ ok: false, reason: "failed" });
      expect(wasDisabled()).toBe(true);
      vi.unstubAllGlobals();
      await disabled(null);
      expect(await decided()).toEqual([a, 620]);
    });
  });

  it("takes nothing back for somebody who is not the Owner", async () => {
    const { a, ask, decided } = await twoPrices();

    await ask("choose", a);
    expect(
      await selectQuote(
        { tenderItemId: glovesId, quoteId: a, act: "take_back" },
        await signedInAs(rival.email),
      ),
    ).toEqual({ ok: false, reason: "not_owner" });
    expect(await decided()).toEqual([a, 620]);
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

  it("accepts the confirmed cost and time shown on the comparison sheet", async () => {
    const store = await signedInAs(owner.email);
    const cost = { tenderItemId: glovesId, landedCostPerUnit: 32, confirmedAt };
    await setLandedCost(cost, store);
    const shown = await pricingOfGloves(store);
    expect(shown.landedCostConfirmedAt).not.toBeNull();
    expect(await setLandedCost({
      ...cost, landedCostPerUnit: 35, confirmedAt: new Date("2026-08-23T09:00:00Z"),
      shown: shown.landedCostPerUnit, confirmed: shown.landedCostConfirmedAt,
    }, store)).toEqual({ ok: true });
    expect((await pricingOfGloves(store)).landedCostPerUnit).toBe(35);
  });

  it("keeps a price and a confirmation made since the sheet was opened", async () => {
    const store = await signedInAs(owner.email);
    const sale = { tenderItemId: glovesId, sellingPricePerUnit: 42 };
    const cost = { tenderItemId: glovesId, landedCostPerUnit: 32, confirmedAt };
    await setSellingPrice(sale, store);
    await setLandedCost(cost, store);
    expect(await setSellingPrice({ ...sale, sellingPricePerUnit: 50, shown: null }, store))
      .toEqual({ ok: false, reason: "changed" });
    expect(await setLandedCost({ ...cost, landedCostPerUnit: 35, shown: 32, confirmed: null }, store))
      .toEqual({ ok: false, reason: "changed" });
    expect(await pricingOfGloves(store)).toMatchObject({
      sellingPricePerUnit: 42,
      landedCostPerUnit: 32,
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

/**
 * An Unconfirmed cost follows the Selected Quote's price, whoever changes it, and a Confirmed
 * one never moves (ADR-0014). The database does it, so every case reads the stored row as
 * well as the sheet.
 *
 * The Quote is the rival's: they may correct and delete it, and may neither see nor write the
 * cost that moves with it.
 */
describe("a landed cost, once its Quote is Selected", () => {
  const confirmedAt = new Date("2026-08-22T09:00:00.000Z");
  const gloves = {
    productName: "Nitrile gloves, powder-free",
    description: null,
    quantity: 500,
    unit: "box of 50",
  };

  let owners: SessionCookieStore;
  let rivals: SessionCookieStore;
  let quoteId = "";

  const done = async (act: Promise<{ ok: boolean }>) => expect(await act).toMatchObject({ ok: true });
  const quoted = async (overrides: Partial<QuoteFields> = {}) => {
    const created = await createQuote(aQuote({ tenderItemId: glovesId, ...overrides }), rivals);

    if (!created.ok) throw new Error(created.reason);

    return created.quoteId;
  };
  const correct = (overrides: Partial<QuoteFields>, who = rivals, id = quoteId) =>
    updateQuote({ quoteId: id, ...aQuote({ tenderItemId: glovesId, ...overrides }) }, who);
  const select = (id = quoteId) =>
    done(selectQuote({ tenderItemId: glovesId, quoteId: id }, owners));
  const write = (landedCostPerUnit: number | null) =>
    done(setLandedCost({ tenderItemId: glovesId, landedCostPerUnit, confirmedAt }, owners));
  const countIn = (unit: string, who = rivals) =>
    done(updateTenderItem({ itemId: glovesId, ...gloves, unit }, who));
  /** Straight at the table, as the service role. */
  const rewrite = async (table: string, id: string, to: Record<string, unknown>) => {
    const { error } = await service.from(table).update(to).eq("id", id);

    if (error) throw error;
  };

  /** The Item as it is stored, once the sheet has been seen to say the same. */
  async function costNow() {
    const { data, error } = await service
      .from("tender_items")
      .select("selected_quote_id, landed_cost_per_unit, landed_cost_confirmed_at")
      .eq("id", glovesId)
      .single();

    if (error) throw error;

    expect((await getComparisonSheet(tenderId, owners)).items[0]).toMatchObject({
      selectedQuoteId: data.selected_quote_id,
      landedCostPerUnit: data.landed_cost_per_unit,
      landedCostConfirmedAt: data.landed_cost_confirmed_at,
    });

    return {
      selected: data.selected_quote_id,
      cost: data.landed_cost_per_unit,
      confirmed: data.landed_cost_confirmed_at !== null,
    };
  }

  const stamp = async () => {
    const { data } = await service
      .from("tender_items")
      .select("landed_cost_confirmed_at")
      .eq("id", glovesId)
      .single();

    return new Date(data!.landed_cost_confirmed_at);
  };

  beforeAll(async () => {
    owners = await signedInAs(owner.email);
    rivals = await signedInAs(rival.email);
  });

  beforeEach(async () => {
    quoteId = await quoted();
    await select();
    expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });
  });

  afterEach(() => rewrite("tender_items", glovesId, { unit: gloves.unit }));

  /** What happens, what an Unconfirmed cost is after it, and whether the choice stands. */
  const changes: [string, () => Promise<unknown>, number | null, boolean][] = [
    ["is corrected by its sourcer", () => done(correct({ unitPrice: 650 })), 650, true],
    ["is corrected by the Owner", () => done(correct({ unitPrice: 650 }, owners)), 650, true],
    [
      // What `updateQuote` writes when the quoted date moves, and a currency beside it.
      "is in another currency, at another day's rate",
      () =>
        rewrite("quotes", quoteId, {
          ...{ currency: "USD", quoted_at: "2026-08-17", fx_rate_as_of: "2026-08-17" },
          ...{ fx_rate_mid: 1.2, fx_rate_applied: 1.23456789 },
        }),
      765.4321,
      true,
    ],
    ["is put in another unit", () => done(correct({ quotedUnit: "piece" })), null, true],
    [
      "is put in another unit and back, at another price",
      async () => {
        await done(correct({ quotedUnit: "piece" }));
        await done(correct({ quotedUnit: "Box of 50", unitPrice: 650 }));
      },
      650,
      true,
    ],
    ["is on an Item now counted in another unit", () => countIn("box of 100"), null, true],
    ["is on an Item the Owner counts in another unit", () => countIn("piece", owners), null, true],
    [
      "is on an Item the Owner counts in another unit and back",
      async () => {
        await countIn("piece", owners);
        await countIn("box of 50", owners);
      },
      620,
      true,
    ],
    // Sent with an empty cost beside it, as a save that clears the old unit's cost does.
    [
      "is on an Item whose unit is spelled another way",
      () =>
        rewrite("tender_items", glovesId, { unit: "\u3000BOX of 50 ", landed_cost_per_unit: null }),
      620,
      true,
    ],
    [
      "is on an Item counted in another unit, by a save that empties the cost",
      () => rewrite("tender_items", glovesId, { unit: "piece", landed_cost_per_unit: null }),
      null,
      true,
    ],
    [
      "has its own unit spelled another way",
      () => rewrite("quotes", quoteId, { quoted_unit: "\u3000BOX of 50 " }),
      620,
      true,
    ],
    [
      "is on an Item counted in another unit and back",
      async () => {
        await countIn("box of 100");
        await countIn("Box of 50");
      },
      620,
      true,
    ],
    [
      "comes to more than a cost can hold",
      () => rewrite("quotes", quoteId, { unit_price: 26_000_000, fx_rate_applied: 400 }),
      null,
      true,
    ],
    ["is deleted", () => done(deleteQuote({ quoteId, clearingSelection: true }, rivals)), null, false],
    [
      "is ruled out",
      () =>
        done(ruleOutQuote({ quoteId, ruledOutAt: confirmedAt, clearingSelection: true }, owners)),
      null,
      false,
    ],
    ["is no longer selected", () => select(), null, false],
    [
      "is no longer selected, by a write that leaves the cost out",
      () => rewrite("tender_items", glovesId, { selected_quote_id: null }),
      null,
      false,
    ],
  ];

  it.each(changes)("follows when it %s", async (_what, change, cost, stands) => {
    await change();

    expect(await costNow()).toEqual({ selected: stands ? quoteId : null, cost, confirmed: false });
  });

  it.each(changes)("stays as the Owner confirmed it when it %s", async (_what, change, _, stands) => {
    await write(688);
    await change();

    expect(await costNow()).toEqual({
      selected: stands ? quoteId : null,
      cost: 688,
      confirmed: true,
    });
  });

  it("does not move for a Quote that is not the Selected one", async () => {
    const other = await quoted({ supplierName: suppliers.beta, unitPrice: 595 });

    await done(correct({ supplierName: suppliers.beta, unitPrice: 500 }, rivals, other));
    await done(deleteQuote({ quoteId: other }, rivals));

    expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });
  });

  it("is not filled in from a Quote that is Ruled Out, which cannot be Selected", async () => {
    const other = await quoted({ supplierName: suppliers.beta, unitPrice: 595 });

    await done(ruleOutQuote({ quoteId: other, ruledOutAt: confirmedAt }, owners));
    expect(await selectQuote({ tenderItemId: glovesId, quoteId: other }, owners)).toEqual({
      ok: false,
      reason: "not_found",
    });
    await done(correct({ supplierName: suppliers.beta, unitPrice: 500 }, rivals, other));
    expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });

    // Under consideration again, it is one to select.
    await done(clearRuledOut(other, owners));
    await select(other);
    expect(await costNow()).toEqual({ selected: other, cost: 500, confirmed: false });
  });

  /** Selected and Ruled Out at once, as a row written before 20261229040000 may be. */
  describe("that was Ruled Out as well before the two were kept apart", () => {
    beforeEach(async () => {
      const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 });

      try {
        await sql.begin(async (tx) => {
          // No trigger fires in this transaction, so the row is stored as it was then.
          await tx`set local session_replication_role = replica`;
          await tx`update quotes set ruled_out_at = ${confirmedAt}, ruled_out_by_user_id = ${owner.id}
                   where id = ${quoteId}`;
        });
      } finally {
        await sql.end();
      }

      expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });
    });

    const isRuledOut = async () => {
      const { data } = await service.from("quotes").select("ruled_out_at").eq("id", quoteId).single();

      return data!.ruled_out_at !== null;
    };

    const recalculations: [string, () => Promise<unknown>][] = [
      ["its price is corrected", () => done(correct({ unitPrice: 650 }))],
      // The same unit in other letters, so the unit is no reason for an empty cost.
      ["the Item's unit is changed", () => countIn("Box of 50")],
    ];

    it.each(recalculations)("is not filled in when %s", async (_what, change) => {
      await change();

      expect(await isRuledOut()).toBe(true);
      expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
    });

    it.each(recalculations)("stays as the Owner confirmed it when %s", async (_what, change) => {
      await write(688);
      await change();

      expect(await isRuledOut()).toBe(true);
      expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });
      expect(await stamp()).toEqual(confirmedAt);
    });

    it("is filled in once the Quote is reopened", async () => {
      await done(correct({ unitPrice: 650 }));
      expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
      await done(clearRuledOut(quoteId, owners));

      expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
    });
  });

  it("is filled in again by a correction after the Owner emptied it", async () => {
    await write(null);
    expect(await costNow()).toMatchObject({ cost: null });

    await done(correct({ unitPrice: 650 }));
    expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
  });

  it("says nothing of itself to the Assignee whose correction moved it", async () => {
    const told = () => decisionsOn(tenderId, rivals);
    const before = await told();

    expect(before.get(glovesId)).toMatchObject({
      landed_cost_per_unit: null,
      landed_cost_is_confirmed: null,
    });
    expect(await correct({ unitPrice: 650 })).toEqual({ ok: true });
    expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
    expect(await told()).toEqual(before);

    // The same answer when there is a Confirmed cost, which did not move.
    await write(688);
    expect(await correct({ unitPrice: 660 })).toEqual({ ok: true });
    expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });
    expect(await told()).toEqual(before);

    // And of a Quote that is not the Selected one.
    const other = await quoted({ supplierName: suppliers.beta, unitPrice: 595 });

    expect(await correct({ supplierName: suppliers.beta, unitPrice: 500 }, rivals, other)).toEqual({
      ok: true,
    });
    expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });
    expect(await told()).toEqual(before);
  });

  // A thousand bytes, which is more than any unit anybody counts in.
  it("is filled in for a unit as long as one may be, and for no longer one", async () => {
    const longest = "x".repeat(1_000);

    await countIn(longest);
    await done(correct({ quotedUnit: longest }));
    expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });

    // By a correction, by a change of the Item's own unit, and by a selection.
    await done(correct({ quotedUnit: `${longest}x` }));
    await countIn(`${longest}x`);
    expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
    await done(correct({ quotedUnit: `${longest}x`, unitPrice: 650 }));
    expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
    await select();
    await select();
    expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
  });

  /** The suite's organisation on a plan without the money, for the length of one act. */
  async function withoutTheMoney(act: () => Promise<unknown>) {
    await rewrite("orgs", orgId, { plan_id: noMoneyPlanId });

    try {
      await act();
    } finally {
      await rewrite("orgs", orgId, { plan_id: planId });
    }
  }

  const plans: [string, (act: () => Promise<unknown>) => Promise<unknown>][] = [
    ["with the money", (act) => act()],
    ["without the money", withoutTheMoney],
  ];

  it("follows on a plan without the money, and is not shown there", async () => {
    await withoutTheMoney(async () => {
      await done(correct({ unitPrice: 650 }));
      expect((await getComparisonSheet(tenderId, owners)).items[0].landedCostPerUnit).toBeNull();
    });

    expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
  });

  /** The stored converted price and cost, digit for digit. A JavaScript number keeps fewer. */
  async function digits() {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      const [row] = await sql`
        select q.unit_price_reporting::text as price, i.landed_cost_per_unit::text as cost
        from tender_items i join quotes q on q.id = i.selected_quote_id
        where i.id = ${glovesId}`;

      return { ...row };
    } finally {
      await sql.end();
    }
  }

  // Selected afresh from the Quote as it is stored, at six places: the cost is that amount at
  // four, and not the product of the two figures rounded a second way.
  it.each(plans)("is filled in to the last place on a plan %s", async (_which, on) => {
    await select();
    await rewrite("quotes", quoteId, { unit_price: 22_493_060.8991, fx_rate_applied: 400.1234 });
    await on(() => select());

    expect(await costNow()).toEqual({ selected: quoteId, cost: 9_000_000_003.3549, confirmed: false });
    expect(await digits()).toEqual({ price: "9000000003.354949", cost: "9000000003.3549" });
  });

  it.each(plans)("is empty for a selected price too long for it, on a plan %s", async (_which, on) => {
    await select();
    await rewrite("quotes", quoteId, { unit_price: 26_000_000, fx_rate_applied: 400 });
    await on(() => select());

    expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });
  });

  it("is the stored price to four places, exactly, or nothing when that is too long", async () => {
    // Six places, as a converted price is stored. Text on both sides, so no digit is lost.
    const amounts: [string, string | null][] = [
      ["620.000000", "620.0000"],
      ["0.000001", "0.0000"],
      ["0.000049", "0.0000"],
      ["0.000050", "0.0001"],
      ["765.432092", "765.4321"],
      ["9000000003.354949", "9000000003.3549"],
      ["9000000003.354950", "9000000003.3550"],
      ["9999999999.999949", "9999999999.9999"],
      ["9999999999.999950", null],
      ["10400000000.000000", null],
      ["999999999999.999999", null],
    ];
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      for (const [price, cost] of amounts) {
        const [row] = await sql`
          select prefilled_landed_cost('box', 'box', ${price}::text::numeric(18,6))
            ::numeric(14,4)::text as cost`;

        expect(row.cost, price).toBe(cost);
      }
    } finally {
      await sql.end();
    }
  });

  // Every space and letter in a unit, and the amounts a JavaScript number holds exactly
  // enough. The test above has the rest of the amounts.
  it("agrees with `prefillLandedCost` on which units are the same", async () => {
    // Every space `trim` takes off, and two it does not.
    const spaces = [
      ..."\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009",
      ..."\u200a\u2028\u2029\u202f\u205f\u3000\ufeff\u0085\u200b",
    ];
    const units: [string, string][] = [
      ...spaces.map((space): [string, string] => [`${space}Box${space}`, "box"]),
      ["box of 50", "box of 100"],
      ["box of 50", "box  of 50"],
      ["", " "],
      ["盒", "\u3000盒"],
      ["BOÎTE", "boîte"],
      ["İ", "i"],
      ["İ", "i\u0307"],
      ["ΟΔΟΣ", "οδος"],
      ["ΟΔΟΣ", "οδοσ"],
      ["\u212a", "k"],
      ["STRASSE", "straße"],
    ];
    const prices = [620, 0.00004, 0.00005, 1.00005, 1.000049, 765.432092, 9_999_999_999.9999];
    const cases = [
      ...units.map(([unit, quotedUnit]) => ({ unit, quotedUnit, unitPriceReporting: 620 })),
      ...prices.map((unitPriceReporting) => ({ unit: "box", quotedUnit: "box", unitPriceReporting })),
    ];
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      for (const { unit, ...quote } of cases) {
        const { landedCostPerUnit } = prefillLandedCost({ unit, landedCostConfirmedAt: null }, quote)!;
        // The app's figure as the column keeps it, beside the database's own.
        const [row] = await sql`
          select ${landedCostPerUnit}::text::numeric(14,4) as app,
            prefilled_landed_cost(
              ${unit}, ${quote.quotedUnit}, ${quote.unitPriceReporting}::text::numeric
            )::numeric(14,4) as database`;

        expect(row.database, JSON.stringify({ unit, ...quote })).toBe(row.app);
      }
    } finally {
      await sql.end();
    }
  });

  describe("at the same moment as somebody else's write", () => {
    /**
     * One write held open until the other waits for it, as two people make them. The wait is
     * seen in the database: two writes that only followed each other would prove nothing.
     */
    async function during<T>(
      held: (tx: postgres.TransactionSql) => Promise<unknown>,
      act: () => Promise<T>,
      andThen: (tx: postgres.TransactionSql) => Promise<unknown> = async () => {},
    ): Promise<{ answer: T; refusal: unknown }> {
      const connect = () => postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
      const holder = connect();
      const watcher = connect();
      let acted: Promise<T> | undefined;

      try {
        const refusal = await holder
          .begin(async (tx) => {
            const [{ pid }] = await tx`select pg_backend_pid() as pid`;

            await held(tx);
            acted = act();
            // Heard here as well, or a refusal before the commit would be nobody's.
            acted.catch(() => {});

            await vi.waitFor(
              async () => {
                const waiting = await watcher`
                  select pid from pg_stat_activity where ${pid}::int = any (pg_blocking_pids(pid))`;

                expect(waiting.length, "the second write waits for the first").toBeGreaterThan(0);
              },
              { timeout: 3_000, interval: 20 },
            );
            await andThen(tx);
          })
          .then(() => null, (error: unknown) => error);

        // Nothing was acted on, so the first write is what went wrong.
        if (acted === undefined) throw refusal;

        return { answer: await acted, refusal };
      } finally {
        await Promise.all([holder.end(), watcher.end()]);
      }
    }

    const ok = { answer: { ok: true }, refusal: null };
    const priceBecomes = (price: number, id = () => quoteId) => (tx: postgres.TransactionSql) =>
      tx`update quotes set unit_price = ${price} where id = ${id()}`.execute();
    const ruling = (id: () => string) => (tx: postgres.TransactionSql) =>
      tx`update quotes set ruled_out_at = ${confirmedAt}, ruled_out_by_user_id = ${owner.id}
         where id = ${id()}`.execute();
    const press = () => selectQuote({ tenderItemId: glovesId, quoteId }, owners);
    const confirmation = (tx: postgres.TransactionSql) =>
      tx`update tender_items
         set landed_cost_per_unit = 688, landed_cost_confirmed_at = ${confirmedAt}
         where id = ${glovesId}`.execute();
    const confirm = () =>
      setLandedCost({ tenderItemId: glovesId, landedCostPerUnit: 688, confirmedAt }, owners);

    it.each(plans)("is the new amount when a Quote is selected while corrected, %s", async (_which, on) => {
      await select();
      await on(async () => expect(await during(priceBecomes(650), press)).toEqual(ok));

      expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
    });

    it("stays as the Owner confirmed it when the selection comes off meanwhile", async () => {
      expect(await during(confirmation, press)).toEqual(ok);

      expect(await costNow()).toEqual({ selected: null, cost: 688, confirmed: true });
    });

    it("stays as the Owner confirmed it when another Quote is selected meanwhile", async () => {
      const other = await quoted({ supplierName: suppliers.beta, unitPrice: 595 });

      expect(
        await during(confirmation, () =>
          selectQuote({ tenderItemId: glovesId, quoteId: other }, owners),
        ),
      ).toEqual(ok);

      expect(await costNow()).toEqual({ selected: other, cost: 688, confirmed: true });
    });

    /**
     * A sourcer's correction says nothing of what the Owner decided (ADR-0044), so it waits for
     * the same write, is refused at the same moment and writes as much, whatever stands.
     */
    describe.each<[string, () => Promise<unknown>]>([
      ["not the Selected one", () => select()],
      ["the Selected one", async () => {}],
      ["the Selected one, at a Confirmed cost", () => write(688)],
      [
        "Ruled Out",
        () =>
          done(ruleOutQuote({ quoteId, ruledOutAt: confirmedAt, clearingSelection: true }, owners)),
      ],
    ])("a correction of a Quote that is %s", (_state, decide) => {
      const corrections: [string, Partial<QuoteFields>][] = [
        ["price", { unitPrice: 650 }],
        ["unit", { quotedUnit: "piece" }],
        ["supplier", { supplierName: suppliers.gamma }],
        ["match type", { matchType: "alternative", alternativeProductName: "Vinyl gloves" }],
      ];
      const version = async () => {
        const { data } = await service
          .from("tender_items")
          .select("updated_at")
          .eq("id", glovesId)
          .single();

        return data!.updated_at;
      };

      beforeEach(decide);

      it.each(corrections)("waits for a write on the Item: its %s", async (_what, to) => {
        expect(
          await during(
            (tx) =>
              tx`update tender_items set description = description where id = ${glovesId}`.execute(),
            () => correct(to),
          ),
        ).toEqual(ok);
      });

      it.each(corrections)("is refused at once as the Item goes: its %s", async (_what, to) => {
        const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

        try {
          await sql.begin(async (tx) => {
            // What removing an Item holds first.
            await tx`select 1 from tender_items where id = ${glovesId} for update`;
            expect(await correct(to)).toEqual({ ok: false, reason: "failed" });
          });
        } finally {
          await sql.end();
        }
      });

      it.each(corrections)("writes the Item, and the cost only if due: its %s", async (_what, to) => {
        const [before, was] = [await version(), await costNow()];

        await done(correct(to));

        expect(await version()).not.toBe(before);

        const { selected, cost, confirmed } = await costNow();
        const follows = was.selected !== null && !was.confirmed;

        expect({ selected, confirmed }).toEqual({ selected: was.selected, confirmed: was.confirmed });
        expect(cost).toBe(follows && to.unitPrice ? 650 : follows && to.quotedUnit ? null : was.cost);
      });
    });

    /** The Item's unit, as somebody else's write that has not committed. */
    const unitBecomes = (unit: string) => (tx: postgres.TransactionSql) =>
      tx`update tender_items set unit = ${unit} where id = ${glovesId}`.execute();

    it("moves in the unit's own transaction, and goes back with it", async () => {
      const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
      const undone = new Error("undone");

      try {
        await sql
          .begin(async (tx) => {
            await unitBecomes("piece")(tx);
            expect(
              await tx`select landed_cost_per_unit as cost from tender_items where id = ${glovesId}`,
            ).toEqual([{ cost: null }]);
            throw undone;
          })
          .catch((error: unknown) => {
            if (error !== undone) throw error;
          });
      } finally {
        await sql.end();
      }

      expect(await costNow()).toEqual({ selected: quoteId, cost: 620, confirmed: false });
    });

    it("stays as the Owner confirmed it when the unit is changed meanwhile", async () => {
      expect(
        await during(confirmation, async () => {
          await countIn("piece");
          await countIn("box of 50");

          return { ok: true };
        }),
      ).toEqual(ok);

      expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });
      expect(await stamp()).toEqual(confirmedAt);
    });

    it("is for the unit and the price that both stand, whichever is second", async () => {
      expect(await during(unitBecomes("piece"), () => correct({ unitPrice: 650 }))).toEqual(ok);
      expect(await costNow()).toEqual({ selected: quoteId, cost: null, confirmed: false });

      expect(
        await during(unitBecomes("box of 50"), () => correct({ unitPrice: 660 })),
      ).toEqual(ok);
      expect(await costNow()).toEqual({ selected: quoteId, cost: 660, confirmed: false });

      await countIn("piece");
      expect(
        await during(priceBecomes(670), async () => {
          await countIn("box of 50");

          return { ok: true };
        }),
      ).toEqual(ok);
      expect(await costNow()).toEqual({ selected: quoteId, cost: 670, confirmed: false });
    });

    // A colleague's save asks nothing of the Quotes that would make it wait for one.
    it.each<[string, () => Promise<unknown>]>([
      ["a Quote is Selected", async () => {}],
      ["none is", () => select()],
    ])("lets a unit be saved while the Quote is held, when %s", async (_state, decide) => {
      await decide();

      const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

      try {
        await sql.begin(async (tx) => {
          await tx`select 1 from quotes where id = ${quoteId} for update`;
          await countIn("piece");
        });
      } finally {
        await sql.end();
      }

      expect(await costNow()).toMatchObject({ cost: null, confirmed: false });
    });

    it("is the new amount when the Quote is corrected while it is selected", async () => {
      await select();
      expect(
        await during(
          (tx) =>
            tx`update tender_items set selected_quote_id = ${quoteId} where id = ${glovesId}`.execute(),
          () => correct({ unitPrice: 650 }),
        ),
      ).toEqual(ok);

      expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
    });

    it("stays as the Owner confirmed it, whichever of the two came first", async () => {
      expect(await during(priceBecomes(650), confirm)).toEqual(ok);
      expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });

      await write(null);
      expect(
        await during(confirmation, () => correct({ unitPrice: 660 })),
      ).toEqual(ok);
      expect(await costNow()).toEqual({ selected: quoteId, cost: 688, confirmed: true });
    });

    /**
     * The selection as each app sends it. The one before 20261229040000 sent a cost beside it,
     * and the database is changed first, so it takes both.
     */
    const sends = (to: Record<string, unknown>) => async () => {
      const { data, error } = await createSessionClient(owners)
        .from("tender_items")
        .update(to)
        .eq("id", glovesId)
        .select("id");

      return { ok: error === null && data.length === 1 };
    };
    const shapes: [string, (cost: number | null) => Record<string, unknown>][] = [
      ["alone", () => ({})],
      ["with a cost beside it", (cost) => ({ landed_cost_per_unit: cost })],
    ];

    describe.each(shapes)("a selection sent %s", (_shape, beside) => {
      let other = "";

      beforeEach(async () => {
        other = await quoted({ supplierName: suppliers.beta, unitPrice: 595 });
      });

      /** What is sent, and the selection after it. */
      const selections: [string, () => Record<string, unknown>, () => string | null][] = [
        [
          "of another Quote",
          () => ({ selected_quote_id: other, ...beside(595) }),
          () => other,
        ],
        [
          "of the Selected Quote again",
          () => ({ selected_quote_id: quoteId, ...beside(620) }),
          () => quoteId,
        ],
        ["of none", () => ({ selected_quote_id: null, ...beside(null) }), () => null],
      ];

      it.each(selections)("%s leaves a cost confirmed meanwhile", async (_which, to, after) => {
        expect(await during(confirmation, sends(to()))).toEqual(ok);

        expect(await costNow()).toEqual({ selected: after(), cost: 688, confirmed: true });
        expect(await stamp()).toEqual(confirmedAt);
      });

      it.each(selections)("%s is followed by a confirmation", async (_which, to, after) => {
        const row = to();

        expect(
          await during(
            (tx) => tx`update tender_items set ${tx(row)} where id = ${glovesId}`.execute(),
            confirm,
          ),
        ).toEqual(ok);

        expect(await costNow()).toEqual({ selected: after(), cost: 688, confirmed: true });
      });

      it("again takes the price as it was corrected meanwhile", async () => {
        const again = sends({ selected_quote_id: quoteId, ...beside(620) });

        expect(await during(priceBecomes(650), again)).toEqual(ok);

        expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
      });

      it("again is followed by a correction", async () => {
        const row = { selected_quote_id: quoteId, ...beside(620) };

        expect(
          await during(
            (tx) => tx`update tender_items set ${tx(row)} where id = ${glovesId}`.execute(),
            () => correct({ unitPrice: 650 }),
          ),
        ).toEqual(ok);

        expect(await costNow()).toEqual({ selected: quoteId, cost: 650, confirmed: false });
      });

      it("of a Quote being ruled out is refused, and its price moves nothing", async () => {
        await select();

        const { answer, refusal } = await during(
          ruling(() => quoteId),
          sends({ selected_quote_id: quoteId, ...beside(620) }),
        );

        expect({ answer, refusal }).toEqual({ answer: { ok: false }, refusal: null });
        expect(await costNow()).toEqual({ selected: null, cost: null, confirmed: false });

        await done(correct({ unitPrice: 650 }));
        expect(await costNow()).toEqual({ selected: null, cost: null, confirmed: false });
      });

      it("goes again when the Quote is ruled out, and its price moves nothing", async () => {
        await select();

        const row = { selected_quote_id: quoteId, ...beside(620) };

        expect(
          await during(
            (tx) => tx`update tender_items set ${tx(row)} where id = ${glovesId}`.execute(),
            () => ruleOutQuote({ quoteId, ruledOutAt: confirmedAt }, owners),
          ),
        ).toEqual(ok);
        expect(await costNow()).toEqual({ selected: null, cost: null, confirmed: false });

        await done(correct({ unitPrice: 650 }));
        expect(await costNow()).toEqual({ selected: null, cost: null, confirmed: false });
      });
    });

    describe("that removes what the Quote is on", () => {
      let tender = "";
      let item = "";
      let theirs = "";

      beforeEach(async () => {
        const created = await createTender(
          {
            clientName: "Example Clinic",
            title: "To be removed",
            dateReceived: "2026-08-01",
            internalQuoteDeadline: "2026-08-20",
            clientSubmissionDeadline: "2026-08-28",
            expectedDecisionDate: null,
            ownerUserId: owner.id,
            notes: null,
            items: [gloves, gloves],
          },
          owners,
        );

        if (!created.ok) throw new Error(created.reason);

        tender = created.tenderId;
        item = (await getTender(tender, orgId, owners))!.items[0].id;
        await done(addAssignee({ tenderItemId: item, userId: rival.id }, owners));
        theirs = await quoted({ tenderItemId: item });
        await done(selectQuote({ tenderItemId: item, quoteId: theirs }, owners));
      });

      afterEach(async () => {
        await service.from("tenders").delete().eq("id", tender);
      });

      const removals: [string, () => Promise<unknown>][] = [
        ["Item", () => removeTenderItem(item, owners)],
        [
          "Tender",
          async () => {
            const { error } = await service.from("tenders").delete().eq("id", tender);

            return { ok: error === null };
          },
        ],
      ];

      const gone = async () =>
        expect((await service.from("quotes").select("id").eq("id", theirs)).data).toEqual([]);

      const writes = [
        ["correction", priceBecomes(650, () => theirs)],
        ["ruling", ruling(() => theirs)],
      ] as const;
      const meetings = writes.flatMap(([name, write]) =>
        removals.map(([what, remove]) => [name, what, write, remove] as const),
      );

      it.each(meetings)("lets a %s finish, and then the %s goes", async (_n, _w, write, remove) => {
        expect(await during(write, remove)).toEqual(ok);
        await gone();
      });

      // The removal has the Item and waits for the Quote, which the other write has.
      it.each(meetings)("refuses a %s that meets the %s going", async (_n, _w, write, remove) => {
        const { answer, refusal } = await during(
          (tx) => tx`select 1 from quotes where id = ${theirs} for no key update`.execute(),
          remove,
          write,
        );

        expect(answer).toEqual({ ok: true });
        // lock_not_available, at once.
        expect(refusal).toMatchObject({ code: "55P03" });
        await gone();
      });
    });
  });
});
