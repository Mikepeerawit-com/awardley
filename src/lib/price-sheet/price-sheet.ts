import { plainForms } from "@/lib/item-list/lines";
import { isOffered, type ItemOutcome } from "@/lib/tenders/outcome";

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

/** Everything the file says of one Item, whichever read it came from. */
export type PriceSheetSource = Pick<
  PriceSheetLine,
  "specification" | "materialCode" | "clientRequestNumber"
> & {
  productName: string;
  quantity: number;
  unit: string;
  outcome: ItemOutcome | null;
  sellingPricePerUnit: number | null;
  /** See {@link offeredInstead}. */
  offeredInstead: string | null;
};

/** What the Selected Quote offers in place of what was asked for, or null for the product itself. */
export function offeredInstead(
  selected: { matchType: string; alternativeProductName: string | null } | null,
): string | null {
  return selected?.matchType === "alternative" ? selected.alternativeProductName : null;
}

/** What the step says before the download. Counted by the rule the file is made with. */
export type PriceSheetSummary = {
  priced: number;
  total: number;
  /** Not bid or cancelled, and so not among the `total`. */
  leftOut: number;
  alternatives: { productName: string; offeredInstead: string }[];
  /** See {@link markOf}. */
  mark: string;
};

export function priceSheetSummary(
  clientName: string,
  items: PriceSheetSource[],
): PriceSheetSummary {
  const onSheet = items.filter(isOffered);

  return {
    priced: onSheet.filter((item) => item.sellingPricePerUnit !== null).length,
    total: onSheet.length,
    leftOut: items.length - onSheet.length,
    alternatives: onSheet.flatMap(({ productName, offeredInstead }) =>
      offeredInstead === null ? [] : [{ productName, offeredInstead }],
    ),
    mark: markOf(clientName, onSheet),
  };
}

/**
 * **A short mark of what the client would be sent**: the client's name, and all that a line
 * says, in order. Two reads with one mark say the same; the page sends it with the download, so
 * the file is made only of what the page was made of.
 *
 * The reference and the currency are not in it, because a Tender keeps both for life, nor is
 * the day, which is the day of the download.
 *
 * It travels in an address, so it is a digest and shows none of what it is of. FNV-1a in 64
 * bits: it tells an old page from a new one, and nothing is kept safe by it.
 */
function markOf(clientName: string, lines: PriceSheetSource[]): string {
  const said = JSON.stringify([
    clientName,
    ...lines.map((line) => [
      line.productName,
      line.specification,
      line.materialCode,
      line.clientRequestNumber,
      line.quantity,
      line.unit,
      line.sellingPricePerUnit,
      line.offeredInstead,
    ]),
  ]);
  let mark = BigInt("0xcbf29ce484222325");

  for (const byte of new TextEncoder().encode(said)) {
    mark = BigInt.asUintN(64, (mark ^ BigInt(byte)) * BigInt("0x100000001b3"));
  }

  return mark.toString(16).padStart(16, "0");
}

export function priceSheet(
  head: Pick<PriceSheet, "clientName" | "reference" | "date" | "currency" | "vatRate">,
  items: PriceSheetSource[],
): PriceSheet {
  const total = { net: BigInt(0), vat: BigInt(0) };

  const lines = items
    .filter(isOffered)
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
//
// The papers the company sends are added up with these too (`lib/papers/figures`).

type Cents = { net: bigint; vat: bigint };

/**
 * What a line comes to before VAT, in whole cents. **The one rule for the file and for every
 * total on the screens**, which add up these and never what stands behind them.
 *
 * In integers, because 1.005 × 100 is 100.49999999999999 in floating point and a client
 * checks these lines with a calculator.
 */
export function netCents(perUnit: number, quantity: number): bigint {
  // `numeric(14,4)` × `numeric(14,3)`: seven decimals, of which money keeps two.
  return divided(scaled(perUnit, 4) * scaled(quantity, 3), 100_000);
}

export function lineCents(
  item: Pick<PriceSheetSource, "sellingPricePerUnit" | "quantity">,
  rate: VatRate,
): Cents | null {
  if (item.sellingPricePerUnit === null) return null;

  const net = netCents(item.sellingPricePerUnit, item.quantity);

  return { net, vat: divided(net * BigInt(rate), 10_000) };
}

/** The stored decimal as a whole number of its last place. */
function scaled(value: number, decimals: number): bigint {
  return BigInt(value.toFixed(decimals).replace(".", ""));
}

/** Half up. Nothing here is ever negative. */
export function divided(amount: bigint, by: number): bigint {
  return (amount + BigInt(by / 2)) / BigInt(by);
}

function asAmounts({ net, vat }: Cents): LineAmounts {
  return { net: asMoney(net), vat: asMoney(vat), gross: asMoney(net + vat) };
}

/** Below zero only for a loss, which no file has. */
export function asMoney(cents: bigint): Money {
  const isLoss = cents < BigInt(0);
  const digits = (isLoss ? -cents : cents).toString().padStart(3, "0");

  return `${isLoss ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
