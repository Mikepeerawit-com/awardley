import { describe, expect, it } from "vitest";

import { priceSheetSummary } from "@/lib/price-sheet/price-sheet";
import { itemOutcomes, type ItemOutcome } from "@/lib/tenders/outcome";

import { bidReadiness, type BidReadiness } from "./bid-readiness";

/** One Item of a Tender: in the Bid, decided and priced unless a row below says otherwise. */
type Case = { quote?: false; price?: false; outcome?: ItemOutcome };

/** The price sheet as the screen hands it over: read, not on the plan, or not known. */
const plans = ["priced", "no money layer", "unread", "unknown plan"] as const;

type Plan = (typeof plans)[number];

function readiness(cases: Case[], plan: Plan): BidReadiness {
  const summary = priceSheetSummary(
    cases.map(({ price, outcome = null }) => ({
      productName: "Gauze",
      outcome,
      sellingPricePerUnit: price === false ? null : 5,
      offeredInstead: null,
    })),
  );

  return bidReadiness({
    items: cases.map(({ quote }, index) => ({
      id: `item-${index}`,
      quantity: 1,
      unit: "box",
      selectedQuoteId: quote === false ? null : `quote-${index}`,
    })),
    tenderItems: cases.map(({ outcome = null }, index) => ({ id: `item-${index}`, outcome })),
    priceSheet: {
      priced: summary,
      "no money layer": null,
      unread: "unreadable" as const,
      "unknown plan": "unknown" as const,
    }[plan],
  });
}

const ready = { state: "ready" };
const not = { state: "not_ready" };
const undecided = (count: number) => ({ state: "undecided", count });
const unpriced = (count: number) => ({ state: "unpriced", count });

const open: Case = {};
const noQuote: Case = { quote: false };
const noPrice: Case = { price: false };
const noBid: Case = { outcome: "no_bid" };
const cancelled: Case = { outcome: "cancelled" };

/** Every state there is, and what each plan makes of it, in the order of `plans`. */
const table: [string, Case[], [object, object, object, object]][] = [
  ["no Items", [], [not, not, not, not]],
  ["one Item with all it needs", [open], [ready, ready, not, not]],
  ["several Items with all they need", [open, open], [ready, ready, not, not]],
  ["an Item without a Selected Quote", [open, noQuote], [undecided(1), undecided(1), undecided(1), undecided(1)]],
  ["no Item with a Selected Quote", [noQuote, noQuote], [undecided(2), undecided(2), undecided(2), undecided(2)]],
  // Where there are no prices on the plan, a price nobody can enter is not missing.
  ["a selling price missing", [open, noPrice], [unpriced(1), ready, not, not]],
  ["every selling price missing", [noPrice, noPrice], [unpriced(2), ready, not, not]],
  ["neither a Quote nor a price", [{ quote: false, price: false }], [undecided(1), undecided(1), undecided(1), undecided(1)]],

  // Out of the Bid, each with a Quote still selected on it.
  ["one Item not bid", [open, noBid], [ready, ready, not, not]],
  ["one Item cancelled", [open, cancelled], [ready, ready, not, not]],
  ["every Item not bid", [noBid, noBid], [not, not, not, not]],
  ["every Item cancelled", [cancelled], [not, not, not, not]],
  ["not bid and cancelled, and nothing else", [noBid, cancelled], [not, not, not, not]],
  ["every Item won", [{ outcome: "won" }], [not, not, not, not]],
  ["every Item lost", [{ outcome: "lost" }], [not, not, not, not]],
  ["one Item of each Outcome, and nothing else", itemOutcomes.map((outcome) => ({ outcome })), [not, not, not, not]],
  ["one Item won and one still open", [{ outcome: "won" }, open], [ready, ready, not, not]],

  ["a price missing only on an Item that is out", [open, { ...noBid, price: false }], [ready, ready, not, not]],
  ["a price missing in the Bid, beside an Item that is out", [noPrice, noBid], [unpriced(1), ready, not, not]],
  // The sentence before this one counts every Item, so this one goes by the same count.
  ["a Quote missing only on an Item that is out", [open, { ...noBid, quote: false }], [undecided(1), undecided(1), undecided(1), undecided(1)]],
];

describe("whether the Bid is ready to build", () => {
  it.each(
    table.flatMap(([what, cases, says]) =>
      plans.map((plan, index) => [what, plan, cases, says[index]] as const),
    ),
  )("%s (%s)", (_what, plan, cases, says) => {
    expect(readiness(cases, plan)).toEqual(says);
  });

  it.each([null, { priced: 1, total: 1, leftOut: 0, alternatives: [] }])(
    "is not while the Tender has an Item in the Bid that the sheet does not (%j)",
    (priceSheet) => {
      expect(
        bidReadiness({
          items: [{ id: "a", quantity: 1, unit: "box", selectedQuoteId: "quote-a" }],
          tenderItems: [
            { id: "a", outcome: null },
            { id: "b", outcome: null },
          ],
          priceSheet,
        }),
      ).toEqual(not);
    },
  );

  it("believes a price sheet with nothing on it over an Item that still looks open", () => {
    expect(
      bidReadiness({
        items: [{ id: "a", quantity: 1, unit: "box", selectedQuoteId: "quote-a" }],
        tenderItems: [{ id: "a", outcome: null }],
        priceSheet: { priced: 0, total: 0, leftOut: 1, alternatives: [] },
      }),
    ).toEqual(not);
  });
});
