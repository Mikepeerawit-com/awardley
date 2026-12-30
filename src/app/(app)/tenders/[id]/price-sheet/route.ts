import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { loadPriceSheet } from "@/lib/price-sheet/load";
import { parseVatRate } from "@/lib/price-sheet/price-sheet";
import { cannotDownloadPriceSheet, priceSheetWords } from "@/lib/price-sheet/words";
import { writePriceSheet } from "@/lib/price-sheet/write-xlsx";
import { runInstantFrom } from "@/lib/run-instant";

/**
 * The price sheet as a download: `/tenders/<id>/price-sheet?shown=<mark>&vat=7`.
 *
 * An address and not a file made in the page, because a phone's browser and the WeCom
 * webview know what to do with an attachment and not always with a blob. Who may have it
 * is {@link loadPriceSheet}'s answer. Every refusal is the same sentence, which says
 * nothing about the Tender, but one: its Owner is told when it is no longer what they saw.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tenders/[id]/price-sheet">,
): Promise<Response> {
  const asked = new URL(request.url).searchParams;
  const vatRate = parseVatRate(asked.get("vat") ?? "");

  if (vatRate === null) return refused(400);

  const { id } = await params;
  const result = await loadPriceSheet(
    { tenderId: id, vatRate, shown: asked.get("shown"), at: runInstantFrom(request) },
    await cookies(),
  );

  if (!result.ok) {
    return refused(refusals[result.reason], result.reason === "changed" ? "changed" : undefined);
  }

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

const refusals = { not_found: 404, changed: 409, nothing_on_it: 409, failed: 500 };

async function refused(status: number, why?: "changed"): Promise<Response> {
  return new Response(cannotDownloadPriceSheet(await getLocale(), why), {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
