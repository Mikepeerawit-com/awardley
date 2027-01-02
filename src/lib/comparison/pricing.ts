import { sameUnit } from "@/lib/comparison/ranking";
import { asMoney, netCents, type Money } from "@/lib/price-sheet/price-sheet";
import { storedPrice } from "@/lib/quotes/stored-price";
import { isOffered, type DecidedItem } from "@/lib/tenders/outcome";

/**
 * The money on the comparison working sheet: what a Margin is, when it is allowed to be
 * a number, and what the totals bar underneath the Item rows adds up.
 *
 * Arithmetic only, over rows something else has already read — the same position
 * `@/lib/comparison/ranking` holds next door, and for the same reason: the interesting
 * cases here are a cost nobody has confirmed and a total that must be per-unit × quantity
 * rather than a sum of per-unit figures, and both are worth stating as fixtures rather
 * than staged as Tenders.
 *
 * **Margin is never stored.** It is `selling_price_per_unit − landed_cost_per_unit`, and
 * a stored copy would be a third number to keep in step with two that already move.
 * Nothing in this module writes, and nothing downstream of it persists what it returns.
 */

/** What the money rules need of a Tender Item. */
export type PricedItem = {
  quantity: number;
  landedCostPerUnit: number | null;
  /**
   * False means Unconfirmed: nothing has been added for shipping, duty or handling.
   *
   * A flag rather than the stored `landed_cost_confirmed_at`, because the arithmetic
   * only ever asks whether somebody has vouched for the cost — and the row being edited
   * in the browser knows the answer is about to become yes before any timestamp exists.
   */
  landedCostConfirmed: boolean;
  sellingPricePerUnit: number | null;
};

/** The same figures as a Tender Item stores them. A `SheetItem` satisfies it. */
export type StoredPricing = {
  quantity: number;
  landedCostPerUnit: number | null;
  landedCostConfirmedAt: string | null;
  sellingPricePerUnit: number | null;
};

/** A stored row as the arithmetic wants it: the timestamp read as the fact it records. */
export function pricedItem(row: StoredPricing): PricedItem {
  return {
    quantity: row.quantity,
    landedCostPerUnit: row.landedCostPerUnit,
    landedCostConfirmed: row.landedCostConfirmedAt !== null,
    sellingPricePerUnit: row.sellingPricePerUnit,
  };
}

/** A Margin, and whether it is allowed to be shown as a number. */
export type Margin = {
  perUnit: number;
  /**
   * The line at the selling price less the line at the cost, each in whole cents, so that the
   * lines add up to the total. Never a figure entered or stored in its own right.
   */
  onLine: Money;
  /**
   * Derived from an Unconfirmed Landed Cost, so understated in cost and overstated in
   * profit. Renders as provisional rather than as a number — nothing is blocked and
   * nobody is nagged; the figure simply stops pretending to be final.
   */
  provisional: boolean;
};

/**
 * The Margin on one Item, or null when there is nothing honest to compute one from.
 *
 * The confirmation is what makes it a number. Inferring "untouched" by comparing the cost
 * against the frozen Quote price breaks the moment shipping is genuinely zero, so it is
 * not done that way.
 *
 * It is asked while a price is being typed as well, so it is worked out from what would be
 * saved, and one that could not be saved has none.
 */
export function marginOf(item: PricedItem): Margin | null {
  const cost = asStored(item.landedCostPerUnit);
  const selling = asStored(item.sellingPricePerUnit);

  if (cost === null || selling === null) return null;

  return {
    perUnit: selling - cost,
    onLine: asMoney(netCents(selling, item.quantity) - netCents(cost, item.quantity)),
    provisional: !item.landedCostConfirmed,
  };
}

/**
 * Priced to the client with no cost to set against it, which is what an Item is left with when
 * the Quote behind an Unconfirmed cost goes. There is a Margin, and nobody can say it yet: it
 * reads as provisional, never as nothing and never as zero.
 */
export function isUncosted(
  item: Pick<PricedItem, "landedCostPerUnit" | "sellingPricePerUnit">,
): boolean {
  return item.sellingPricePerUnit !== null && item.landedCostPerUnit === null;
}

/**
 * What selecting a Quote does to the Landed Cost — or `null` for "leave it alone".
 *
 * The rule is one sentence and the reasoning is the whole of it: **selecting a different
 * Quote re-prefills the Landed Cost unless it has been hand-edited**, because the edit is
 * the more recent human judgment. It carries the shipping, duty and handling a supplier
 * price excludes, and discarding it silently at the moment somebody is switching between
 * two suppliers would understate the cost of the one they just chose.
 *
 * Hand-edited and Confirmed are the same fact here (ADR-0014): the act of writing a
 * Landed Cost by hand is what stamps `landed_cost_confirmed_at`, so an Unconfirmed cost
 * is exactly one still sitting at a pre-filled value and is safe to overwrite.
 *
 * A Quote priced in a unit the Item is not counted in fills nothing, for the reason
 * `rankQuotes` refuses to rank one: the pack size is a guess at what the supplier meant,
 * and a Landed Cost out by a factor of fifty is worse than an empty field.
 *
 * **The database applies it**, as `prefilled_landed_cost`, and a test holds the two to the same
 * answer on which units are the same: change one, change the other. The exact amount is the
 * database's alone. It rounds the stored decimal to the four places a cost has, and fills
 * nothing for a price too long for a cost or a unit of more than 1,000 bytes. This hands the
 * price on as a JavaScript number and does none of that.
 */
export function prefillLandedCost(
  item: { unit: string; landedCostConfirmedAt: string | null },
  /** The newly Selected Quote, or null when the selection has just come back off. */
  quote: { quotedUnit: string; unitPriceReporting: number } | null,
): { landedCostPerUnit: number | null } | null {
  if (item.landedCostConfirmedAt !== null) return null;

  if (quote === null || !sameUnit(quote.quotedUnit, item.unit)) {
    return { landedCostPerUnit: null };
  }

  return { landedCostPerUnit: quote.unitPriceReporting };
}

/** What the totals bar under the Item rows says, and nothing more. */
export type SheetTotals = {
  /** The Items offered to the client: the only ones in any figure here. */
  itemCount: number;
  /** How many Items carry a selling price — the coverage the three money figures cover. */
  pricedCount: number;
  /**
   * Σ `selling_price_per_unit × quantity`, in the Tender's Reporting Currency. What the Bid
   * comes to, and the total before VAT of the client's file to the cent ({@link netCents}). Never summed across Tenders without breaking out per currency (ADR-0036).
   */
  bidTotal: Money;
  /** What the Items in the Bid total cost us. One with no selling price yet is not in it. */
  landedCostTotal: Money;
  /** True when an Item with a selling price has no cost, so the cost is not all there. */
  landedCostProvisional: boolean;
  marginTotal: Money;
  /** True when any Item with a selling price has an Unconfirmed Landed Cost, or none. */
  marginProvisional: boolean;
};

/**
 * The whole Tender's money, added up.
 *
 * **An Item we do not offer, or the client cancelled, is in none of it** ({@link isOffered}).
 * It keeps the prices it had, and the client's file leaves it out by the same rule.
 *
 * **Every total is per-unit × quantity.** The per-unit figures are what the rows hold and
 * what people type, so a bar that summed them would read as a plausible total while being
 * out by whatever the quantities are — three orders of magnitude on a Tender for 500
 * boxes, and invisible from the bar itself.
 *
 * **An Item missing a figure is left out of that total rather than counted as zero**: a
 * Tender half-priced is not a Tender with a free Item in it, and a landed cost read
 * as zero would report the whole selling price as Margin. `pricedCount` beside the figures
 * is what says how much of the Tender they cover, and all three cover the same Items: a cost
 * whose Item has no selling price yet waits for it.
 *
 * The three money figures are three sums, not one subtraction: an Item with a selling
 * price and no landed cost is counted as covered and joins the Bid total, but adds
 * nothing to the cost or the Margin, so the bar only reads as Bid less cost equals Margin
 * once every covered Item carries both figures. Until then both are marked provisional. Deriving the Margin total by subtraction
 * instead would report an unknown cost as no cost at all — the one arithmetic here that
 * flatters us.
 */
export function sheetTotals(rows: (StoredPricing & DecidedItem)[]): SheetTotals {
  const items = rows.filter(isOffered).map(pricedItem);
  const priced = items.filter((item) => item.sellingPricePerUnit !== null);
  const costed = priced.filter((item) => item.landedCostPerUnit !== null);
  const uncosted = items.some(isUncosted);
  const cost = sum(costed, "landedCostPerUnit");

  return {
    itemCount: items.length,
    pricedCount: priced.length,
    bidTotal: asMoney(sum(priced, "sellingPricePerUnit")),
    landedCostTotal: asMoney(cost),
    landedCostProvisional: uncosted,
    marginTotal: asMoney(sum(costed, "sellingPricePerUnit") - cost),
    // One understated cost understates the whole bar: the total is no more final than the
    // least final figure in it.
    marginProvisional: uncosted || costed.some((item) => !item.landedCostConfirmed),
  };
}

/** In whole cents, by the file's own rounding, so that a total here is the one the client is sent. */
function sum(items: PricedItem[], figure: "sellingPricePerUnit" | "landedCostPerUnit"): bigint {
  return items.reduce(
    (total, { quantity, [figure]: perUnit }) =>
      perUnit === null ? total : total + netCents(perUnit, quantity),
    BigInt(0),
  );
}

/** A typed amount as `numeric(14,4)` will keep it, or null for one it has no room for. */
function asStored(perUnit: number | null): number | null {
  if (perUnit === null || perUnit < 0 || perUnit >= 1e10) return null;

  // Nothing above zero is left of it, and zero is a price here.
  return storedPrice(String(perUnit)) ?? 0;
}
