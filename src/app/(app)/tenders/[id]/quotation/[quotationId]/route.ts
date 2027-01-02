import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { paperDownload, refusedDownload } from "@/lib/papers/download";
import { cannotDownloadPaper } from "@/lib/papers/words";
import { loadQuotation } from "@/lib/quotation/load";
import { quotationPaper } from "@/lib/quotation/paper";
import { runInstantFrom } from "@/lib/run-instant";

/**
 * A quotation as a download: `/tenders/<id>/quotation/<quotation>?shown=<mark>&version=<n>&sign=<mark>`.
 *
 * An address, for the reason the price sheet's is one. Every refusal is the same sentence but
 * one: a draft is no longer what its Owner saw.
 *
 * `sign` names the signature and stamp that were on the page when the box was ticked, and puts
 * them on this one file. It is never kept: the next download asks again.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tenders/[id]/quotation/[quotationId]">,
): Promise<Response> {
  const { id, quotationId } = await params;
  const asked = new URL(request.url).searchParams;
  const store = await cookies();
  const [view, locale] = await Promise.all([
    loadQuotation({ tenderId: id, quotationId, at: runInstantFrom(request) }, store),
    getLocale(),
  ]);

  const refusal = (why?: "changed") => cannotDownloadPaper(locale, "quotation", why);

  if (view === null || view.quotation === null) return refusedDownload(404, refusal());

  // A sent one no longer follows the prices. It may have been sent since the page was read, with
  // other terms than are on it. And one typed for another client was not saved as it now reads.
  const hasMoved =
    asked.get("version") !== String(view.quotation.version) ||
    view.isTypedForAnother ||
    (view.quotation.sentOn === null && asked.get("shown") !== view.mark);

  if (hasMoved) return refusedDownload(409, refusal("changed"));

  return paperDownload(
    quotationPaper(view.says, view.terms, {
      number: view.quotation.number,
      date: view.date,
      currency: view.tender.currency,
      vatRate: view.vatRate,
    }),
    { on: view, sign: asked.get("sign"), refusal },
  );
}
