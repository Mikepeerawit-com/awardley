import { isCalendarDate, plusDays } from "@/lib/calendar-date";

/** How long the team gets between the suppliers' prices and the client's deadline. */
const daysToPrepare = 2;

/**
 * The Internal Quote Deadline offered for a Client Submission Deadline: two days before
 * it, but never a day already gone and never after the deadline itself.
 *
 * Empty until there is a deadline to count back from. For one already past, the last rule
 * wins — the server refuses an internal deadline behind the client's, and a Tender
 * recorded late is still a Tender.
 */
export function internalQuoteDeadlineFor(due: string, today: string): string {
  if (!isCalendarDate(due)) return "";

  const early = plusDays(due, -daysToPrepare);
  const notPast = early < today ? today : early;

  return notPast > due ? due : notPast;
}

/** Enough of the first Item's name to know the Tender by. */
export function titleName(name: string): string {
  const characters = [...name.trim()];

  return characters.length > 80 ? `${characters.slice(0, 79).join("")}…` : name.trim();
}
