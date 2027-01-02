import { plusDays } from "@/lib/calendar-date";
import { asMoney, divided, type Money } from "@/lib/price-sheet/price-sheet";

/**
 * The sums on the pages of money in, in whole satang (ADR-0051). What an invoice comes to and what
 * is left of it is the database's to say, and nothing here works it out again.
 */

/** An invoice with something left to pay. */
export type OpenInvoice = {
  id: string;
  /** From an old list: a record of a paper that was made elsewhere. */
  isImported: boolean;
  number: string;
  clientId: string;
  client: string;
  /** `yyyy-mm-dd`, like every day here. */
  invoicedOn: string;
  dueOn: string;
  vatRate: number;
  beforeVat: Money;
  total: Money;
  left: Money;
};

const satang = (money: Money) => BigInt(money.replace(".", ""));

export function sumOf(amounts: Money[]): Money {
  return asMoney(amounts.reduce((sum, amount) => sum + satang(amount), BigInt(0)));
}

// ── Who has not paid ────────────────────────────────────────────────────────────────

/** The day itself is not late yet. */
export const soonDays = 7;

export const dueGroups = ["late", "soon", "later"] as const;

export type DueGroup = (typeof dueGroups)[number];

const groupOf = (dueOn: string, today: string): DueGroup =>
  dueOn < today ? "late" : dueOn <= plusDays(today, soonDays) ? "soon" : "later";

/** The three groups, each with its total. One with nothing in it is left out. */
export function inDueGroups(open: OpenInvoice[], today: string) {
  return dueGroups
    .map((of) => {
      const invoices = open.filter(({ dueOn }) => groupOf(dueOn, today) === of);

      return { of, invoices, total: sumOf(invoices.map(({ left }) => left)) };
    })
    .filter(({ invoices }) => invoices.length > 0);
}

// ── What the client held back ───────────────────────────────────────────────────────

/** The rates from a day on, in hundredths of a per cent, as `tax_rates` has them. */
export type RateFrom = { startsOn: string; rate: number };

/** The rates that hold on a day: those with the last beginning before it. */
export function ratesOn(rates: RateFrom[], day: string): number[] {
  const begun = rates.filter(({ startsOn }) => startsOn <= day);
  const last = begun.reduce((latest, { startsOn }) => (startsOn > latest ? startsOn : latest), "");

  return begun.filter(({ startsOn }) => startsOn === last).map(({ rate }) => rate);
}

/** How much of an invoice is being paid. */
export type PaidPart = { invoice: OpenInvoice; amount: Money };

/** The tax held back at a rate, worked out on the value before VAT of what is paid. */
export function heldBack(parts: PaidPart[], rate: number): Money {
  const before = parts.reduce((sum, { invoice, amount }) => {
    const whole = satang(invoice.beforeVat);

    return (
      sum +
      (amount === invoice.total
        ? whole
        : // Twice both, because `divided` halves what it divides by.
          divided(BigInt(2) * satang(amount) * whole, Number(BigInt(2) * satang(invoice.total))))
    );
  }, BigInt(0));

  return asMoney(divided(before * BigInt(rate), 10_000));
}

/** `a` less `b`, and nothing where that would be below nothing. */
export function less(a: Money, b: Money): Money {
  const left = satang(a) - satang(b);

  return asMoney(left > 0 ? left : BigInt(0));
}

/** What the money and the tax held back lack of the invoices, or have too much. Null when equal. */
export function differenceOf(
  toPay: Money,
  money: Money,
  held: Money,
): { is: "short" | "over"; by: Money } | null {
  const by = satang(toPay) - satang(money) - satang(held);

  if (by === BigInt(0)) return null;

  return by > 0 ? { is: "short", by: asMoney(by) } : { is: "over", by: asMoney(-by) };
}

/** Shares out what came over the invoices, the first due first, until there is none left. */
function sharedOut(invoices: OpenInvoice[], came: Money): Record<string, Money> {
  let rest = satang(came);

  return Object.fromEntries(
    invoices.map(({ id, left }) => {
      const part = satang(left) < rest ? satang(left) : rest;

      rest -= part;

      return [id, asMoney(part)];
    }),
  );
}

/**
 * How a payment that is less than the invoices is shared out over them: the money, and the tax held
 * back of it. At a rate the tax is a part of what is paid, so the two are worked out together.
 */
export function paidInPart(
  invoices: OpenInvoice[],
  money: Money,
  held: { rate: number } | { amount: Money },
): Record<string, Money> {
  const inParts = (came: Money) => {
    const shared = sharedOut(invoices, came);

    return invoices.map((invoice) => ({ invoice, amount: shared[invoice.id] }));
  };
  let came = money;

  // Each time round it can only grow, and by less than before.
  for (;;) {
    const tax = "amount" in held ? held.amount : heldBack(inParts(came), held.rate);
    const next = sumOf([money, tax]);

    if (next === came) return sharedOut(invoices, came);

    came = next;
  }
}
