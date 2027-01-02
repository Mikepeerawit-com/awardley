import "server-only";

import { invoiceAccess } from "@/lib/invoices/access";
import { shownElsewhere } from "@/lib/org/shown-org";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

/**
 * Writing what a person says of a month. Who may, and that nothing is kept that the page did not show,
 * are the database's rules (20270102030000).
 */

export const monthProblems = ["not_found", "other_org", "changed", "sent_by_other", "no_reason", "failed"] as const;

export type MonthProblem = (typeof monthProblems)[number];

type Answer = { ok: true } | { ok: false; reason: MonthProblem };

const refused = (reason: MonthProblem): Answer => ({ ok: false, reason });

export type AskedReason = {
  /** The page's own mark of this save. The same one again is the same save. */
  request: string;
  month: string;
  series: string;
  first: number;
  last: number;
  why: string;
  shownOrgId: string;
};

/** Keeps why numbers are missing, in a person's words. One that is there is put right by another. */
export async function sayWhyMissing(
  { shownOrgId, why, ...asked }: AskedReason,
  store: SessionCookieStore,
): Promise<Answer> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  // A number may be missing in two companies at once.
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");
  if (why.trim() === "") return refused("no_reason");

  const { data, error } = await createSessionClient(store).rpc("say_why_missing", {
    ...asked, why: why.slice(0, 500),
  });

  if (error !== null) return lostOr(error);

  return data.answer === "saved" || data.answer === "already" ? { ok: true } : refused("changed");
}

/** What the page showed when somebody pressed: a month that says another thing now is shown first. */
export type AskedMark = {
  /** The page's own mark of this press. The same one again is the same press. */
  request: string;
  month: string;
  /** The last time that it was marked as sent, as the page knew it. */
  seen: string | null;
  shown: string;
  /** Somebody was told what is left to do, and marks it all the same. */
  sure: boolean;
  shownOrgId: string;
};

/** Marks a month as sent, and keeps what every paper of it says now. Nothing goes to anybody. */
export async function markMonthSent(
  { shownOrgId, ...asked }: AskedMark,
  store: SessionCookieStore,
): Promise<Answer> {
  const access = await invoiceAccess(store);

  if (access === null) return refused("not_found");
  if (shownElsewhere(access.user, shownOrgId)) return refused("other_org");

  const { data, error } = await createSessionClient(store).rpc("mark_month_sent", asked);

  if (error !== null) return lostOr(error);
  if (data.answer === "sent" || data.answer === "already") return { ok: true };

  // That something is left to do, or that there is no paper, is news to the page too.
  return refused(data.answer === "sent_by_other" ? "sent_by_other" : "changed");
}

/** Without a code the database has not answered, and it may have saved it. */
function lostOr(error: { code: string; message: string }): Answer {
  if (!error.code) throw error;

  return refused(error.code === "42501" ? "not_found" : "failed");
}
