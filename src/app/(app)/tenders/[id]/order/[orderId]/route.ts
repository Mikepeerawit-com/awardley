import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { loadOrder } from "@/lib/orders/load";
import { isFilledIn, orderPaper } from "@/lib/orders/paper";
import { paperDownload, refusedDownload } from "@/lib/papers/download";
import { cannotDownloadPaper } from "@/lib/papers/words";
import { runInstantFrom } from "@/lib/run-instant";

/**
 * A Purchase Order as a download: `/tenders/<id>/order/<order>?shown=<mark>&version=<n>&sign=<mark>`,
 * as the quotation's address is. A draft is refused once it is no longer what its Owner saw.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tenders/[id]/order/[orderId]">,
): Promise<Response> {
  const { id, orderId } = await params;
  const asked = new URL(request.url).searchParams;
  const store = await cookies();
  const [view, locale] = await Promise.all([
    loadOrder({ tenderId: id, asked: { order: orderId }, at: runInstantFrom(request) }, store),
    getLocale(),
  ]);

  const refusal = (why?: "changed") => cannotDownloadPaper(locale, "purchaseOrder", why);

  if (view === null || view.order === null) return refusedDownload(404, refusal());

  // One that was sent since the page was read may have other terms than the page had.
  const hasMoved =
    asked.get("version") !== String(view.order.version) ||
    (view.order.sentOn === null && (asked.get("shown") !== view.mark || !view.stands));

  if (hasMoved) return refusedDownload(409, refusal("changed"));

  return paperDownload(
    isFilledIn(view.lines)
      ? orderPaper(view.says, view.lines, view.terms, {
          number: view.order.number,
          date: view.date,
          currency: view.currency,
          vatRate: view.vatRate,
        })
      : null,
    { on: view, sign: asked.get("sign"), refusal },
  );
}
