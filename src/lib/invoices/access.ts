import "server-only";

import { cache } from "react";

import { currentUser, type SessionUser } from "@/lib/auth/session";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/**
 * Who may use the tax invoices: an Administrator or the accountant of the Active Org, and for
 * the accountant nothing else is open (ADR-0049).
 *
 * The answer is `invoice_org_id()`'s, which every table, function and file of the invoices asks
 * too. This only says what to draw and where to send somebody. Read once for a request.
 */
export const invoiceAccess = cache(async function invoiceAccess(
  store: SessionCookieStore,
): Promise<{ user: SessionUser; isAccountant: boolean } | null> {
  const user = await currentUser(store);

  if (!user) return null;

  const { data: orgId } = await createSessionClient(store).rpc("invoice_org_id");

  return orgId === user.orgId ? { user, isAccountant: !user.isOrgAdmin } : null;
});

/** Whether this is somebody the rest of the app is closed to. */
export async function isAccountant(store: SessionCookieStore): Promise<boolean> {
  return (await invoiceAccess(store))?.isAccountant ?? false;
}
