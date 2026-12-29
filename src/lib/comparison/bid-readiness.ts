import { itemsNeedingDecision, type ComparedItem } from "@/lib/comparison/ranking";
import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";
import type { ItemOutcome } from "@/lib/tenders/outcome";

/** What the sheet's header says after how many Items are decided, if it says anything. */
export type BidReadiness =
  | { state: "undecided"; count: number }
  | { state: "unpriced"; count: number }
  | { state: "ready" }
  /** Every Item has a Selected Quote, and still nobody may be told to build the Bid. */
  | { state: "not_ready" };

/**
 * Whether the Bid is ready to build, decided here and nowhere else.
 *
 * In this order, and the first that applies is the answer:
 *
 * 1. **An Item without a Selected Quote** → `undecided`. Every Item counts, in the Bid or
 *    not, because "every item has a selected quote" is the sentence this one follows.
 * 2. **The plan (`"unknown"`) or the prices (`"unreadable"`) did not come back** →
 *    `not_ready`. What was not read may be a missing price.
 * 3. **An Item on the price sheet without a selling price** → `unpriced`, by the price
 *    sheet's own count, so that the two cannot disagree.
 * 4. **No Item still in the Bid** → `not_ready`. An Item with an Outcome is out of it,
 *    whichever of the four it is and whatever Quote is selected on it. The same answer for
 *    a Tender with no Items, and for an Item in the Bid that the sheet does not have yet.
 * 5. Otherwise `ready`. A plan known to be without the money layer (`null`) gets here with
 *    no prices to wait for.
 */
export function bidReadiness({
  items,
  tenderItems,
  priceSheet,
}: {
  items: (ComparedItem & { id: string })[];
  /** The Tender's own Items, which is where their Outcomes are. */
  tenderItems: { id: string; outcome: ItemOutcome | null }[];
  priceSheet: PriceSheetSummary | "unreadable" | "unknown" | null;
}): BidReadiness {
  const undecided = itemsNeedingDecision(items);

  if (undecided > 0) return { state: "undecided", count: undecided };
  if (priceSheet === "unknown" || priceSheet === "unreadable") return { state: "not_ready" };
  if (priceSheet !== null && priceSheet.priced < priceSheet.total) {
    return { state: "unpriced", count: priceSheet.total - priceSheet.priced };
  }
  // The price sheet comes from a read of its own, so an empty one is believed too.
  if (priceSheet !== null && priceSheet.total === 0) return { state: "not_ready" };

  const onTheSheet = new Set(items.map(({ id }) => id));
  const inTheBid = tenderItems.filter(({ outcome }) => outcome === null);

  return inTheBid.length > 0 && inTheBid.every(({ id }) => onTheSheet.has(id))
    ? { state: "ready" }
    : { state: "not_ready" };
}
