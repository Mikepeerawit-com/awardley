import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { paperFile } from "@/lib/papers/file";
import { pictureBytes } from "@/lib/papers/pictures";
import { loadQuotation } from "@/lib/quotation/load";
import { quotationPaper } from "@/lib/quotation/paper";
import { cannotDownloadQuotation } from "@/lib/quotation/words";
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
  const view = await loadQuotation(
    { tenderId: id, quotationId, at: runInstantFrom(request) },
    store,
  );

  if (view === null || view.quotation === null) return refused(404);

  const sign = asked.get("sign");
  // A sent one no longer follows the prices. It may have been sent since the page was read, with
  // other terms than are on it. And one typed for another client was not saved as it now reads.
  const hasMoved =
    asked.get("version") !== String(view.quotation.version) ||
    view.isTypedForAnother ||
    (view.quotation.sentOn === null && asked.get("shown") !== view.mark);

  if (hasMoved || (sign !== null && sign !== view.signMark)) return refused(409, "changed");

  const paper = quotationPaper(view.says, view.terms, {
    number: view.quotation.number,
    date: view.date,
    currency: view.tender.currency,
    vatRate: view.vatRate,
  });

  if (paper === null || paper.lines.length === 0) return refused(409);

  const isMissing = view.isLogoMissing || (sign !== null && view.isSignatureOrStampMissing);
  const pictures = isMissing
    ? null
    : await pictureBytes(view.pictures, sign !== null);

  if (pictures === null) return refused(500);

  const file = await paperFile(paper, pictures).catch((cause: unknown) => {
    // Such as a logo that is no picture inside. What it was, and nothing of what the paper says.
    console.error("Quotation: the PDF could not be made.", {
      cause: cause instanceof Error ? cause.message : cause,
    });

    return null;
  });

  if (file === null) return refused(500);

  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${view.quotation.number}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function refused(status: number, why?: "changed"): Promise<Response> {
  return new Response(cannotDownloadQuotation(await getLocale(), why), {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
