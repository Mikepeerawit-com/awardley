import { plainForms } from "@/lib/item-list/lines";
import { asMoney, divided, lineCents, type Money, type VatRate } from "@/lib/price-sheet/price-sheet";

/**
 * The figures on a paper the company sends, in whole cents from the price sheet's own
 * functions. The screen, the page and the file are all handed what comes out of here.
 */

/** Whether the prices are without VAT, with it in them, or on a paper that has none. */
export const vatChoices = ["before", "included", "none"] as const;

export type VatChoice = (typeof vatChoices)[number];

export type PaperFigures = {
  /** One for each line, in order. */
  amounts: Money[];
  subtotal: Money;
  discount: Money;
  afterDiscount: Money;
  /** Null on a paper without VAT. */
  vat: Money | null;
  total: Money;
};

/** Null when the discount is larger than the subtotal: there is no such paper. */
export function paperFigures(
  lines: { quantity: number; unitPrice: number }[],
  { discount, vat, vatRate }: { discount: Money; vat: VatChoice; vatRate: VatRate },
): PaperFigures | null {
  // Each line is rounded before it is added up, so the subtotal is the lines shown.
  const amounts = lines.map(
    ({ quantity, unitPrice }) => lineCents({ quantity, sellingPricePerUnit: unitPrice }, 0)!.net,
  );
  const subtotal = amounts.reduce((sum, amount) => sum + amount, BigInt(0));
  const off = BigInt(discount.replace(".", ""));

  if (off > subtotal) return null;

  const after = subtotal - off;
  // Worked out of a total that has it in it, or added to one that has not.
  const tax =
    vat === "none"
      ? BigInt(0)
      : divided(after * BigInt(vatRate), vat === "included" ? 10_000 + vatRate : 10_000);

  return {
    amounts: amounts.map(asMoney),
    subtotal: asMoney(subtotal),
    discount: asMoney(off),
    afterDiscount: asMoney(after),
    vat: vat === "none" ? null : asMoney(tax),
    total: asMoney(vat === "before" ? after + tax : after),
  };
}

/**
 * `"1,920.5"` as `"1920.50"`, a blank as nothing off, and null for what is not an amount.
 * A price each may have the four decimals it is stored with.
 */
export function parseMoney(typed: string, decimals: 2 | 4 = 2): Money | null {
  const text = plainForms(typed).trim();

  if (text === "") return "0.00";
  if (!/^(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d{1,4})?$/.test(text)) return null;

  const [whole, part = ""] = text.replaceAll(",", "").split(".");

  if (part.length > decimals) return null;

  return `${whole.replace(/^0+(?=\d)/, "")}.${part.padEnd(2, "0")}`;
}

/** `"36380.00"` as `"36,380.00"`. On the text, so no digit can change. */
export function groupedMoney(money: Money): string {
  return money.replace(/\B(?=(\d{3})+\.)/g, ",");
}
