import { useFormatter, useTranslations } from "next-intl";

import {
  ClearSubmissionButton,
  ItemOutcomePicker,
  RecordSubmissionButton,
} from "@/components/tenders/outcome-controls";
import { instantDayFormat } from "@/lib/calendar-date";
import { tenderOutcome } from "@/lib/tenders/outcome";
import type { Tender } from "@/lib/tenders/tenders";

/**
 * What happened: the Bid going out, and how each Item ended.
 *
 * Two facts, recorded by hand, and nothing on the screen infers either. `submitted_at` is
 * what tells "submitted on time" from "never submitted" once the Client Submission
 * Deadline has passed — no column says a submission was missed, its absence does
 * (ADR-0003) — and an Outcome is a client's decision, which nothing in the data implies.
 *
 * **The Outcome picker is per Item**, because clients award part of a Tender to us and
 * part to a competitor (ADR-0001). What the Tender as a whole came to is read off those
 * Items underneath them, the way the comparison sheet's totals bar sits under the rows it
 * is made of — including `partial`, which is shown here and stored nowhere.
 *
 * Sync, so that `src/test/screens.tsx` can draw it and every width can be measured.
 */
export function OutcomePanel({
  tender,
  /** The org's, never the server's: Vercel runs UTC and would date a Bid a day early. */
  timezone,
}: {
  tender: Tender;
  timezone: string;
}) {
  const t = useTranslations("tenders.outcome");
  const format = useFormatter();
  const day = (instant: string) =>
    format.dateTime(new Date(instant), instantDayFormat(timezone));
  const verdict = useTenderVerdict(tender);

  return (
    // No heading and no `<section>`: the `Section` this is drawn inside carries both, at
    // the one weight every part of the Tender detail now uses. This drew its own at
    // `text-lg font-semibold` while `AssigneeControls` two blocks down drew one at
    // `text-sm font-medium`, which is how a screen ends up with no heading level a reader
    // can navigate by. The hint stays — it is prose about this block, not a second name
    // for it.
    <div className="flex min-w-0 flex-col gap-field">
      <p className="type-quiet">{t("hint")}</p>

      <div className="bg-card rounded-surface shadow-surface flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium">
            {tender.submittedAt === null
              ? t("notSubmitted")
              : t("submittedOn", { date: day(tender.submittedAt) })}
          </span>
          <span className="text-muted-foreground text-xs">{t("submittedHint")}</span>
        </div>

        {tender.submittedAt === null ? (
          <RecordSubmissionButton tenderId={tender.id} />
        ) : (
          <ClearSubmissionButton tenderId={tender.id} />
        )}
      </div>

      <ul className="bg-card divide-hairline-soft rounded-surface shadow-surface flex flex-col divide-y overflow-hidden">
        {tender.items.map((item) => (
          <li
            key={item.id}
            className="border-border flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t px-4 py-3 first:border-t-0"
          >
            {/* The name and nothing else. Quantity, unit, Quotes and money are all on
                the working sheet above, and repeating them here would draw a second
                Tender under the first. */}
            {/* It takes the room the picker leaves and breaks where it has to: what tells
                two Items apart is often the end of the name. */}
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
              <span className="text-sm font-medium break-words">{item.productName}</span>
              {/* The day the client decided, which is what "won this month" is counted
                  on. `updated_at` is not a decision date. */}
              {item.outcomeAt === null ? null : (
                <span className="text-muted-foreground text-xs">
                  {t("decidedOn", { date: day(item.outcomeAt) })}
                </span>
              )}
            </div>

            <ItemOutcomePicker
              tenderId={tender.id}
              itemId={item.id}
              productName={item.productName}
              outcome={item.outcome}
            />
          </li>
        ))}
      </ul>

      {/* The Tender's own Outcome, read off the Items above it and stored nowhere. */}
      <div className="bg-muted/60 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-surface px-4 py-3">
        <span className="text-muted-foreground text-xs">{t("tenderOutcome")}</span>
        {/* Ink, for every Outcome. This was green for won and red for lost until
            ADR-0019: in Chinese financial convention red is up and green is down — the
            inverse of the Western reading — so the two colours said the opposite thing to
            half the people reading them. Alarm is reserved for time and there is no hue
            meaning "this went well", so the words carry it, which they always did.
            `partial` was already unstyled for a neighbouring reason: a split award is not
            a qualified win, and colouring it as one is how "we won that tender" gets said
            about a Tender we mostly lost. */}
        <span className="text-sm font-semibold">{verdict.label}</span>
        <span className="text-muted-foreground text-sm">{verdict.note}</span>
      </div>
    </div>
  );
}

/**
 * What the bar under the Items says, resolved once.
 *
 * Three readings, and only one of them is the derived Outcome: a Tender with an Item
 * still undecided has none, and what to say about it turns on whether the Bid has gone
 * out. **This is not #31's Awaiting Decision block rule** and must not be mistaken for
 * it — that one decides which group of the worklist a Tender lands in and takes a Tender
 * with *any* Outcome recorded out of it. This one is about the Tender in front of you,
 * where a client who has ruled on two Items of four is still being waited on. Two
 * definitions of a state coexisting on purpose is the same shape the buildspec draws
 * around Sourcing Overdue.
 */
function useTenderVerdict(tender: Tender) {
  const t = useTranslations("tenders.outcome");
  const derived = tenderOutcome(tender.items);

  if (derived !== null) {
    return {
      label: t(`value.${derived}`),
      note: t(`explain.${derived}`),
    };
  }

  const awaited = tender.submittedAt !== null;

  return {
    label: awaited ? t("awaitingDecision") : t("noOutcome"),
    note: awaited ? t("awaitingDecisionNote") : t("noOutcomeNote"),
  };
}
