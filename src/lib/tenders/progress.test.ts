import { describe, expect, it } from "vitest";

import {
  notYetSourcedCount,
  sourcingDeadlineStatus,
  tenderProgress,
  yourProgress,
  type ClassifiedTender,
  type SourcedItem,
} from "./progress";

/**
 * The worklist's rules, as arithmetic.
 *
 * Everything here is a fixture rather than a staged Tender, because the interesting
 * cases are combinations — an Item nobody could source sitting beside one nobody has
 * tried — and staging each one through the database would bury the rule under setup.
 * `worklist.test.ts` holds the other half: that a real read produces these shapes.
 */

function item(overrides: Partial<SourcedItem> = {}): SourcedItem {
  return { outcome: null, quoteCount: 0, noSupplierFoundCount: 0, ...overrides };
}

/**
 * A Tender in no trouble at all: never submitted, both deadlines well beyond the rolling
 * window, one Item nobody has started. It reads as Progress `new` with a calm row, so
 * every test below reads as the one change that moves it somewhere.
 */
function tender(overrides: Partial<ClassifiedTender> = {}): ClassifiedTender {
  return {
    submittedAt: null,
    internalQuoteDeadline: "2026-08-25",
    clientSubmissionDeadline: "2026-09-01",
    items: [item()],
    ...overrides,
  };
}

describe("yourProgress", () => {
  const price = { quoteCount: 1 };
  const none = { noSupplierFoundCount: 1 };

  it.each([
    ["new", "nothing answered", [{}, {}]],
    ["sourcing", "one of two answered", [price, {}]],
    ["sourcing", "one of two not to be found", [none, {}]],
    ["quoted", "every one answered, whichever way", [price, none]],
    ["quoted", "none of the Items theirs", []],
    // Nobody asks for a price on it any more, as on My work.
    ["quoted", "the one left already answered for by the client", [price, { outcome: "lost" }]],
    ["new", "one of two answered for by the client", [{}, { outcome: "cancelled" }]],
  ] as const)("is `%s` with %s", (says, _case, items) => {
    const held = { submittedAt: null, items: items.map((over) => item(over)) };

    expect(yourProgress(held)).toBe(says);
    expect(yourProgress({ ...held, submittedAt: "2026-08-08T03:00:00Z" })).toBe("submitted");
  });
});

describe("tenderProgress", () => {
  it("is `new` while nobody has priced anything", () => {
    expect(tenderProgress(tender({ items: [item(), item()] }))).toBe("new");
  });

  it("is `sourcing` once one Item has a Quote and another has none", () => {
    expect(tenderProgress(tender({ items: [item({ quoteCount: 1 }), item()] }))).toBe(
      "sourcing",
    );
  });

  it("is `quoted` once every Item has one", () => {
    const items = [item({ quoteCount: 1 }), item({ quoteCount: 3 })];

    expect(tenderProgress(tender({ items }))).toBe("quoted");
  });

  it("does not let an Item marked `no_bid` pin the Tender at `sourcing`", () => {
    // The rule ADR-0001 spells out. Without the exclusion, one Item we chose not to bid
    // holds the whole Tender at `sourcing` forever, and no amount of work moves it.
    const items = [item({ quoteCount: 2 }), item({ outcome: "no_bid" })];

    expect(tenderProgress(tender({ items }))).toBe("quoted");
  });

  it("does not call a Tender we declined outright `quoted`", () => {
    // Nobody rang a supplier, so nothing was quoted. `every` over an empty list is true,
    // which is the shape this asserts against: excluding `no_bid` must not turn "there
    // was nothing to price" into "everything was priced".
    const items = [item({ outcome: "no_bid" }), item({ outcome: "no_bid" })];

    expect(tenderProgress(tender({ items }))).toBe("new");
  });

  it("still counts an Item that was lost, or cancelled, as needing a Quote", () => {
    // Only `no_bid` is excused: it is the one Outcome that says we never intended to
    // price the Item. A lost Item was bid, so a Tender missing its Quote is missing data.
    const items = [item({ quoteCount: 2 }), item({ outcome: "lost" })];

    expect(tenderProgress(tender({ items }))).toBe("sourcing");
  });

  it("is `submitted` the moment the Bid went out, whatever the Quotes say", () => {
    // Top-down: `submitted_at` is a fact, and a Tender that went to the client without
    // every Item priced is a real thing that happened, not a Tender still sourcing.
    const submitted = tender({ submittedAt: "2026-08-09T04:00:00Z", items: [item()] });

    expect(tenderProgress(submitted)).toBe("submitted");
  });
});

describe("notYetSourcedCount", () => {
  it("counts only Items with neither a Quote nor a No Supplier Found", () => {
    // The third state is the whole point. An Assignee who rang round and reported back
    // has answered; counting them as a gap is how a team learns to ignore the nag.
    const mixed = tender({
      items: [
        item(),
        item(),
        item({ quoteCount: 2 }),
        item({ noSupplierFoundCount: 1 }),
      ],
    });

    expect(notYetSourcedCount(mixed)).toBe(2);
  });

  it("is zero once every Item has been answered for, either way", () => {
    const answered = tender({
      items: [item({ quoteCount: 1 }), item({ noSupplierFoundCount: 1 })],
    });

    expect(notYetSourcedCount(answered)).toBe(0);
  });
});

describe("sourcingDeadlineStatus", () => {
  // The day everything below is placed around, as everywhere else in this file.
  const today = "2026-08-10";

  it("counts the days to the Assignee's own deadline, forwards and backwards", () => {
    expect(sourcingDeadlineStatus("2026-08-12", today).days).toBe(2);
    expect(sourcingDeadlineStatus("2026-08-10", today).days).toBe(0);
    expect(sourcingDeadlineStatus("2026-08-07", today).days).toBe(-3);
  });

  it("holds the rolling window at seven days, inclusive, and goes quiet beyond it", () => {
    // The boundary a fixture-based test cannot reach twice: the seventh day is still
    // inside the window and the eighth is not, and the difference is one lamp.
    expect(sourcingDeadlineStatus("2026-08-17", today).tone).toBe("signal");
    expect(sourcingDeadlineStatus("2026-08-18", today).tone).toBe("calm");
  });

  it("calls a day already gone by an alarm, because the Item is this reader's and late", () => {
    // Every row of My work is an Item its reader has not dealt with.
    expect(sourcingDeadlineStatus("2026-08-09", today)).toEqual({ tone: "alarm", days: -1 });
    expect(sourcingDeadlineStatus("2026-08-10", today).tone).toBe("signal");
  });
});
