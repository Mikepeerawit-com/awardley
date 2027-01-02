import "server-only";

import { currentUser } from "@/lib/auth/session";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/** How giving the accountant's role, or taking it away, can end. Walked by `messages.test.ts`. */
export const accountantStatuses = [
  "given",
  "taken",
  "not_admin",
  "other_org",
  "not_found",
  "is_admin",
  "has_work",
  "failed",
] as const;

export type AccountantStatus = (typeof accountantStatuses)[number];

/** How many requests a refusal names. */
const named = 10;

/**
 * Make a colleague the accountant, or an ordinary member again (ADR-0049).
 *
 * Asked as the caller, because the database is what holds the rule: an Administrator of the same
 * organisation gives it, never to an Administrator, and never to somebody who still owns a
 * request or is assigned to an Item. `work` names the requests those are on.
 */
export async function setAccountant(
  { userId, accountant, shownOrgId }: { userId: string; accountant: boolean; shownOrgId?: string },
  store: SessionCookieStore,
): Promise<{ status: AccountantStatus; work?: string }> {
  const caller = await currentUser(store);

  if (shownElsewhere(caller, shownOrgId)) return { status: "other_org" };
  if (!caller?.isOrgAdmin) return { status: "not_admin" };

  const { data, error } = await createSessionClient(store).rpc("set_accountant", {
    person: userId,
    accountant,
  });

  if (error !== null) return { status: error.code === "42501" ? "not_admin" : "failed" };
  if (data.answer === "saved") return { status: accountant ? "given" : "taken" };
  if (data.answer !== "has_work") return { status: data.answer };

  const on = [...new Set([...data.owned, ...data.assigned])] as string[];
  const more = on.length > named ? [`+${on.length - named}`] : [];

  return { status: "has_work", work: [...on.slice(0, named), ...more].join(", ") };
}
