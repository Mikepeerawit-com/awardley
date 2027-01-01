import { describe, expect, it } from "vitest";

import { priceSheet } from "@/lib/price-sheet/price-sheet";

import { marginOf, prefillLandedCost, sheetTotals } from "./pricing";

/** A priced Item, as the arithmetic wants one. */
function anItem(overrides: Partial<Parameters<typeof marginOf>[0]> = {}) {
  return {
    quantity: 500,
    landedCostPerUnit: 620,
    landedCostConfirmed: true,
    sellingPricePerUnit: 700,
    ...overrides,
  };
}

/** The same Item as a row stores it, for the totals bar. */
function aStoredItem(overrides: Partial<Parameters<typeof sheetTotals>[0][number]> = {}) {
  return {
    quantity: 500,
    landedCostPerUnit: 620,
    landedCostConfirmedAt: "2026-08-22T09:00:00Z",
    sellingPricePerUnit: 700,
    outcome: null,
    ...overrides,
  };
}

describe("margin", () => {
  it("is the selling price less the landed cost, per unit and on the line", () => {
    expect(marginOf(anItem())).toEqual({
      perUnit: 80,
      onLine: "40000.00",
      provisional: false,
    });
  });

  it("is provisional while the landed cost is unconfirmed", () => {
    // Still sitting at its pre-filled value: nothing has been added for shipping, duty
    // or handling, so the figure is understated in cost and overstated in profit.
    expect(marginOf(anItem({ landedCostConfirmed: false }))).toEqual({
      perUnit: 80,
      onLine: "40000.00",
      provisional: true,
    });
  });

  it("is negative rather than absent when we would be bidding under cost", () => {
    expect(marginOf(anItem({ sellingPricePerUnit: 600 }))?.perUnit).toBe(-20);
  });

  it("is nothing at all until both figures are there", () => {
    expect(marginOf(anItem({ sellingPricePerUnit: null }))).toBeNull();
    expect(marginOf(anItem({ landedCostPerUnit: null }))).toBeNull();
  });

  it("is worked out from what would be saved of a price still being typed", () => {
    // 1.00105 is kept as 1.0011, and toFixed(4) makes 1.0010 of it.
    const typed = { quantity: 1_000_000, sellingPricePerUnit: 1.001, landedCostPerUnit: 1.00105 };

    expect(marginOf(anItem(typed))?.onLine).toBe("-100.00");
    expect(marginOf(anItem({ ...typed, landedCostPerUnit: 1.0011 }))?.onLine).toBe("-100.00");
    expect(marginOf(anItem({ ...typed, landedCostPerUnit: 0 }))?.onLine).toBe("1001000.00");
    for (const unsaved of [-1, 1e10, 1e30]) {
      expect(marginOf(anItem({ ...typed, landedCostPerUnit: unsaved }))).toBeNull();
    }
  });
});

/** The Selected Quote, in the shape the sheet holds one. */
function aQuote(
  overrides: Partial<{ quotedUnit: string; unitPriceReporting: number }> = {},
) {
  return { quotedUnit: "box of 50", unitPriceReporting: 620, ...overrides };
}

describe("pre-filling the landed cost from the Selected Quote", () => {
  it("fills it from the Quote's converted price when nobody has confirmed a cost", () => {
    expect(
      prefillLandedCost({ unit: "box of 50", landedCostConfirmedAt: null }, aQuote()),
    ).toEqual({ landedCostPerUnit: 620 });
  });

  it("leaves a hand-edited cost alone", () => {
    // The edit is the more recent human judgment — it carries shipping, duty and
    // handling the supplier's price excludes, and re-prefilling would discard it
    // silently at the exact moment somebody is choosing between two suppliers.
    expect(
      prefillLandedCost(
        { unit: "box of 50", landedCostConfirmedAt: "2026-08-22T09:00:00Z" },
        aQuote({ unitPriceReporting: 595 }),
      ),
    ).toBeNull();
  });

  it("clears an unconfirmed pre-fill when the selection comes back off", () => {
    // The basis for the number has gone. Leaving the old Quote's price sitting in the
    // field would be a cost derived from a Quote nobody chose.
    expect(
      prefillLandedCost({ unit: "box of 50", landedCostConfirmedAt: null }, null),
    ).toEqual({ landedCostPerUnit: null });
  });

  it("fills nothing from a Quote priced in another unit", () => {
    // "Box of 50" against "piece" is refused rather than divided by fifty, exactly as
    // the ranking refuses it: the fifty is a guess at what the supplier meant.
    expect(
      prefillLandedCost(
        { unit: "box of 50", landedCostConfirmedAt: null },
        aQuote({ quotedUnit: "piece" }),
      ),
    ).toEqual({ landedCostPerUnit: null });
  });

  it("reads the Item's unit and the Quote's as a person does", () => {
    expect(
      prefillLandedCost(
        { unit: "Box of 50", landedCostConfirmedAt: null },
        aQuote({ quotedUnit: " box of 50 " }),
      ),
    ).toEqual({ landedCostPerUnit: 620 });
  });
});

describe("the totals bar under the Item rows", () => {
  it("multiplies every per-unit figure by the Item's quantity", () => {
    // The one arithmetic mistake this bar could make that nobody would catch by eye: a
    // sum of per-unit prices reads as a plausible total and is out by three orders of
    // magnitude on a Tender for 500 boxes.
    const totals = sheetTotals([
      aStoredItem({ quantity: 500, landedCostPerUnit: 620, sellingPricePerUnit: 700 }),
      aStoredItem({ quantity: 200, landedCostPerUnit: 310, sellingPricePerUnit: 400 }),
    ]);

    expect(totals.bidTotal).toBe(`${500 * 700 + 200 * 400}.00`);
    expect(totals.landedCostTotal).toBe(`${500 * 620 + 200 * 310}.00`);
    expect(totals.marginTotal).toBe(`${500 * 80 + 200 * 90}.00`);
  });

  it.each([
    // Unrounded, the two lines are 2.008 and the cost 1.992.
    ["prices below a cent", { quantity: 1, sellingPricePerUnit: 1.004, landedCostPerUnit: 0.996 }, "2.00", "2.00", "0.00"],
    ["everyday prices", { quantity: 40, sellingPricePerUnit: 12.5, landedCostPerUnit: 10.25 }, "1000.00", "820.00", "180.00"],
  ])("is the client's file to the cent, and the cost and the Margin with it: %s", (_what, prices, net, cost, margin) => {
    const rows = [aStoredItem(prices), aStoredItem(prices)];
    const file = priceSheet(
      { clientName: "Lotus Example Clinic", reference: "T-1", date: "2026-12-27", currency: "THB", vatRate: 700 },
      rows.map((row) => ({
        ...row,
        productName: "Shoe cover",
        specification: null,
        offeredInstead: null,
        materialCode: null,
        clientRequestNumber: null,
        unit: "pair",
      })),
    );
    const totals = sheetTotals(rows);

    expect(file.totals.net).toBe(net);
    expect(totals.bidTotal).toBe(net);
    expect(totals.landedCostTotal).toBe(cost);
    expect(totals.marginTotal).toBe(margin);
  });

  it("counts how many Items carry a selling price at all", () => {
    const totals = sheetTotals([
      aStoredItem(),
      aStoredItem({ sellingPricePerUnit: null }),
      aStoredItem({ sellingPricePerUnit: null, landedCostPerUnit: null }),
    ]);

    expect(totals).toMatchObject({ pricedCount: 1, itemCount: 3 });
  });

  it("leaves an unpriced Item out of every total rather than counting it as zero", () => {
    const totals = sheetTotals([
      aStoredItem({ quantity: 500, landedCostPerUnit: 620, sellingPricePerUnit: 700 }),
      aStoredItem({ quantity: 200, sellingPricePerUnit: null }),
    ]);

    expect(totals.bidTotal).toBe("350000.00");
    expect(totals.landedCostTotal).toBe("310000.00");
    expect(totals.marginTotal).toBe("40000.00");
  });

  it("shows the total margin as provisional when any Item's landed cost is unconfirmed", () => {
    // One understated cost understates the whole bar. The total is no more final than
    // the least final figure in it.
    const totals = sheetTotals([
      aStoredItem(),
      aStoredItem({ landedCostConfirmedAt: null }),
    ]);

    expect(totals.marginProvisional).toBe(true);
    expect(sheetTotals([aStoredItem(), aStoredItem()]).marginProvisional).toBe(false);
  });

  it("counts an Item priced but not costed in the Bid total and in nothing else", () => {
    // The bar is three sums, not one subtraction. Reading the missing cost as zero
    // would report the whole selling price as Margin — the one arithmetic here that
    // flatters us.
    const totals = sheetTotals([
      aStoredItem({ quantity: 200, landedCostPerUnit: null, sellingPricePerUnit: 400 }),
    ]);

    expect(totals).toMatchObject({
      pricedCount: 1,
      bidTotal: "80000.00",
      landedCostTotal: "0.00",
      marginTotal: "0.00",
    });
  });

  it("calls neither the cost nor the Margin final while a priced Item has no cost", () => {
    // What an Unconfirmed cost leaves behind when the Quote it followed is ruled out.
    const gone = { landedCostPerUnit: null, landedCostConfirmedAt: null };

    for (const rows of [[aStoredItem(gone)], [aStoredItem(), aStoredItem(gone)]]) {
      expect(sheetTotals(rows)).toMatchObject({
        landedCostProvisional: true,
        marginProvisional: true,
      });
    }
    // Nothing is waited for where the client is not told a price, or is not offered the Item.
    for (const over of [
      { sellingPricePerUnit: null },
      { outcome: "no_bid" as const },
      { outcome: "cancelled" as const },
    ]) {
      expect(sheetTotals([aStoredItem(), aStoredItem({ ...gone, ...over })])).toMatchObject({
        landedCostProvisional: false,
        marginProvisional: false,
      });
    }
  });

  it("takes a Confirmed cost of nothing for what it is", () => {
    expect(sheetTotals([aStoredItem({ landedCostPerUnit: 0 })])).toMatchObject({
      landedCostTotal: "0.00",
      landedCostProvisional: false,
      marginTotal: "350000.00",
      marginProvisional: false,
    });
  });

  it("has an Item we do not offer, or the client cancelled, in none of its figures", () => {
    const offered = aStoredItem({ quantity: 1, landedCostPerUnit: 80, sellingPricePerUnit: 100 });
    const out = {
      ...aStoredItem({ quantity: 1, landedCostPerUnit: 700, sellingPricePerUnit: 900 }),
      landedCostConfirmedAt: null,
    };

    for (const outcome of ["no_bid", "cancelled"] as const) {
      expect(sheetTotals([offered, { ...out, outcome }])).toEqual(sheetTotals([offered]));
      expect(sheetTotals([{ ...out, outcome }])).toEqual(sheetTotals([]));
    }
    // One already answered is still what the client was offered.
    for (const outcome of ["won", "lost"] as const) {
      expect(sheetTotals([offered, { ...out, outcome }])).toMatchObject({
        itemCount: 2,
        bidTotal: "1000.00",
      });
    }
  });

  it("says nothing is priced on a Tender nobody has priced yet", () => {
    expect(sheetTotals([])).toEqual({
      itemCount: 0,
      pricedCount: 0,
      bidTotal: "0.00",
      landedCostTotal: "0.00",
      landedCostProvisional: false,
      marginTotal: "0.00",
      marginProvisional: false,
    });
  });
});
