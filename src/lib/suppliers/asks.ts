import "server-only";

import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/**
 * "I asked them", and taking it back. A note for the asker and the Tender's Owner: Awardley sends
 * nothing, and the Item still needs a price (ADR-0050).
 */
export type AskProblem = "priced" | "closed" | "not_finding" | "not_found" | "failed";

export async function askSupplier(
  asked: { itemId: string; supplierId: string },
  store: SessionCookieStore,
): Promise<AskProblem | null> {
  return answer(await press("ask_supplier", asked, store), "asked");
}

export async function takeBackAsk(
  asked: { itemId: string; supplierId: string },
  store: SessionCookieStore,
): Promise<AskProblem | null> {
  return answer(await press("take_back_ask", asked, store), "taken_back");
}

async function press(
  name: "ask_supplier" | "take_back_ask",
  { itemId, supplierId }: { itemId: string; supplierId: string },
  store: SessionCookieStore,
) {
  return createSessionClient(store).rpc(name, { item: itemId, supplier: supplierId });
}

function answer({ data, error }: { data: unknown; error: unknown }, done: string): AskProblem | null {
  if (error !== null) return "failed";

  return data === done ? null : (data as AskProblem);
}
