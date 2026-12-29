import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { loadPriceSheet } from "@/lib/price-sheet/load";
import { parseVatRate } from "@/lib/price-sheet/price-sheet";
import { cannotDownloadPriceSheet, priceSheetWords } from "@/lib/price-sheet/words";
import { writePriceSheet } from "@/lib/price-sheet/write-xlsx";
import { runInstantFrom } from "@/lib/run-instant";

/**
 * The price sheet as a download: `/tenders/<id>/price-sheet?vat=7`.
 *
 * An address and not a file made in the page, because a phone's browser and the WeCom
 * webview know what to do with an attachment and not always with a blob. Who may have it
 * is {@link loadPriceSheet}'s answer. Every refusal is the same sentence, which says
 * nothing about the Tender.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tenders/[id]/price-sheet">,
): Promise<Response> {
  const vatRate = parseVatRate(new URL(request.url).searchParams.get("vat") ?? "");

  if (vatRate === null) return refused(400);

  const { id } = await params;
  const result = await loadPriceSheet(
    { tenderId: id, vatRate, at: runInstantFrom(request) },
    await cookies(),
  );

  if (!result.ok) return refused(refusals[result.reason]);

  const file = writePriceSheet(result.sheet, priceSheetWords(await getLocale(), vatRate));
  const name = result.sheet.reference.replace(/[^A-Za-z0-9-]+/g, "-");

  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}-price-sheet.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const refusals = { not_found: 404, nothing_on_it: 409, failed: 500 };

async function refused(status: number): Promise<Response> {
  return new Response(cannotDownloadPriceSheet(await getLocale()), {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
