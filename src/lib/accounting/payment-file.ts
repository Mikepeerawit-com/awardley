/**
 * What both ends of the road of a payment's papers have to agree on, as `invoices/po-file.ts` is
 * for a client's PO.
 */

/** A private bucket of its own, for these files alone. */
export const paymentBucket = "payment-files";

/** 10 MB, and the bucket's own `file_size_limit`. */
export const maxPaymentFileBytes = 10 * 1024 * 1024;

/** The bank's slip, and the client's certificate of the tax held back. */
export const paymentFileKinds = ["slip", "certificate"] as const;

export type PaymentFileKind = (typeof paymentFileKinds)[number];

const types = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png" } as const;

export type PaymentFileEnding = keyof typeof types;

export const typeOfEnding = (ending: PaymentFileEnding) => types[ending];

export type PaymentFileProblem = "not_pdf_or_picture" | "too_large" | "empty";

/** What its first bytes say it is, whatever it is called. Null for anything else. */
export function endingOf(start: Uint8Array): PaymentFileEnding | null {
  const begins = (...bytes: number[]) => bytes.every((byte, index) => start[index] === byte);

  if (begins(0x25, 0x50, 0x44, 0x46)) return "pdf";
  if (begins(0xff, 0xd8, 0xff)) return "jpg";

  return begins(0x89, 0x50, 0x4e, 0x47) ? "png" : null;
}

/** `{org}/{id}.{ending}`, which is all that the database takes. */
export const paymentFilePath =
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pdf|jpg|png)$/;
