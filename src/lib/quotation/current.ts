import "server-only";

import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/** The quotation a request leads back to. */
export type CurrentQuotation = { number: string; sentAt: string | null };

/** The draft, or the one that stands. The database answers the Tender's Owner and nobody else. */
export async function currentQuotation(
  tenderId: string,
  store: SessionCookieStore,
): Promise<CurrentQuotation | null> {
  const { data } = await createSessionClient(store)
    .from("quotations")
    .select("number, sent_at")
    .eq("tender_id", tenderId)
    .is("replaced_by_id", null)
    .order("sent_at", { ascending: true, nullsFirst: true })
    .limit(1)
    .maybeSingle();

  return data && { number: data.number, sentAt: data.sent_at };
}
