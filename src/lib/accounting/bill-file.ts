import { unzipSync } from "fflate";

import { isOldWorkbook } from "@/lib/item-list/old-workbook";

import { endingOf, maxPaymentFileBytes, typeOfEnding } from "./payment-file";

/**
 * What both ends of the road of a supplier's bill have to agree on, as `payment-file.ts` is for a
 * payment's papers.
 */

/** A private bucket of its own, for these files alone. */
export const billBucket = "bill-files";

/** 10 MB, and the bucket's own `file_size_limit`. */
export const maxBillFileBytes = maxPaymentFileBytes;

const types = {
  pdf: typeOfEnding("pdf"),
  jpg: typeOfEnding("jpg"),
  png: typeOfEnding("png"),
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

export type BillFileKind = keyof typeof types;

export const typeOfBill = (kind: BillFileKind) => types[kind];

/** What the file picker offers. What a file is goes by what is in it. */
export const billFileTypes = [...Object.values(types), ".xls", ".xlsx"].join(",");

/** What is in it says what it is, whatever it is called. Null for anything else. */
export function billKindOf(bytes: Uint8Array): BillFileKind | null {
  return endingOf(bytes) ?? (isOldWorkbook(bytes) ? "xls" : isWorkbook(bytes) ? "xlsx" : null);
}

/** A zip with a workbook in it. Only the names are looked at, and nothing is unpacked. */
function isWorkbook(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;

  let found = false;

  try {
    unzipSync(bytes, {
      filter: ({ name }) => {
        found ||= name.toLowerCase() === "xl/workbook.xml";

        return false;
      },
    });
  } catch {
    return false;
  }

  return found;
}

/** Of the file itself, so that the same one is known again. */
export async function hashOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Why nothing was read from a file, kept in step by hand with the check in 20270102020000. */
export const unreadReasons = [
  "photo",
  "sheet",
  "locked",
  "damaged",
  "too_long",
  "too_slow",
  "no_words",
  "other_currency",
  "other_paper",
  "nothing_certain",
] as const;

export type Unread = (typeof unreadReasons)[number];

/** How much of a PDF is read, here and where one with a password is opened. */
export const billPdfLimits = { maxPages: 20, maxWords: 20_000, maxXmlBytes: 2 * 1024 * 1024 };
