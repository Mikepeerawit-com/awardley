import "server-only";

import { decisionsOn } from "@/lib/quotes/decisions";
import { everyRow } from "@/lib/supabase/in-batches";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import type { ItemOutcome } from "@/lib/tenders/outcome";

import { offeredInstead, type PriceSheetSource } from "./price-sheet";

/**
 * A Tender's Items as its price sheet needs them, or null when they could not be read.
 *
 * **The one read behind both the step and the file**, so that what the Owner confirms is
 * what the client gets. It answers for a failure: a missing Item, or an Alternative that
 * did not come back, would look exactly like one that is not there.
 *
 * No supplier, cost or colleague is in what it answers, so none can end up in the file. It
 * answers the Tender's Owner alone, because the database tells nobody else what is decided;
 * the plan is the caller's question.
 */
export async function readPriceSheetItems(
  tenderId: string,
  store: SessionCookieStore,
): Promise<PriceSheetSource[] | null> {
  const supabase = createSessionClient(store);
  const read = await Promise.all([
    everyRow<ItemDbRow>((from, to) =>
      supabase
        .from("tender_items")
        .select(itemColumns)
        .eq("tender_id", tenderId)
        .order("ordinal")
        .order("id")
        .range(from, to)
        .overrideTypes<ItemDbRow[], { merge: false }>(),
    ),
    decisionsOn(tenderId, store),
  ]).catch(() => null);

  if (read === null) return null;

  const [rows, decisions] = read;
  const items: PriceSheetSource[] = [];

  for (const row of rows) {
    const decision = decisions.get(row.id);

    // The Owner is answered for every Item, and told whether its cost is confirmed. Anybody
    // else is not, and an Item with no answer would read as one without a price.
    if (!decision || decision.landed_cost_is_confirmed === null) return null;

    const selected = row.offers.find((quote) => quote.id === decision.selected_quote_id) ?? null;

    // A selection whose Quote did not come back could be an Alternative nobody is told of.
    if (decision.selected_quote_id !== null && selected === null) return null;

    items.push({
      productName: row.product_name,
      specification: row.description,
      materialCode: row.material_code,
      clientRequestNumber: row.client_request_number,
      quantity: Number(row.quantity),
      unit: row.unit,
      outcome: row.outcome,
      sellingPricePerUnit:
        decision.selling_price_per_unit === null ? null : Number(decision.selling_price_per_unit),
      offeredInstead: offeredInstead(
        selected && {
          matchType: selected.match_type,
          alternativeProductName: selected.alternative_product_name,
        },
      ),
    });
  }

  return items;
}

/**
 * Of the Quotes, what the client could be offered and nothing about who offers it. Which one
 * is Selected is no column a session may read (ADR-0044), so it is `decisionsOn` that says.
 */
const itemColumns =
  "id, product_name, description, quantity, unit, material_code, client_request_number, " +
  "outcome, offers:quotes!quotes_tender_item_id_fkey(id, match_type, alternative_product_name)";

type ItemDbRow = {
  id: string;
  product_name: string;
  description: string | null;
  quantity: number;
  unit: string;
  material_code: string | null;
  client_request_number: string | null;
  outcome: ItemOutcome | null;
  offers: { id: string; match_type: string; alternative_product_name: string | null }[];
};
