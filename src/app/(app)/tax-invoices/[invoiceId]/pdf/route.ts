import { cookies } from "next/headers";

import { loadIssued } from "@/lib/invoices/load";
import { invoicePaper } from "@/lib/invoices/paper";
import { thai } from "@/lib/invoices/thai";
import { paperDownload, refusedDownload } from "@/lib/papers/download";

/**
 * An issued invoice as a download, the original and the copy in one file.
 *
 * `sign` is the quotation's: it names the signature and stamp that were on the page when the box
 * was ticked, and puts them on this one file. The accountant has no such box, and asking for it
 * here is refused.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tax-invoices/[invoiceId]/pdf">,
): Promise<Response> {
  const { invoiceId } = await params;
  const sign = new URL(request.url).searchParams.get("sign");
  const invoice = await loadIssued(invoiceId, await cookies());
  const refusal = (why?: "changed") =>
    thai("taxInvoices")(why ? "issued.changed" : "issued.cannotDownload");

  if (invoice === null) return refusedDownload(404, refusal());
  if (sign !== null && !invoice.maySign) return refusedDownload(403, refusal());

  return paperDownload(
    invoicePaper(invoice.says, invoice.lines, invoice.terms, invoice.number),
    { on: invoice, sign, refusal },
  );
}
