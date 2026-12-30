import { daysBetween } from "@/lib/calendar-date";
import type { DecidedItem } from "@/lib/tenders/outcome";

/**
 * What a Tender is *doing*, and how far its sourcing has got. What it asks of the person
 * reading it, and so which group of the list it is in, is `@/lib/tenders/next-step`.
 *
 * Nothing here is stored. There is no `status` column and there deliberately never will
 * be (ADR-0001): a hand-maintained status drifts from reality inside a month and then
 * every number derived from it lies quietly. Everything in this file is computed on
 * every read, which also makes regression automatic and correct — delete the last Quote
 * on an Item and the Tender is `sourcing` again, with no transition to police.
 *
 * Arithmetic only, over rows something else has read, and over a `today` something else
 * has decided. No clock, no database, no timezone: `today` arrives already resolved in
 * the org's timezone (`orgs.timezone`, via `todayIn`), because Vercel runs UTC and a
 * server-local day boundary rolls seven hours early for everybody in Bangkok.
 */

/** How far ahead a deadline is lit. Rolling, not a calendar week, which is nothing by Friday. */
const comingUpDays = 7;

/** What the rules need of a Tender Item: how it ended, and how its sourcing stands. */
export type SourcedItem = DecidedItem & {
  quoteCount: number;
  /**
   * How many Assignees have said they could not source it. **Not the same as having no
   * Quote**: "nobody could supply this" and "nobody tried" mean opposite things, and only
   * one of them is worth chasing an Assignee about.
   */
  noSupplierFoundCount: number;
};

/** What the rules need of a Tender. A real list row satisfies it. */
export type ClassifiedTender = {
  /** The fact the Bid went out. Its *absence* is the whole of Submission Missed. */
  submittedAt: string | null;
  /** Both `yyyy-mm-dd`, compared against a `today` in the same shape. */
  internalQuoteDeadline: string;
  clientSubmissionDeadline: string;
  items: SourcedItem[];
};

export const tenderProgresses = ["new", "sourcing", "quoted", "submitted"] as const;

export type TenderProgress = (typeof tenderProgresses)[number];

/**
 * How far along a Tender is, evaluated top-down.
 *
 * **Items marked `no_bid` are excluded from the `quoted` test**, or a single Item we
 * chose not to price pins the Tender at `sourcing` forever and no amount of work moves
 * it. Only `no_bid` is excused: a `lost` Item was bid, so a Tender missing its Quote is
 * missing data, not finished with it.
 */
export function tenderProgress(tender: ClassifiedTender): TenderProgress {
  if (tender.submittedAt !== null) return "submitted";

  const priceable = tender.items.filter((item) => item.outcome !== "no_bid");

  // `length > 0` is not belt-and-braces: `every` over nothing is true, so a Tender we
  // declined outright would read `quoted` — a claim that somebody gathered prices for
  // goods nobody ever rang a supplier about.
  if (priceable.length > 0 && priceable.every((item) => item.quoteCount > 0)) {
    return "quoted";
  }

  return tender.items.some((item) => item.quoteCount > 0) ? "sourcing" : "new";
}

/**
 * The same four, for somebody who does not own the Tender: out of the Items they find prices
 * for and their own answers, so that no filter tells them of a colleague's (ADR-0020). It says
 * what their row says. A price they still owe is `new` or `sourcing`, and a Tender that asks
 * nothing of them is with its Owner.
 */
export function yourProgress({
  submittedAt,
  items,
}: Pick<ClassifiedTender, "submittedAt" | "items">): TenderProgress {
  if (submittedAt !== null) return "submitted";

  const answered = (item: SourcedItem) => item.quoteCount > 0 || item.noSupplierFoundCount > 0;

  if (items.every((item) => item.outcome !== null || answered(item))) return "quoted";

  return items.some(answered) ? "sourcing" : "new";
}

/**
 * How many of a Tender's Items nobody has answered for.
 *
 * *Not Yet Sourced* is an Item with **neither a Quote nor a No Supplier Found record**.
 * Counting "Items with no Quote" instead nags an Assignee who already rang round and
 * reported back, which is the surest way to teach a team to ignore the nag.
 */
export function notYetSourcedCount(tender: ClassifiedTender): number {
  return tender.items.filter(
    (item) => item.quoteCount === 0 && item.noSupplierFoundCount === 0,
  ).length;
}

/** How loud a row's indicator lamp is drawn. */
export type LampTone = "alarm" | "signal" | "calm";

/** What one Item on **My work** says about the deadline it is counting down to. */
export type SourcingDeadlineStatus = { tone: LampTone; days: number };

/**
 * How far off an Assignee's own deadline is on one Item they still owe a price on, and
 * how loudly the row says so.
 *
 * **One deadline, and always the Internal Quote Deadline.** Every row of My work is an
 * Item this reader has neither Quoted nor given up on, and the day their answer is due is
 * the internal one — the Client Submission Deadline is the Owner's to meet and naming it
 * here would put somebody else's date on an Assignee's list. So there is no *which
 * deadline* to work out, and this takes the day rather than the Tender.
 *
 * **A day gone by is an alarm**, because every row here is an Item Not Yet Sourced *by this
 * reader*: a deadline behind them is Sourcing Overdue and theirs.
 *
 * Alarm is time and only time (ADR-0019). Both readings here are dates.
 */
export function sourcingDeadlineStatus(
  internalQuoteDeadline: string,
  today: string,
): SourcingDeadlineStatus {
  const days = daysBetween(today, internalQuoteDeadline);

  return {
    // Inside the rolling window something is expected of the reader; beyond it the lamp
    // is drawn hollow.
    tone: days < 0 ? "alarm" : days <= comingUpDays ? "signal" : "calm",
    days,
  };
}
