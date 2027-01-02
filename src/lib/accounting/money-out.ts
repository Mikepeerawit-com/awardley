import { isCalendarDate } from "@/lib/calendar-date";
import { parseMoney } from "@/lib/papers/figures";
import { asMoney, divided, type Money } from "@/lib/price-sheet/price-sheet";

import { less, ratesOn, sumOf, type RateFrom } from "./money-in";
import { nameKey } from "./read-bill";

/**
 * The sums on the pages of money out, in whole satang (ADR-0052). What is left of a bill is the
 * database's to say, and nothing here works it out again.
 */

/** A bill with something left to pay. */
export type OpenBill = {
  id: string;
  /** Counts its changes, so that only what was seen is paid. */
  version: number;
  number: string;
  supplierId: string;
  supplier: string;
  /** `yyyy-mm-dd`, like every day here. */
  billedOn: string;
  /** Null where the bill does not say. */
  dueOn: string | null;
  hasTaxInvoice: boolean;
  left: Money;
  /** How much of what is left is held back as tax, and never paid to the supplier. */
  withheld: Money;
};

const nothing = "0.00";
const satang = (money: Money) => BigInt(money.replace(".", ""));

/** What the supplier still gets of it. */
export const toPay = ({ left, withheld }: Pick<OpenBill, "left" | "withheld">): Money =>
  less(left, withheld);

// ── A payment ───────────────────────────────────────────────────────────────────────

/**
 * What a payment of this much money settles of a bill. The tax is held back in the same part as the
 * money, and the last of the money takes the last of the tax.
 */
export function settled(
  bill: OpenBill,
  money: Money,
): { id: string; version: number; amount: Money; withheld: Money } {
  // Twice both, because `divided` halves what it divides by.
  const [two, all] = [BigInt(2), toPay(bill)];
  const withheld = asMoney(
    divided(two * satang(money) * satang(bill.withheld), Number(two * satang(all))),
  );

  return { id: bill.id, version: bill.version, amount: sumOf([money, withheld]), withheld };
}

/** Shares money out over the bills, the first due first, until there is none left. */
export function sharedOver(bills: OpenBill[], money: Money): Record<string, Money> {
  let rest = money;

  return Object.fromEntries(
    bills.map((bill) => {
      const all = toPay(bill);
      const part = less(all, rest) === nothing ? all : rest;

      rest = less(rest, part);

      return [bill.id, part];
    }),
  );
}

// ── A bill, as it is typed ──────────────────────────────────────────────────────────

export const billKinds = ["goods", "service", "transport", "rent", "other"] as const;

export type BillKind = (typeof billKinds)[number];

export const taxInvoices = ["full", "short", "none"] as const;

export type TaxInvoice = (typeof taxInvoices)[number];

/** Of these the VAT is not used. */
export const specials = ["entertainment", "car"] as const;

export type Special = (typeof specials)[number];

/** How many months after the bill's own its VAT may still be used. */
export const laterMonths = 6;

/** The boxes as they are on the page. A null is for as long as nobody has changed what follows by itself. */
export type TypedBill = {
  supplierId: string;
  branch: string;
  number: string;
  billedOn: string;
  /** Of its tax invoice, where that came later on a paper of its own. */
  invoicedOn?: string;
  dueOn: string;
  beforeVat: string;
  /** Null while it is the amount before VAT. */
  vatBase: string | null;
  vat: string;
  total: string;
  buyerName: string;
  buyerTaxNumber: string;
  kind: BillKind;
  /** `none` or a rate, and null while it is the one that goes with what the bill is for. */
  rate: string | null;
  /** Null while it is worked out. */
  held: string | null;
  taxInvoice: TaxInvoice;
  special: Special | "";
  /** Null while it goes by the rule. */
  claims: boolean | null;
  claimLater: number;
  orderId: string;
  note: string;
};

export const blankBill: TypedBill = {
  supplierId: "", branch: "", number: "", billedOn: "", dueOn: "", beforeVat: "", vatBase: null, vat: "",
  total: "", buyerName: "", buyerTaxNumber: "", kind: "goods", rate: null, held: null, taxInvoice: "none",
  special: "", claims: null, claimLater: 0, orderId: "", note: "",
};

/** The rates of what may be held back of a bill, each with what it goes with. */
export type BillRate = RateFrom & { kind: string };

export type BillCompany = { names: string[]; taxNumber: string };

export type BillOrder = { id: string; number: string; orderedOn: string; total: Money };

/** What each of the three checks found. `open` is one that has nothing to go by yet. */
export type SumsCheck =
  | { is: "open" }
  | { is: "right"; rate: number | null }
  | { is: "total"; worked: Money; by: Money }
  | { is: "vat"; rate: number; base: Money; worked: Money }
  | { is: "base" };
export type BuyerCheck = { is: "open" | "right" | "unknown_company" } | { is: "wrong"; name: boolean; taxNumber: boolean };
export type OrderCheck =
  | { is: "open" }
  | { is: "right"; number: string }
  | { is: "wrong"; number: string; total: Money; by: Money };

/** An amount that was typed. Null for an empty box, and undefined for what is no amount. */
export function amountOf(typed: string): Money | null | undefined {
  return typed.trim() === "" ? null : (parseMoney(typed) ?? undefined);
}

/** Whether a tax invoice can still come for it. Without VAT there is nothing that one would be for. */
export const awaitsTaxInvoice = ({ taxInvoice, vat }: Pick<TypedBill, "taxInvoice" | "vat">): boolean =>
  taxInvoice === "none" && ![null, undefined, nothing].includes(amountOf(vat));

/** Everything that follows from what is typed, for the page to show and to save. */
export function workedOut(
  typed: TypedBill,
  { company, rates, orders }: { company: BillCompany; rates: BillRate[]; orders: BillOrder[] },
) {
  const before = amountOf(typed.beforeVat);
  const vat = amountOf(typed.vat);
  const total = amountOf(typed.total);
  const base = typed.vatBase === null ? before : amountOf(typed.vatBase);
  const hasVat = !!vat && vat !== nothing;
  const day = isCalendarDate(typed.billedOn) ? typed.billedOn : "9999-12-31";
  const rateOf = (kind: string) =>
    ratesOn(rates.filter((rate) => rate.kind === kind), day)[0];
  const heldRates = [...new Set(["withheld_transport", "withheld_service", "withheld_rent"].map(rateOf))]
    .filter((rate) => rate !== undefined)
    .sort((a, b) => a - b);
  const rate = typed.rate ?? String(rateOf(`withheld_${typed.kind}`) ?? "none");
  const worked = rate === "none" ? nothing : before ? partOf(before, Number(rate)) : null;
  const held = rate === "none" ? nothing : typed.held === null ? worked : amountOf(typed.held);
  const sums = sumsCheck({ before, base, vat, total, rate: rateOf("vat") });
  const buyer = buyerCheck(typed, company);
  const order = orders.find(({ id }) => id === typed.orderId);
  const mayClaim = typed.taxInvoice === "full" && hasVat;

  return {
    before, vat, total, hasVat,
    base: hasVat ? base : null,
    rate, heldRates,
    /** What is worked out at the rate. Null while there is no amount before VAT to work it out on. */
    workedHeld: worked,
    held,
    /** Null too while there is a rate and nobody knows how much it holds back. */
    toPay: total && held ? less(total, held) : null,
    sums, buyer,
    order: orderCheck(order, total),
    mayClaim,
    claims: mayClaim && (typed.claims ?? (buyer.is === "right" && typed.special === "")),
    claimedIn: isCalendarDate(typed.billedOn) ? monthAfter(claimsFrom(typed), typed.claimLater) : null,
  };
}

export type WorkedOut = ReturnType<typeof workedOut>;

/** The day in whose month its VAT can first be used. */
export const claimsFrom = ({
  taxInvoice,
  invoicedOn = "",
  billedOn,
}: Pick<TypedBill, "taxInvoice" | "invoicedOn" | "billedOn">): string =>
  taxInvoice === "full" && invoicedOn !== "" ? invoicedOn : billedOn;

/** The first day of the month that is so many after a day's own. */
export function monthAfter(day: string, later: number): string {
  const [year, month] = day.split("-").map(Number);

  return new Date(Date.UTC(year, month - 1 + later, 1)).toISOString().slice(0, 10);
}

/** How many months after the day's own another month is. */
export function monthsLater(day: string, month: string): number {
  const [from, to] = [day, month].map((each) => each.split("-").map(Number));

  return (to[0] - from[0]) * 12 + to[1] - from[1];
}

const partOf = (amount: Money, rate: number) =>
  asMoney(divided(satang(amount) * BigInt(rate), 10_000));

const apart = (a: Money, b: Money) => (less(a, b) === nothing ? less(b, a) : less(a, b));

function sumsCheck({
  before, base, vat, total, rate,
}: Record<"before" | "base" | "vat" | "total", Money | null | undefined> & { rate: number | undefined }): SumsCheck {
  if (!before || !total || vat === undefined) return { is: "open" };

  const worked = sumOf([before, vat ?? nothing]);

  if (worked !== total) return { is: "total", worked, by: apart(worked, total) };
  if (!vat || vat === nothing) return { is: "right", rate: null };
  if (!base || rate === undefined) return { is: "open" };

  const workedVat = partOf(base, rate);

  if (workedVat !== vat) return { is: "vat", rate, base, worked: workedVat };

  return less(base, before) === nothing ? { is: "right", rate } : { is: "base" };
}

/** Whether the buyer that a bill says is the company itself. */
export function buyerCheck(
  { buyerName, buyerTaxNumber }: Pick<TypedBill, "buyerName" | "buyerTaxNumber">,
  company: BillCompany,
): BuyerCheck {
  const names = company.names.filter((name) => name !== "");
  const own = company.taxNumber.replace(/\D/g, "");

  if (names.length === 0 || own === "") return { is: "unknown_company" };

  const isSaid = [buyerName, buyerTaxNumber].map((each) => each.trim() !== "");
  const name = isSaid[0] && !names.some((each) => nameKey(each) === nameKey(buyerName));
  const taxNumber = isSaid[1] && buyerTaxNumber.replace(/\D/g, "") !== own;

  if (name || taxNumber) return { is: "wrong", name, taxNumber };

  return { is: isSaid.includes(false) ? "open" : "right" };
}

function orderCheck(order: BillOrder | undefined, total: Money | null | undefined): OrderCheck {
  if (!order || !total) return { is: "open" };

  return order.total === total
    ? { is: "right", number: order.number }
    : { is: "wrong", number: order.number, total: order.total, by: apart(order.total, total) };
}
