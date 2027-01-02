import { parseMoney, vatChoices } from "@/lib/papers/figures";

import type { QuotationTerms } from "./paper";

/** As it was typed. */
export type TypedTerms = {
  discount: string;
  goodUntil: string;
  note: string;
  vat: string;
};

/** Whether two names on requests are one client: the database's rule for `clients`. */
export function isSameClient(one: string, other: string): boolean {
  return one.trim().toLowerCase() === other.trim().toLowerCase();
}

/** What is typed as it is kept, for the form and the server alike. Null when the discount is no amount. */
export function keptTerms({ discount, goodUntil, note, vat }: TypedTerms): QuotationTerms | null {
  const amount = parseMoney(discount);

  if (amount === null) return null;

  return {
    discount: amount,
    goodUntil,
    note: note.replaceAll("\r\n", "\n").trim(),
    vat: vatChoices.find((choice) => choice === vat) ?? "before",
  };
}
