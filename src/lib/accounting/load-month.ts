import "server-only";

import { invoiceAccess } from "@/lib/invoices/access";
import type { Money } from "@/lib/price-sheet/price-sheet";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import {
  changedSince,
  isMissingOtherwise,
  monthAsked,
  type Change,
  type Gap,
  type Held,
  type MonthPapers,
  type Moved,
  type Purchase,
  type Sale,
} from "./month";

/**
 * What the pages of month end draw, for whoever may use the tax invoices (ADR-0053). Null is for
 * anybody else. Amounts come as text and stay text.
 */

export type MonthView = {
  /** Its first day, like every month here. */
  month: string;
  thisMonth: string;
  /** From this one back to the first with a paper, and those before it that have a draft or what was cancelled. */
  months: string[];
  papers: MonthPapers;
  /** Of what the papers say, for the button to say what was shown. */
  mark: string;
  /** Every time it was marked as sent, the latest first. */
  sent: { id: string; on: string; at: string; by: string }[];
  /** What is another since the last time. Nothing while it was never sent. */
  changes: Change[];
  isMissingOtherwise: boolean;
  /** An invoice with a day of this month that was not issued. */
  drafts: { poId: string; day: string; party: string }[];
  /** Files that nobody has saved as a bill. They are of no month yet. */
  filesWaiting: number;
  /** Papers with a day after this month. */
  ahead: { of: "invoice" | "bill"; id: string; number: string; day: string; party: string }[];
  /** The mark of what is saved from this page. */
  request: string;
};

/** Without a month, or with one that there is none for, the one that is most likely wanted. */
export async function loadMonth(
  month: string | null,
  store: SessionCookieStore,
): Promise<MonthView | null> {
  if (!(await invoiceAccess(store))) return null;

  const { data, error } = await createSessionClient(store).rpc("month_end", {
    month: monthAsked(month),
  });

  // That a month has no paper and that nobody knows is not the same.
  if (error) throw error;

  const now = data as MonthNow | null;

  if (now === null) return null;

  const papers = papersOf(now.says);
  const said = now.said && papersOf(now.said);

  return {
    month: now.month,
    thisMonth: now.this_month,
    months: now.months,
    papers,
    mark: now.mark,
    sent: now.sent,
    changes: said ? changedSince(said, papers, now.elsewhere.map(purchaseOf)) : [],
    isMissingOtherwise: said !== null && isMissingOtherwise(said, papers),
    drafts: now.drafts.map(({ po_id, ...draft }) => ({ poId: po_id, ...draft })),
    filesWaiting: now.files_waiting,
    ahead: now.ahead,
    request: crypto.randomUUID(),
  };
}

/** The months that were marked as sent, each with the day of the last time. None for anybody else. */
export async function loadSentMonths(store: SessionCookieStore): Promise<Record<string, string>> {
  if (!(await invoiceAccess(store))) return {};

  const { data, error } = await createSessionClient(store).rpc("sent_months");

  if (error) throw error;

  return data ?? {};
}

/** The months that the papers of each import are in, by its id. */
export async function loadImportMonths(
  imports: string[],
  store: SessionCookieStore,
): Promise<Record<string, string[]>> {
  const supabase = createSessionClient(store);
  const months = await Promise.all(
    imports.map(async (batch) => {
      const { data, error } = await supabase.rpc("import_months", { batch });

      if (error) throw error;

      return [batch, data as string[]] as const;
    }),
  );

  return Object.fromEntries(months);
}

export type SaysNow = {
  sales: (Pick<Sale, "id" | "number" | "day" | "party" | "branch" | "vat" | "total" | "state"> & {
    imported: boolean;
    tax_number: string;
    before_vat: Money | null;
  })[];
  purchases: (Pick<
    Purchase,
    "id" | "number" | "day" | "party" | "branch" | "vat" | "total" | "state" | "why" | "files"
  > & {
    bill_number: string;
    billed_on: string;
    tax_number: string;
    before_vat: Money | null;
    vat_base: Money | null;
    used_in: string | null;
  })[];
  money_in: MovedNow[];
  money_out: MovedNow[];
  held: (Omit<Held, "billId" | "taxNumber"> & { bill_id: string; tax_number: string })[];
  missing: Gap[];
};
type MovedNow = Omit<Moved, "taxNumber" | "receipt"> & { tax_number: string; receipt?: string | null };
type MonthNow = Pick<MonthView, "month" | "months" | "mark" | "sent" | "ahead"> & {
  this_month: string;
  says: SaysNow;
  said: SaysNow | null;
  elsewhere: SaysNow["purchases"];
  drafts: { po_id: string; day: string; party: string }[];
  files_waiting: number;
};

/** The rows as the database answers them, and as it kept them of a month that was sent. */
export function papersOf(says: SaysNow): MonthPapers {
  return {
    sales: says.sales.map(({ imported, tax_number, before_vat, ...sale }) => ({
      ...sale, isImported: imported, taxNumber: tax_number, beforeVat: before_vat,
    })),
    purchases: says.purchases.map(purchaseOf),
    moneyIn: says.money_in.map(movedOf),
    moneyOut: says.money_out.map(movedOf),
    held: says.held.map(({ bill_id, tax_number, ...held }) => ({
      ...held, billId: bill_id, taxNumber: tax_number,
    })),
    missing: says.missing,
  };
}

const purchaseOf = ({
  bill_number, billed_on, tax_number, before_vat, vat_base, used_in, ...bill
}: SaysNow["purchases"][number]): Purchase => ({
  ...bill, billNumber: bill_number, billedOn: billed_on, taxNumber: tax_number,
  beforeVat: before_vat, vatBase: vat_base, usedIn: used_in,
});

const movedOf = ({ tax_number, receipt = null, ...moved }: MovedNow): Moved => ({
  ...moved, taxNumber: tax_number, receipt,
});
