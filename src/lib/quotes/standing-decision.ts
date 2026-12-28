import "server-only";

import { createServiceClient } from "@/lib/supabase/service-client";

/** An Item's place, as the caller's own session read it off the row. */
export type ItemPlace = { tenderItemId: string; tenderId: string; orgId: string };

/**
 * What stands decided on an Item, for a write that has to know before it goes ahead.
 *
 * Asked as the service role, so that the answer does not turn on what the reader may be told:
 * an Owner on a plan without the money is not told when a cost was confirmed.
 * **So it is for deciding what to write or refuse, and is never handed to a screen.**
 *
 * RLS does not stand behind this read, so the caller must have read the Item through their
 * own session, and checked that the act is theirs, first. The Organisation and Tender are the ones that row carried, and an Item
 * that is no longer there under both is no row. The error comes back with it: "nothing is
 * Selected" and "that could not be read" are not the same.
 */
export function standingDecision({ tenderItemId, tenderId, orgId }: ItemPlace) {
  return createServiceClient()
    .from("tender_items")
    .select("selected_quote_id, landed_cost_confirmed_at")
    .eq("id", tenderItemId)
    .eq("tender_id", tenderId)
    .eq("org_id", orgId)
    .maybeSingle<{
      selected_quote_id: string | null;
      landed_cost_confirmed_at: string | null;
    }>();
}

/**
 * Whether an organisation has this Quote at all, for a refusal that has to tell "not yours to
 * judge" from "no longer there" when RLS has shown the caller nothing. The organisation is
 * the caller's own, and only the refusal is ever handed on.
 */
export async function quoteIsIn(orgId: string, quoteId: string): Promise<boolean> {
  const { data } = await createServiceClient()
    .from("quotes")
    .select("id")
    .eq("id", quoteId)
    .eq("org_id", orgId)
    .maybeSingle();

  return data !== null;
}
