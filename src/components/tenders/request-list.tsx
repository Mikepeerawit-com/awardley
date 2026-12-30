import Link from "next/link";
import { useTranslations } from "next-intl";

import { RequestRing } from "@/components/tenders/request-ring";
import { PeopleNames, RequestStep, type Names } from "@/components/tenders/request-step";
import { useDay } from "@/components/use-day";
import { todayIn } from "@/lib/calendar-date";
import type { WorklistRow, WorklistSection } from "@/lib/tenders/worklist";
import { cn } from "@/lib/utils";

/**
 * The client requests, group by group, each group being whose move it is (ADR-0045).
 *
 * On a computer one set of columns, named once above them; on a phone two lines a row: who and
 * by when, then what for, over its reference, and the next step. The two are one piece of markup, so nothing can be
 * said at one width and forgotten at the other.
 */
export function RequestList({
  sections,
  names,
  today,
  timezone,
}: {
  sections: WorklistSection[];
  names: Names;
  /** The day in the org's timezone, resolved at the page (ADR-0010). */
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders");

  return (
    <>
      <div
        aria-hidden
        className="request-cols text-ink-faint h-8 text-xs whitespace-nowrap max-lg:hidden"
      >
        <span className="col-start-3 col-end-5">{t("client")}</span>
        <span>{t("columns.next")}</span>
        <span className="col-count">{t("columns.count")}</span>
        <span className="col-people">{t("columns.people")}</span>
        <span className="text-right">{t("columns.due")}</span>
      </div>
      {sections.map((section) =>
        section.tenders.length === 0 ? null : (
          <Group key={section.group} section={section}>
            {section.tenders.map((tender) => (
              <Row
                key={tender.id}
                tender={tender}
                names={names}
                today={today}
                timezone={timezone}
              />
            ))}
          </Group>
        ),
      )}
    </>
  );
}

function Group({
  section: { group, tenders, total },
  children,
}: {
  section: WorklistSection;
  children: React.ReactNode;
}) {
  const t = useTranslations("tenders");
  const headingId = `requests-${group}`;
  const missed = group === "missed";

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="bg-band flex min-h-7 flex-col justify-center pr-4 pl-10 lg:min-h-8 lg:pr-5 lg:pl-12">
        <h2 id={headingId} className="flex items-center gap-2 text-[13px] leading-5 font-medium">
          <span className={missed ? "text-alarm-ink" : undefined}>{t(`group.${group}.title`)}</span>
          <span className="text-ink-faint text-xs font-normal tabular-nums">{total}</span>
        </h2>
        {missed ? (
          <p className="type-quiet max-w-[72ch] pb-1.5">{t("group.missed.hint")}</p>
        ) : null}
      </div>
      <ul>{children}</ul>
      {total > tenders.length ? (
        <p className="type-quiet py-2 pr-4 pl-10 lg:pr-5 lg:pl-12">
          {t("finishedMore", { shown: tenders.length, total })}
        </p>
      ) : null}
    </section>
  );
}

function Row({
  tender,
  names,
  today,
  timezone,
}: {
  tender: WorklistRow;
  names: Names;
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders");
  const { state, isOwner } = tender;
  const day = useDay(today);
  const over = state.group === "with_client" || state.group === "finished";
  const instant = state.due.kind === "finished" ? tender.finishedAt : tender.submittedAt;
  const due =
    state.due.kind === "prices"
      ? tender.internalQuoteDeadline
      : state.due.kind === "client"
        ? tender.clientSubmissionDeadline
        : instant && todayIn(timezone, new Date(instant));
  const priced = (words: React.ReactNode) => (
    <span className={over ? undefined : "text-foreground"}>{words}</span>
  );

  return (
    <li className="request-cols hover:bg-hover relative min-w-0 max-lg:grid max-lg:min-h-17 max-lg:grid-cols-[16px_minmax(0,1fr)] max-lg:grid-rows-[20px_minmax(28px,auto)] max-lg:gap-x-2 max-lg:gap-y-1 max-lg:px-4 max-lg:py-2 lg:h-10 lg:whitespace-nowrap">
      <span className="flex h-5 items-center lg:h-auto">
        <RequestRing state={state} isOwner={isOwner} itemCount={tender.itemCount} />
      </span>
      <span className="text-ink-faint hidden truncate pr-1 text-xs lg:block">{tender.reference}</span>
      <span className="flex min-w-0 items-baseline justify-between gap-2 max-lg:col-start-2 lg:pr-2">
        <Link
          href={`/tenders/${tender.id}`}
          prefetch={false}
          title={tender.clientName}
          // Two client requests from one client are told apart by the rest of it.
          aria-label={t("rowName", {
            client: tender.clientName,
            title: tender.title,
            reference: tender.reference,
          })}
          className="min-w-0 truncate font-medium after:absolute after:inset-0 max-lg:tracking-[-0.01em]"
        >
          {tender.clientName}
        </Link>
        {due === null ? null : (
          <span className="text-ink-faint shrink-0 text-[12px] whitespace-nowrap lg:hidden">
            {t.rich(phoneWords(state.due), {
              day: day(due),
              late: (words) => <span className="text-alarm-ink font-medium">{words}</span>,
              words: (words) => <span className="max-[379px]:sr-only">{words}</span>,
            })}
          </span>
        )}
      </span>
      {/* One line under the first on a phone; the columns after the client on a computer. */}
      <span className="flex min-w-0 items-center gap-2 max-lg:col-start-2 lg:contents">
        <span className="flex min-w-0 flex-col lg:contents">
          <span
            title={tender.title}
            className="text-muted-foreground lg:text-ink-faint min-w-0 truncate text-[13px] max-lg:leading-4 max-[379px]:whitespace-normal max-[379px]:line-clamp-2 lg:pr-[var(--air)]"
          >
            {tender.title}
          </span>
          {/* What tells two references apart is their end, so a long one is cut before it. */}
          <span className="text-ink-faint flex min-w-0 text-[12px] leading-4 lg:hidden">
            <span className="min-w-0 truncate">{tender.reference.slice(0, -6)}</span>
            <span className="shrink-0 whitespace-pre">{tender.reference.slice(-6)}</span>
          </span>
        </span>
        <span className="text-ink-faint relative flex max-w-[62%] shrink-0 items-center text-[12px] max-lg:ml-auto lg:max-w-none lg:min-w-0 lg:pr-[var(--air)]">
          <RequestStep
            tenderId={tender.id}
            step={state.step}
            names={names}
            ownerName={names.get(tender.ownerUserId) ?? tender.ownerName}
          />
        </span>
      </span>
      <span className="col-count text-ink-faint text-xs tabular-nums">
        {state.count === null
          ? t("itemCount", { count: tender.itemCount })
          : t.rich(isOwner ? "count.all" : "count.own", { ...state.count, priced: () => priced(state.count!.priced) })}
      </span>
      <span className="col-people text-muted-foreground truncate pr-[var(--air)] text-xs">
        <span className="sr-only">{t("columns.people")}: </span>
        <PeopleNames people={tender.assigneeUserIds} names={names} />
      </span>
      <span className="text-ink-faint hidden justify-end text-xs lg:flex">
        {due === null ? null : (
          <>
            {state.due.late ? (
              <span className="text-alarm-ink mr-2 font-medium">{t("due.late")}</span>
            ) : null}
            <span>
              {t.rich(`due.${state.due.kind}`, {
                day: () => (
                  <time dateTime={due} className={cn(!over && "text-muted-foreground")}>
                    {day(due)}
                  </time>
                ),
              })}
            </span>
          </>
        )}
      </span>
    </li>
  );
}

function phoneWords({ kind, late }: WorklistRow["state"]["due"]) {
  if (kind === "prices") return late ? "when.pricesLate" : "when.prices";
  if (kind === "client") return late ? "when.clientLate" : "when.client";

  return `when.${kind}` as const;
}
