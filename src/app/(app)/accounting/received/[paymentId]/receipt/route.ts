import { cookies } from "next/headers";

import { loadPayment } from "@/lib/accounting/load";
import { receiptPaper } from "@/lib/accounting/receipt-paper";
import { thai } from "@/lib/invoices/thai";
import { paperDownload, refusedDownload } from "@/lib/papers/download";

/** A receipt as a download, the original and the copy in one file. `sign` is as on an invoice. */
export async function GET(
  request: Request,
  { params }: RouteContext<"/accounting/received/[paymentId]/receipt">,
): Promise<Response> {
  const { paymentId } = await params;
  const sign = new URL(request.url).searchParams.get("sign");
  const view = await loadPayment(paymentId, await cookies());
  const refusal = (why?: "changed") =>
    thai("accounting")(why ? "receipt.changed" : "receipt.cannotDownload");

  if (!view?.receipt) return refusedDownload(404, refusal());
  if (sign !== null && !view.receipt.maySign) return refusedDownload(403, refusal());

  const { says, number } = view.receipt;
  const isCancelled = view.payment.undone !== null;

  return paperDownload(receiptPaper(says, number, { isCancelled }), {
    on: view.receipt,
    sign,
    refusal,
  });
}
