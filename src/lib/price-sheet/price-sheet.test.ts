import { describe, expect, it } from "vitest";

import {
  offeredInstead,
  parseVatRate,
  priceSheet,
  priceSheetSummary,
  vatPercent,
  type PriceSheetLine,
} from "./price-sheet";

/** What the client is charged, as arithmetic, and which Items they are told of. */

type Item = Parameters<typeof priceSheet>[1][number];

const head = {
  clientName: "Lotus Example Clinic",
  reference: "T-1",
  date: "2026-12-27",
  currency: "THB",
  vatRate: 700,
};

function item(changes: Partial<Item> = {}): Item {
  return {
    productName: "Shoe cover",
    specification: null,
    materialCode: null,
    clientRequestNumber: null,
    quantity: 1,
    unit: "pair",
    outcome: null,
    sellingPricePerUnit: 10,
    offeredInstead: null,
    ...changes,
  };
}

const amounts = (changes: Partial<Item>, vatRate = 700) =>
  priceSheet({ ...head, vatRate }, [item(changes)]).lines[0].amounts;

describe("a line", () => {
  it("is the price times the quantity, then the VAT on that, then both", () => {
    expect(amounts({ sellingPricePerUnit: 12.5, quantity: 40 })).toEqual({
      net: "500.00",
      vat: "35.00",
      gross: "535.00",
    });
  });

  it.each([
    // 1.005 × 100 is 100.49999999999999 in floating point.
    [1.005, 1, "1.01"],
    [0.0049, 1, "0.00"],
    [0.0625, 2, "0.13"],
    [0.3333, 3, "1.00"],
    [2.5, 0.001, "0.00"],
    [19.99, 0.125, "2.50"],
  ])("rounds %d × %d half up to %s", (sellingPricePerUnit, quantity, net) => {
    expect(amounts({ sellingPricePerUnit, quantity })?.net).toBe(net);
  });

  it("rounds the VAT on the figure the client sees", () => {
    // 7 % of 0.50 is 0.035.
    expect(amounts({ sellingPricePerUnit: 0.5 })).toEqual({ net: "0.50", vat: "0.04", gross: "0.54" });
  });

  it("is exact past the figures floating point can hold", () => {
    // (10^10 − 0.0001) × (10^11 − 0.001), which is 10^21 − 2 × 10^7 and a ten-millionth.
    expect(amounts({ sellingPricePerUnit: 9_999_999_999.9999, quantity: 99_999_999_999.999 }, 0)?.net)
      .toBe("999999999999980000000.00");
    expect(amounts({ sellingPricePerUnit: 1_234_567_890.1234, quantity: 98_765.432 }, 0)?.net)
      .toBe("121932631001366.13");
  });

  it("has no amounts where there is no price, and zeros where the price is zero", () => {
    expect(amounts({ sellingPricePerUnit: null })).toBeNull();
    expect(amounts({ sellingPricePerUnit: 0 })).toEqual({ net: "0.00", vat: "0.00", gross: "0.00" });
  });
});

describe("the totals", () => {
  it("add up exactly to the rounded lines", () => {
    const sheet = priceSheet(
      head,
      Array.from({ length: 300 }, (_unused, index) =>
        item({ sellingPricePerUnit: 0.3335 + index / 1000, quantity: 1 + index / 8 }),
      ),
    );

    for (const part of ["net", "vat", "gross"] as const) {
      const cents = sheet.lines.reduce(
        (total, line) => total + Number(line.amounts![part].replace(".", "")),
        0,
      );

      expect(sheet.totals[part].replace(".", "")).toBe(String(cents));
    }
  });

  it("leave out an Item with no price, which stays on the sheet", () => {
    const sheet = priceSheet(head, [item(), item({ sellingPricePerUnit: null })]);

    expect(sheet.lines).toHaveLength(2);
    expect(sheet.lines[1].unitPrice).toBeNull();
    expect(sheet.totals).toEqual({ net: "10.00", vat: "0.70", gross: "10.70" });
  });
});

describe("which Items are on the sheet", () => {
  const items = [
    item({ productName: "Undecided" }),
    item({ productName: "Not bid", outcome: "no_bid", offeredInstead: "Another" }),
    item({ productName: "Won", outcome: "won", sellingPricePerUnit: null }),
    item({ productName: "Cancelled", outcome: "cancelled" }),
    item({ productName: "Lost", outcome: "lost", offeredInstead: "Paper cover" }),
  ];

  it("is every one but the not bid and the cancelled, numbered without a gap", () => {
    expect(priceSheet(head, items).lines.map(({ number, name }) => [number, name])).toEqual([
      [1, "Undecided"],
      [2, "Won"],
      [3, "Lost"],
    ]);
    expect(priceSheet(head, items).totals.net).toBe("20.00");
  });

  it("is what the step counts", () => {
    expect(priceSheetSummary(head.clientName, items)).toEqual({
      priced: 2,
      total: 3,
      leftOut: 2,
      alternatives: [{ productName: "Lost", offeredInstead: "Paper cover" }],
      mark: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
  });
});

describe("the mark of what the sheet says", () => {
  const two = [item({ productName: "Gown" }), item({ productName: "Cap" })];
  const mark = (items: Item[]) => priceSheetSummary(head.clientName, items).mark;

  it.each([
    ["the name", { productName: "Mask" }],
    ["the quantity", { quantity: 2 }],
    ["the unit", { unit: "box" }],
    ["the selling price", { sellingPricePerUnit: 10.0001 }],
    ["no selling price", { sellingPricePerUnit: null }],
    ["what is offered instead", { offeredInstead: "Paper cap" }],
    ["a line fewer", { outcome: "no_bid" as const }],
  ])("is another one for %s", (_what, change) => {
    expect(mark([two[0], { ...two[1], ...change }])).not.toBe(mark(two));
  });

  it("is another one in another order", () => {
    expect(mark([two[1], two[0]])).not.toBe(mark(two));
  });

  it("is the same for what the client is not told, or is told of an Item left out", () => {
    const out = item({ productName: "Swab", outcome: "cancelled" });

    expect(mark([{ ...two[0], outcome: "won" }, two[1]])).toBe(mark(two));
    expect(mark([...two, out])).toBe(mark([...two, { ...out, sellingPricePerUnit: 900 }]));
    expect(mark([...two, out])).toBe(mark(two));
  });
});

it("names another product only when the Selected Quote is an Alternative", () => {
  expect(offeredInstead(null)).toBeNull();
  expect(offeredInstead({ matchType: "exact", alternativeProductName: "Left behind" })).toBeNull();
  expect(offeredInstead({ matchType: "alternative", alternativeProductName: "Paper cover" })).toBe(
    "Paper cover",
  );
});

describe("the VAT rate", () => {
  it.each([
    ["7", 700],
    [" 7.5 ", 750],
    ["7.25", 725],
    ["0", 0],
    ["100", 10_000],
    ["７．５", 750],
    // 0.29 × 100 is 28.999999999999996.
    ["0.29", 29],
  ])("reads %j", (written, rate) => {
    expect(parseVatRate(written)).toBe(rate);
  });

  it.each(["", " ", "7,5", "-1", "1e1", "abc", "100.01", "101", "7.125", "7%", ".5", "Infinity"])(
    "refuses %j",
    (written) => {
      expect(parseVatRate(written)).toBeNull();
    },
  );

  it("is written as somebody would write it", () => {
    expect([700, 725, 750, 0].map(vatPercent)).toEqual(["7", "7.25", "7.5", "0"]);
  });
});

it("has no field for what the client must not see", () => {
  const [line] = priceSheet(head, [item()]).lines;

  // `npm run typecheck` is what fails here: the day one of these becomes a field, the
  // comment above it has no error left to expect.
  // @ts-expect-error -- no supplier
  const supplier: PriceSheetLine = { ...line, supplierName: "x" };
  // @ts-expect-error -- no cost
  const cost: PriceSheetLine = { ...line, landedCostPerUnit: 1 };

  expect([supplier, cost]).toHaveLength(2);
  expect(Object.keys(line).sort()).toEqual([
    "amounts", "clientRequestNumber", "materialCode", "name", "number",
    "offeredInstead", "quantity", "specification", "unit", "unitPrice",
  ]);
});

it("carries nothing along from a row that holds more than it should", () => {
  const row = { ...item(), supplierName: "Hidden Supplier", landedCostPerUnit: 4.44 };
  const written = JSON.stringify(priceSheet({ ...head, notes: "Hidden note" } as typeof head, [row]));

  expect(written).toContain("Shoe cover");
  expect(written).not.toMatch(/Hidden|4\.44/);
});
