import { plainForms } from "@/lib/item-list/lines";
import type { ItemOutcome } from "@/lib/tenders/outcome";

/**
 * The price sheet: what the client is told of a Bid, and the arithmetic on it.
 *
 * It leaves the organisation, so {@link PriceSheet} has no field for a supplier, a Quote,
 * a Landed Cost, a Margin, a rate, a note or a colleague. A line is built by naming each
 * field, never by spreading a row, so a column added elsewhere cannot travel along.
 */

/** Two decimals, exactly as it is written into the file: `"1234.50"`. */
export type Money = string;

export type PriceSheetLine = {
  number: number;
  name: string;
  specification: string | null;
  /** The product priced in place of the one asked for, when the Selected Quote is an Alternative. */
  offeredInstead: string | null;
  materialCode: string | null;
  clientRequestNumber: string | null;
  quantity: number;
  unit: string;
  /** Before VAT, with the up to four decimals it is stored with. Null has no price yet. */
  unitPrice: number | null;
  /** Null exactly when the unit price is. */
  amounts: LineAmounts | null;
};

export type LineAmounts = { net: Money; vat: Money; gross: Money };

export type PriceSheet = {
  clientName: string;
  reference: string;
  /** `yyyy-mm-dd`, the day it was downloaded in the organisation's timezone. */
  date: string;
  currency: string;
  vatRate: VatRate;
  lines: PriceSheetLine[];
  totals: LineAmounts;
};

/** Hundredths of a per cent, so that 7.25 % is a whole number. */
export type VatRate = number;

export const defaultVat = "7";

/** 0 to 100 with up to two decimals, or null. `7,5` has two readings, so it has none. */
export function parseVatRate(written: string): VatRate | null {
  const text = plainForms(written).trim();

  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;

  const rate = Math.round(Number(text) * 100);

  return rate <= 10_000 ? rate : null;
}

/** `700` as `"7"`, `725` as `"7.25"`. */
export function vatPercent(rate: VatRate): string {
  return String(rate / 100);
}

/** An Item as the sheet needs it, whichever read it came from. */
export type PriceSheetItem = {
  productName: string;
  outcome: ItemOutcome | null;
  sellingPricePerUnit: number | null;
  /** See {@link offeredInstead}. */
  offeredInstead: string | null;
};

type SheetFields = Pick<
  PriceSheetLine,
  "specification" | "materialCode" | "clientRequestNumber" | "quantity" | "unit"
>;

/** Everything the file says of one Item. */
export type PriceSheetSource = PriceSheetItem & SheetFields;

/** What the Selected Quote offers in place of what was asked for, or null for the product itself. */
export function offeredInstead(
  selected: { matchType: string; alternativeProductName: string | null } | null,
): string | null {
  return selected?.matchType === "alternative" ? selected.alternativeProductName : null;
}

/** We are not offering it, or the client no longer wants it. */
function isLeftOut({ outcome }: PriceSheetItem): boolean {
  return outcome === "no_bid" || outcome === "cancelled";
}

/** What the step says before the download. Counted by the rule the file is made with. */
export type PriceSheetSummary = {
  priced: number;
  total: number;
  /** Not bid or cancelled, and so not among the `total`. */
  leftOut: number;
  alternatives: { productName: string; offeredInstead: string }[];
};

export function priceSheetSummary(items: PriceSheetItem[]): PriceSheetSummary {
  const onSheet = items.filter((item) => !isLeftOut(item));

  return {
    priced: onSheet.filter((item) => item.sellingPricePerUnit !== null).length,
    total: onSheet.length,
    leftOut: items.length - onSheet.length,
    alternatives: onSheet.flatMap(({ productName, offeredInstead }) =>
      offeredInstead === null ? [] : [{ productName, offeredInstead }],
    ),
  };
}

export function priceSheet(
  head: Pick<PriceSheet, "clientName" | "reference" | "date" | "currency" | "vatRate">,
  items: PriceSheetSource[],
): PriceSheet {
  const total = { net: BigInt(0), vat: BigInt(0) };

  const lines = items
    .filter((item) => !isLeftOut(item))
    .map((item, index): PriceSheetLine => {
      const line = lineCents(item, head.vatRate);

      // The rounded figures are what is added up, so the totals are the lines shown.
      if (line !== null) {
        total.net += line.net;
        total.vat += line.vat;
      }

      return {
        number: index + 1,
        name: item.productName,
        specification: item.specification,
        offeredInstead: item.offeredInstead,
        materialCode: item.materialCode,
        clientRequestNumber: item.clientRequestNumber,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.sellingPricePerUnit,
        amounts: line === null ? null : asAmounts(line),
      };
    });

  return {
    clientName: head.clientName,
    reference: head.reference,
    date: head.date,
    currency: head.currency,
    vatRate: head.vatRate,
    lines,
    totals: asAmounts(total),
  };
}

// ── Money, in whole cents ───────────────────────────────────────────────────────────

type Cents = { net: bigint; vat: bigint };

/**
 * In integers, because 1.005 × 100 is 100.49999999999999 in floating point and a client
 * checks these lines with a calculator.
 */
function lineCents(item: PriceSheetSource, rate: VatRate): Cents | null {
  if (item.sellingPricePerUnit === null) return null;

  // `numeric(14,4)` × `numeric(14,3)`: seven decimals, of which money keeps two.
  const net = divided(
    scaled(item.sellingPricePerUnit, 4) * scaled(item.quantity, 3),
    100_000,
  );

  return { net, vat: divided(net * BigInt(rate), 10_000) };
}

/** The stored decimal as a whole number of its last place. */
function scaled(value: number, decimals: number): bigint {
  return BigInt(value.toFixed(decimals).replace(".", ""));
}

/** Half up. Nothing here is ever negative. */
function divided(amount: bigint, by: number): bigint {
  return (amount + BigInt(by / 2)) / BigInt(by);
}

function asAmounts({ net, vat }: Cents): LineAmounts {
  return { net: asMoney(net), vat: asMoney(vat), gross: asMoney(net + vat) };
}

function asMoney(cents: bigint): Money {
  const digits = cents.toString().padStart(3, "0");

  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
