import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useDay } from "@/components/use-day";
import { RequestRing } from "@/components/tenders/request-ring";
import { todayIn } from "@/lib/calendar-date";
import { cn } from "@/lib/utils";
import type { RequestState } from "@/lib/tenders/next-step";
import type { Tender } from "@/lib/tenders/tenders";

/** Notes longer than this do not fit beside the dates, and get a line of their own. */
const noteBesideDates = 90;

/**
 * **The top of a client request**: who the client is, what it is for, the dates that still
 * count, who owns it, and the one next step (ADR-0045).
 *
 * Which dates count follows the request. Before it is sent those are the two it has to meet;
 * afterwards nobody can meet them any more, and the day it went out takes their place.
 */
export function RequestHead({
  tender,
  state,
  isOwner,
  isOrdering,
  today,
  timezone,
  children,
}: {
  tender: Tender;
  state: RequestState;
  isOwner: boolean;
  /** Something won is still to be ordered, which takes the place of the result below. */
  isOrdering: boolean;
  /** The org's day. */
  today: string;
  timezone: string;
  /** The next step. */
  children: ReactNode;
}) {
  const t = useTranslations("tenders");
  const say = useDay(today);
  const { step, group } = state;
  const over = tender.submittedAt !== null || group === "finished";
  // A price still wanted is what makes this date late: with every price in, it is only past.
  const pricesLate =
    (step.kind === "ask" ||
      step.kind === "add" ||
      step.kind === "ask_again" ||
      step.kind === "wait") &&
    tender.internalQuoteDeadline < today;
  // The day it was finished is the day of the client's last answer, which is the Owner's (ADR-0020).
  const answered = tender.items.flatMap(({ outcomeAt }) => outcomeAt ?? []).sort();
  const dayOf = (instant: string) => todayIn(timezone, new Date(instant));
  const note = tender.notes?.trim() ? tender.notes.trim() : null;
  const longNote = note !== null && (note.length > noteBesideDates || note.includes("\n"));

  return (
    <header className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 px-4 pt-4 pb-5 lg:grid-cols-[28px_minmax(0,1fr)] lg:gap-x-0 lg:px-5 lg:pt-5 lg:pb-6">
      <span className="mt-1.5 flex">
        <RequestRing state={state} isOwner={isOwner} itemCount={tender.items.length} />
      </span>
      <div className="min-w-0">
        <h1 className="type-display break-words">{tender.clientName}</h1>
        <p className="text-muted-foreground text-sm break-words">{tender.title}</p>
        <dl
          className={cn(
            "mt-4 grid gap-2 text-sm lg:flex lg:gap-x-12",
            longNote && "lg:flex-wrap lg:gap-y-3",
          )}
        >
          {over ? (
            <>
              {isOrdering && step.kind === "result" ? (
                <Fact label={t("request.result")}>
                  {t("request.wonOf", { won: step.won, offered: step.offered })}
                </Fact>
              ) : null}
              {tender.submittedAt === null ? null : (
                <Fact label={t("request.sentOn")}>{say(dayOf(tender.submittedAt))}</Fact>
              )}
              {isOwner && group === "finished" && answered.length > 0 ? (
                <Fact label={t("request.finishedOn")}>{say(dayOf(answered[answered.length - 1]))}</Fact>
              ) : null}
            </>
          ) : (
            <>
              <Fact label={t("internalQuoteDeadline")} late={pricesLate}>
                {say(tender.internalQuoteDeadline)}
              </Fact>
              <Fact label={t("clientSubmissionDeadline")} late={group === "missed"}>
                {say(tender.clientSubmissionDeadline)}
              </Fact>
            </>
          )}
          <Fact label={t("owner")} className="lg:max-w-60 lg:shrink">
            <span className="min-w-0 break-words">{tender.ownerName}</span>
          </Fact>
          {note === null ? null : (
            <Fact
              label={t("notes")}
              className={longNote ? "lg:max-w-180 lg:flex-none lg:basis-full" : "lg:max-w-140"}
            >
              <span className="min-w-0 break-words whitespace-pre-line">{note}</span>
            </Fact>
          )}
        </dl>
        {children}
      </div>
    </header>
  );
}

/** What it is, then the answer: beside each other on a phone, under each other on a computer. */
function Fact({
  label,
  late = false,
  className,
  children,
}: {
  label: string;
  late?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("tenders.due");

  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-[128px_minmax(0,1fr)] items-baseline lg:block lg:shrink-0 lg:last:shrink",
        className,
      )}
    >
      <dt className="text-ink-faint text-[13px] leading-5 lg:text-xs lg:leading-4">{label}</dt>
      <dd className="flex min-w-0 items-baseline gap-2 leading-5 lg:mt-1">
        {children}
        {late ? <span className="text-alarm-ink font-medium lg:text-xs">{t("late")}</span> : null}
      </dd>
    </div>
  );
}
