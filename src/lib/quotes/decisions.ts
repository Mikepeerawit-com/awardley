import "server-only";

import { batchSize, everyRow, inBatches } from "@/lib/supabase/in-batches";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

/**
 * What the Owner decided about a Tender: the Selected Quotes, the money and what is Ruled Out.
 *
 * Seven columns that no member's own session may read (ADR-0044), so they are read
 * here and nowhere else, through the functions of
 * `20261228000000_what_a_member_may_read.sql`. The database decides who is told what, and
 * somebody it does not tell gets no row rather than an error. A screen asks once for the
 * whole Tender, never once an Item.
 */

/** One Item's decision. For anybody but the Owner, only that their own Quote is Selected. */
export type ItemDecision = {
  tender_item_id: string;
  selected_quote_id: string | null;
  /** Null when the reader is not the Owner, who alone may know. */
  landed_cost_is_confirmed: boolean | null;
  landed_cost_per_unit: number | null;
  landed_cost_confirmed_at: string | null;
  selling_price_per_unit: number | null;
};

export type QuoteRuling = {
  quote_id: string;
  ruled_out_by_user_id: string;
  ruled_out_at: string;
  ruled_out_note: string | null;
};

/** Every decision on a Tender that this reader may know of, keyed by Item. */
export async function decisionsOn(
  tenderId: string,
  store: SessionCookieStore,
): Promise<Map<string, ItemDecision>> {
  const supabase = createSessionClient(store);
  const rows = await everyRow<ItemDecision>((from, to) =>
    supabase
      .rpc("tender_item_decisions", { tender: tenderId })
      .order("tender_item_id")
      .range(from, to),
  );

  return new Map(rows.map((row) => [row.tender_item_id, row]));
}

/**
 * The decision on one Item, as far as this reader may know of it. A write that turns on what
 * is decided asks `standingDecision` instead, which does not depend on who is asking.
 */
export function decisionOn(
  { tenderId, tenderItemId }: { tenderId: string; tenderItemId: string },
  supabase: ReturnType<typeof createSessionClient>,
) {
  return supabase
    .rpc("tender_item_decisions", { tender: tenderId })
    .eq("tender_item_id", tenderItemId)
    .maybeSingle<ItemDecision>();
}

/** Every Quote on a Tender that is Ruled Out, keyed by Quote. Empty for all but the Owner. */
export async function rulingsOn(
  tenderId: string,
  store: SessionCookieStore,
): Promise<Map<string, QuoteRuling>> {
  const supabase = createSessionClient(store);
  const rows = await everyRow<QuoteRuling>((from, to) =>
    supabase.rpc("quote_rulings", { tender: tenderId }).order("quote_id").range(from, to),
  );

  return new Map(rows.map((row) => [row.quote_id, row]));
}

/**
 * Which of these Items have a Quote from anybody. Everybody is told alike, because Progress
 * and Sourcing Overdue read the same for everybody. A batch cannot be answered with more
 * Items than it asked about, so none of the answers is cut short.
 */
export async function itemsWithQuotes(
  itemIds: string[],
  supabase: ReturnType<typeof createSessionClient>,
): Promise<string[]> {
  return inBatches(
    itemIds,
    async (items): Promise<string[]> => {
      const { data, error } = await supabase.rpc("items_with_quotes", { items });

      if (error !== null) throw new Error(`Could not read what is Quoted: ${error.message}`);

      return data;
    },
    batchSize,
  );
}
