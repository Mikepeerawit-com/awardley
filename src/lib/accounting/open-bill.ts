import "server-only";

import { cellsIn } from "@/lib/invoices/read-po";
import { readPdf } from "@/lib/papers/pdf-words";

import { billKindOf, billPdfLimits, type Unread } from "./bill-file";
import type { BillSays } from "./read-bill";

/**
 * Opens a supplier's bill on our own server and answers what stands in it, or why nothing does. One
 * with a password is opened by the page, which sends the same. A workbook is typed by hand beside its
 * cells: it may have several bills in it, and nothing says which row is which.
 */
export async function openBill(
  bytes: Uint8Array,
  more: { wait?: number } = {},
): Promise<{ says: BillSays } | { unread: Unread }> {
  const kind = billKindOf(bytes);

  if (kind === "jpg" || kind === "png") return { unread: "photo" };
  if (kind === "xls" || kind === "xlsx") return { unread: "sheet" };
  if (kind !== "pdf") return { unread: "damaged" };

  const { words, xml, reason } = await readPdf(bytes, { ...billPdfLimits, ...more });

  // Its XML says it all, whatever its pages are.
  return reason !== null && xml.length === 0
    ? { unread: reason }
    : { says: { rows: cellsIn(words), xml } };
}
