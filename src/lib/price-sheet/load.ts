import "server-only";

import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import {
  createSessionClient,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { ownsTender } from "@/lib/tenders/viewer";

import { readPriceSheetItems } from "./items";
import {
  priceSheet,
  priceSheetSummary,
  type PriceSheet,
  type VatRate,
} from "./price-sheet";

export type PriceSheetResult =
  | { ok: true; sheet: PriceSheet }
  | { ok: false; reason: "not_found" | "nothing_on_it" | "failed" };

/**
 * One Tender's price sheet, for its Owner and nobody else (ADR-0020), on a plan with the
 * money layer (ADR-0040).
 *
 * **It has a read of its own.** The comparison sheet and the Tender detail both carry
 * suppliers, costs, notes and colleagues' names; what is never selected here or in
 * {@link readPriceSheetItems} cannot end up in a file that is sent to the client.
 *
 * Everybody who may not have it gets the one answer a Tender that does not exist gets. A
 * read that failed is a refusal and never a shorter sheet: a missing Item looks to the
 * client exactly like one we did not offer.
 */
export async function loadPriceSheet(
  {
    tenderId,
    vatRate,
    at,
  }: { tenderId: string; vatRate: VatRate; /** The run instant (ADR-0010). */ at: Date },
  store: SessionCookieStore,
): Promise<PriceSheetResult> {
  const caller = await currentUser(store);

  if (!caller || !uuid.test(tenderId)) return { ok: false, reason: "not_found" };

  const supabase = createSessionClient(store);
  const [tender, settings] = await Promise.all([
    supabase
      .from("tenders")
      .select("reference, client_name, reporting_currency, owner_user_id")
      .match(inOrg(caller.orgId, tenderId))
      .maybeSingle(),
    orgSettingsOf(caller.orgId),
  ]);

  if (tender.error) return { ok: false, reason: "failed" };

  const { data } = tender;

  if (
    data === null ||
    !ownsTender({ ownerUserId: data.owner_user_id, callerId: caller.id }) ||
    !settings.plan.moneyLayer
  ) {
    return { ok: false, reason: "not_found" };
  }

  const items = await readPriceSheetItems(tenderId, store);

  if (items === null) return { ok: false, reason: "failed" };
  // Every Item not bid or cancelled. Items without a price are a sheet all the same.
  if (priceSheetSummary(items).total === 0) return { ok: false, reason: "nothing_on_it" };

  return {
    ok: true,
    sheet: priceSheet(
      {
        clientName: data.client_name,
        reference: data.reference,
        date: todayIn(settings.timezone, at),
        currency: data.reporting_currency,
        vatRate,
      },
      items,
    ),
  };
}

/** Anything else is a database error, where a wrong address should be a wrong address. */
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
