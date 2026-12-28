import "server-only";

import { createServiceClient } from "@/lib/supabase/service-client";

/** An Item's place, as the caller's own session read it off the row. */
export type ItemPlace = { tenderItemId: string; tenderId: string; orgId: string };

/**
 * What stands decided on an Item, for a write that has to know before it goes ahead.
 *
 * Asked as the service role, so that the answer does not depend on who is asking.
 * **So it is for deciding what to write or refuse, and is never handed to a screen.**
 *
 * RLS does not stand behind this read, so the caller must have read the Item through their
 * own session first. The Organisation and Tender are the ones that row carried, and an Item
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
