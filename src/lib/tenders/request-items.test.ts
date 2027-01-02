import { describe, expect, it } from "vitest";

import {
  anan,
  anItem,
  aPrice,
  colleaguesView,
  gaveUp,
  mali,
  ownersView,
  ploy,
  ruledOut,
  type WholeItem,
} from "@/test/requests";

import {
  openedItem,
  otherUnit,
  requestItems,
  requestPageState,
  shownPriceSheet,
} from "./request-items";

/** What the page of a client request says about each Item, for the Owner and for a colleague. */

const today = "2026-08-15";
const owners = (items: WholeItem[]) => requestItems(ownersView(items), mali.id);
const anans = (items: WholeItem[]) => requestItems(colleaguesView(items, anan.id), anan.id);

describe("the words in the price column, for the Owner", () => {
  const price = aPrice({ id: "a" });

  it.each([
    ["none", {}],
    ["no_supplier", { noSupplierFound: [gaveUp(anan)] }],
    ["not_chosen", { quotes: [price] }],
    // A price beats "No supplier found": somebody did find one.
    ["not_chosen", { quotes: [price], noSupplierFound: [gaveUp(ploy)] }],
    ["chosen", { quotes: [price], selectedQuoteId: "a" }],
    ["all_ruled_out", { quotes: [{ ...price, ruledOut }] }],
    ["different_only", { quotes: [{ ...price, matchType: "alternative" }] }],
    // The one ruled out does not count for what is left to choose from.
    [
      "different_only",
      { quotes: [{ ...price, ruledOut }, aPrice({ id: "b", matchType: "alternative" })] },
    ],
    // A choice nobody on the page can see any more is no choice.
    ["not_chosen", { quotes: [price], selectedQuoteId: "gone" }],
  ] as [string, Partial<WholeItem>][])("%s", (words, item) => {
    expect(owners([anItem({ id: "one", ...item })])[0].words).toBe(words);
  });
});

describe("the prices of an Item, for the Owner", () => {
  it("stand cheapest first, with the ones ruled out last", () => {
    const [{ prices }] = owners([
      anItem({
        id: "one",
        quotes: [
          aPrice({ id: "cheap but out", unitPrice: 1, ruledOut }),
          aPrice({ id: "dear", unitPrice: 30 }),
          aPrice({ id: "cheap", unitPrice: 10 }),
        ],
      }),
    ]);

    expect(prices.map(({ id }) => id)).toEqual(["cheap", "dear", "cheap but out"]);
  });

  it("keep the order they came in while one is for another unit", () => {
    const quotes = [
      aPrice({ id: "dear", unitPrice: 30 }),
      aPrice({ id: "box", unitPrice: 95, quotedUnit: "box of 50" }),
      aPrice({ id: "cheap", unitPrice: 10 }),
    ];

    expect(owners([anItem({ id: "one", quotes })])[0].prices.map(({ id }) => id)).toEqual([
      "dear",
      "box",
      "cheap",
    ]);
    // Ruled out, it costs the others their order no longer (ADR-0032).
    quotes[1].ruledOut = ruledOut;
    expect(owners([anItem({ id: "one", quotes })])[0].prices.map(({ id }) => id)).toEqual([
      "cheap",
      "dear",
      "box",
    ]);
  });
});

it("says what the whole Item comes to at each price, where the price is for its unit", () => {
  const item = anItem({
    id: "one",
    quantity: 500,
    quotes: [
      aPrice({ id: "dollars", unitPrice: 2, currency: "USD", unitPriceReporting: 70.4 }),
      aPrice({ id: "box", unitPrice: 95, quotedUnit: "box of 50" }),
      aPrice({ id: "out", ruledOut }),
    ],
  });

  expect([...owners([item])[0].lineTotals]).toEqual([
    ["dollars", 35200],
    ["box", null],
  ]);
  expect(anans([item])[0].lineTotals.size).toBe(0);
});

describe("the same Item, for a colleague", () => {
  const ployFoundOne = anItem({
    id: "one",
    assignees: [anan, ploy],
    quotes: [aPrice({ id: "p", sourcedByUserId: ploy.id, sourcedByName: ploy.name })],
    selectedQuoteId: "p",
    outcome: "won",
  });

  it("says nothing of what somebody else found, chose or won", () => {
    const untouched = anItem({ id: "one", assignees: [anan, ploy] });
    const [seen] = anans([ployFoundOne]);
    const [bare] = anans([untouched]);

    // What the client answered for is not owed any more, which is the outcome's to say.
    expect(seen.isOwed).toBe(false);
    expect({ ...seen, outcome: null, isOwed: true }).toEqual(bare);
    expect(seen).toMatchObject({ words: "none", prices: [], chosen: null, sheet: null });
  });

  it("says nothing of a colleague's “No supplier found” either", () => {
    const [seen] = anans([
      anItem({ id: "one", assignees: [anan, ploy], noSupplierFound: [gaveUp(ploy, "Rang four.")] }),
    ]);

    expect(seen).toMatchObject({ words: "none", noSupplier: [] });
  });

  it("does not say that their own price was ruled out or chosen", () => {
    const [seen] = anans([
      anItem({ id: "one", quotes: [aPrice({ id: "a", ruledOut })], selectedQuoteId: "a" }),
    ]);

    expect(seen.words).toBe("yours");
    expect(seen.chosen).toBeNull();
    expect(seen.prices.map((quote) => quote.ruledOut)).toEqual([null]);
  });

  it("tells their own Items from the ones they are not on", () => {
    const [mine, notMine, answered] = anans([
      anItem({ id: "one" }),
      anItem({ id: "two", assignees: [ploy] }),
      anItem({ id: "three", noSupplierFound: [gaveUp(anan)] }),
    ]);

    expect([mine.words, notMine.words, answered.words]).toEqual([
      "none",
      "not_yours",
      "no_supplier",
    ]);
    expect([mine.isFinder, notMine.isFinder]).toEqual([true, false]);
  });
});

it("numbers the Items in the client's order and leaves out one that is gone", () => {
  const view = ownersView([anItem({ id: "one" }), anItem({ id: "two" }), anItem({ id: "three" })]);

  view.tender.items.splice(1, 1);

  expect(requestItems(view, mali.id).map(({ id, number }) => [id, number])).toEqual([
    ["one", 1],
    ["three", 3],
  ]);
});

describe("the next step of the page", () => {
  const chosen = anItem({
    id: "one",
    quotes: [aPrice({ id: "a" })],
    selectedQuoteId: "a",
    sellingPricePerUnit: 120,
  });
  const step = (view: ReturnType<typeof ownersView>, readerId = mali.id) =>
    requestPageState(view, requestItems(view, readerId), readerId, today).step;

  it("is the price sheet only where there is one that could be read", () => {
    expect(step(ownersView([chosen]))).toEqual({ kind: "price_sheet", unsold: [] });
    // Known to be a plan without one.
    expect(step(ownersView([chosen], { moneyLayer: false, priceSheet: null }))).toEqual({
      kind: "chosen",
    });

    for (const priceSheet of ["unreadable", "unknown"] as const) {
      for (const sellingPricePerUnit of [120, null]) {
        expect(
          step(ownersView([{ ...chosen, sellingPricePerUnit }], { priceSheet })),
          priceSheet,
        ).toEqual({ kind: "unread" });
      }
    }
  });

  it.each([
    ["nothing on it", { priced: 0, total: 0, leftOut: 1 }],
    ["a line fewer", { priced: 1, total: 1, leftOut: 0 }],
    ["a line more", { priced: 3, total: 3, leftOut: 0 }],
    ["a selling price fewer", { priced: 1, total: 2, leftOut: 0 }],
  ])("is no price sheet that says something else than the page: %s", (_case, sheet) => {
    const items = [chosen, { ...chosen, id: "two" }];

    expect(step(ownersView(items)).kind).toBe("price_sheet");
    // The mark aside, so that the count alone is enough.
    const page = ownersView(items);
    const { mark } = shownPriceSheet(page.tender, requestItems(page, mali.id));

    expect(step(ownersView(items, { priceSheet: { ...sheet, alternatives: [], mark } }))).toEqual({
      kind: "unread",
    });
  });

  it.each<[string, Partial<WholeItem>]>([
    ["selling price", { sellingPricePerUnit: 150 }],
    ["name", { productName: "Something else" }],
    ["quantity", { quantity: 20 }],
    ["unit", { unit: "box of 50" }],
  ])("is no price sheet with another %s than the page shows", (_fact, over) => {
    const two = [chosen, { ...chosen, id: "two" }];
    const other = ownersView([chosen, { ...two[1], ...over }]);

    if (other.screen !== "comparison") throw new Error("not the Owner's");

    expect(step(ownersView(two, { priceSheet: other.priceSheet }))).toEqual({ kind: "unread" });
    // The other way round, as when the change came between the two reads.
    expect(step({ ...other, priceSheet: (ownersView(two) as typeof other).priceSheet })).toEqual({
      kind: "unread",
    });
    expect(step(other).kind).toBe("price_sheet");
  });

  it("is no price sheet with the same lines in another order", () => {
    const two = [chosen, { ...chosen, id: "two", sellingPricePerUnit: 150 }];
    const turned = ownersView([{ ...two[0], sellingPricePerUnit: 150 }, { ...two[1], sellingPricePerUnit: 120 }]);

    if (turned.screen !== "comparison") throw new Error("not the Owner's");

    expect(step(ownersView(two, { priceSheet: turned.priceSheet }))).toEqual({ kind: "unread" });
  });

  it("is no price sheet that offers another product than the one shown as chosen", () => {
    const substitute = (alternativeProductName: string) => ({
      ...chosen,
      quotes: [aPrice({ id: "a", matchType: "alternative", alternativeProductName })],
    });
    const sheetOf = (...items: WholeItem[]) => {
      const { screen, ...view } = ownersView(items);

      if (screen !== "comparison" || !("priceSheet" in view)) throw new Error("not the Owner's");

      return view.priceSheet;
    };
    const one = substitute("Nitrile gloves");

    expect(step(ownersView([one])).kind).toBe("price_sheet");
    // As many lines and as many prices each time, and not the same offer.
    for (const [shown, other] of [
      [one, substitute("Vinyl gloves")],
      [one, chosen],
      [chosen, one],
    ]) {
      expect(step(ownersView([shown], { priceSheet: sheetOf(other) }))).toEqual({ kind: "unread" });
    }
    // Nor one that leaves out another number of Items.
    expect(
      step(ownersView([chosen, { ...chosen, id: "two", outcome: "no_bid" }], { priceSheet: sheetOf(chosen) })),
    ).toEqual({ kind: "unread" });
  });

  it.each([null, undefined])("is not ready while an Item is on only one of the reads (%s)", (plan) => {
    const view = ownersView([chosen, { ...chosen, id: "two" }], {
      moneyLayer: plan === undefined,
      ...(plan === null ? { priceSheet: null } : {}),
    });

    if (view.screen !== "comparison") throw new Error("not the Owner's");
    view.sheet.items.pop();

    expect(step(view)).toEqual({ kind: "unread" });
  });

  it.each([
    ["the quantity", { quantity: 20 }],
    ["the unit", { unit: "box of 50" }],
    ["the name", { productName: "Something else" }],
  ])("is not ready while the reads differ on %s, which is shown as it was counted", (_fact, over) => {
    for (const plan of [{}, { moneyLayer: false, priceSheet: null }]) {
      const view = ownersView([chosen], plan);
      const [row] = requestItems(view, mali.id);

      Object.assign(view.tender.items[0], over);

      expect(requestItems(view, mali.id)).toEqual([row]);
      expect(row).toMatchObject({ quantity: 10, unit: "piece" });
      expect(row.lineTotals.get("a")).toBe(1000);
      expect(step(view)).toEqual({ kind: "unread" });
    }
  });

  it("is not ready while the prices are of an Item more than the request has", () => {
    const view = ownersView([chosen, { ...chosen, id: "two" }], { moneyLayer: false, priceSheet: null });

    view.tender.items.pop();
    expect(step(view)).toEqual({ kind: "unread" });
  });

  it("names only the Items with a price that can be chosen", () => {
    const out = anItem({ id: "out", quotes: [aPrice({ id: "b", ruledOut })] });
    const open = anItem({ id: "open", quotes: [aPrice({ id: "c", ruledOut }), aPrice({ id: "d" })] });

    expect(step(ownersView([out, open]))).toEqual({ kind: "choose", items: ["open"] });
    expect(step(ownersView([out, chosen]))).toEqual({ kind: "all_ruled_out", items: ["out"] });
  });

  it("names the Items with no selling price while none has one, and then asks for the quotation", () => {
    const unsold = { ...chosen, sellingPricePerUnit: null };

    expect(step(ownersView([unsold, { ...unsold, id: "two" }]))).toEqual({
      kind: "price_sheet",
      unsold: [chosen.id, "two"],
    });
    expect(step(ownersView([chosen, { ...unsold, id: "two" }]))).toEqual({
      kind: "price_sheet",
      unsold: [],
    });
  });

  it("asks a colleague for their own prices and tells them of nobody else's", () => {
    const items = [anItem({ id: "one", assignees: [anan, ploy], quotes: chosen.quotes })];

    expect(step(colleaguesView(items, ploy.id), ploy.id)).toEqual({ kind: "add", items: ["one"] });
    expect(step(colleaguesView(items, anan.id), anan.id)).toEqual({ kind: "owner" });
  });
});

describe("what a reader still owes", () => {
  const owed = (items: WholeItem[], tender = {}) =>
    requestItems(ownersView(items, { tender }), mali.id).flatMap(({ id, isOwed }) => (isOwed ? id : []));
  const shared = (over: Partial<WholeItem> = {}) =>
    anItem({ id: "one", assignees: [mali, anan], ...over });

  it("is their own answer and not a colleague's", () => {
    expect(owed([shared({ noSupplierFound: [gaveUp(anan)] })])).toEqual(["one"]);
    expect(owed([shared({ quotes: [aPrice({ id: "a" })] })])).toEqual(["one"]);
    expect(owed([shared({ noSupplierFound: [gaveUp(mali)] })])).toEqual([]);
    expect(owed([shared({ quotes: [aPrice({ id: "a", sourcedByUserId: mali.id })] })])).toEqual([]);
  });

  it("is nothing on an Item they are not on, or that is over", () => {
    expect(owed([shared({ assignees: [anan] })])).toEqual([]);
    expect(owed([shared({ outcome: "no_bid" })])).toEqual([]);
    expect(owed([shared()], { submittedAt: "2026-08-14T03:00:00Z" })).toEqual([]);
  });
});

describe("the Item that stands open on arrival", () => {
  const items = owners([
    anItem({ id: "bare" }),
    anItem({ id: "decided", quotes: [aPrice({ id: "a" })], outcome: "cancelled" }),
    anItem({ id: "to choose", quotes: [aPrice({ id: "b" })] }),
  ]);

  const [other, out] = owners([
    anItem({ id: "other", quotes: [aPrice({ id: "c", matchType: "alternative" })] }),
    anItem({ id: "out", quotes: [aPrice({ id: "d", ruledOut })] }),
  ]);

  it.each([
    ["the one asked for", items, "bare", "bare"],
    ["the first to choose, where the one asked for is gone", items, "gone", "to choose"],
    ["the first to choose", items, null, "to choose"],
    ["the only one, whatever it has", items.slice(0, 1), null, "bare"],
    ["none, where there is nothing to choose", items.slice(0, 2), null, null],
    ["one with only a different product, which is a choice too", [...items.slice(0, 2), other], null, "other"],
    ["one with every price ruled out", [items[0], out], null, "out"],
    ["what can be chosen before what is all ruled out", [items[0], out, other], null, "other"],
  ])("%s", (_case, among, asked, open) => {
    expect(openedItem(among, asked)).toBe(open);
  });
});

it("names the unit of a price only where it is not the Item's own", () => {
  expect(otherUnit({ unit: "Piece" }, aPrice({ id: "a", quotedUnit: "piece " }))).toBeNull();
  expect(otherUnit({ unit: "piece" }, aPrice({ id: "a", quotedUnit: "box of 50" }))).toBe(
    "box of 50",
  );
});
