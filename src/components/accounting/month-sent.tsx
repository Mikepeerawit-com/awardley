"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Band, column } from "@/components/tax-invoice/invoice-parts";
import { branchInWords } from "@/lib/accounting/branch";
import type { MonthView } from "@/lib/accounting/load-month";
import { monthName, type Change, type Differs } from "@/lib/accounting/month";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";

import { useApartWords } from "./month-apart";

/** The months that were marked as sent, each with the day of the last time. */
export type SentMonths = Record<string, string>;

/**
 * Said on the page of a paper before it is changed, where the accountant has a month that it is in.
 * It holds nobody up: the page of the month says afterwards what has changed.
 */
export function MonthSent({ sent, days }: { sent: SentMonths; days: (string | null)[] }) {
  const t = useTranslations("accounting.month.sent");
  const months = [...new Set(days.filter((day) => day !== null).map((day) => `${day.slice(0, 7)}-01`))]
    .filter((month) => sent[month] !== undefined)
    .sort();

  return months.length === 0 ? null : (
    <div role="note">
      {months.map((month) => (
        <p key={month}>{t("before", { month: monthName(month), date: paperDate(sent[month]!) })}</p>
      ))}
      <p className="text-muted-foreground">{t("mayChange")}</p>
    </div>
  );
}

/** When a month was marked as sent and by whom, every time of it, and whether it still says the same. */
export function SentTimes({ view: { sent, changes, isMissingOtherwise } }: { view: MonthView }) {
  const t = useTranslations("accounting.month.sent");
  const [last, ...earlier] = sent;
  const says = ({ on, at, by }: MonthView["sent"][number]) => ({ date: paperDate(on), time: at, by });

  return last === undefined ? null : (
    <div>
      <p className="font-medium">{t("last", says(last))}</p>
      {changes.length === 0 && !isMissingOtherwise ? (
        <p className="text-muted-foreground">{t("same")}</p>
      ) : (
        <>
          {changes.length === 0 ? null : <p>{t("changed", { count: changes.length })}</p>}
          {isMissingOtherwise ? <p>{t("missing")}</p> : null}
        </>
      )}
      {earlier.length === 0 ? null : (
        <ul className="text-muted-foreground text-sm">
          {earlier.map((time) => (
            <li key={time.id}>{t("earlier", says(time))}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** **Which papers are not as the accountant had them**, and what is another on each. */
export function ChangedSince({ changes }: { changes: Change[] }) {
  const t = useTranslations("accounting.month");

  return changes.length === 0 ? null : (
    <section aria-labelledby="changed-since">
      <Band id="changed-since" title={t("sent.changes")} />
      <ul className={column}>
        {changes.map((change) => (
          <li
            key={`${change.list} ${change.id} ${change.numbers.join(" ")}`}
            className="border-hairline-soft relative grid items-baseline gap-x-4 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1.6fr)] lg:py-2"
          >
            <p>
              {change.hasPage ? (
                <Link
                  href={`${pages[change.list]}/${change.id}`}
                  prefetch={false}
                  className="underline-offset-4 after:absolute after:inset-0 hover:underline"
                >
                  {change.numbers.join(", ")}
                </Link>
              ) : (
                change.numbers.join(", ")
              )}
            </p>
            <p>
              {change.party}
              <span className="text-muted-foreground block text-sm">{t(`list.${change.list}`)}</span>
            </p>
            <WhatChanged change={change} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const pages = {
  sales: "/tax-invoices",
  purchases: "/accounting/bills",
  moneyIn: "/accounting/received",
  moneyOut: "/accounting/bills/paid",
  held: "/accounting/bills/paid",
} as const;

function WhatChanged({ change }: { change: Change }) {
  const t = useTranslations("accounting.month.sent");
  const differsWords = useDiffersWords();

  return "differs" in change ? (
    <ul>
      {change.is === "moved" ? <li>{t("moved", { month: monthName(change.to) })}</li> : null}
      {change.differs.map((differs) => (
        <li key={differs.part} className="tabular-nums">
          {differsWords(differs)}
        </li>
      ))}
    </ul>
  ) : (
    <p>{t(change.is)}</p>
  );
}

const moneyParts: readonly string[] = ["beforeVat", "vatBase", "vat", "total", "amount", "withheld"];

function useDiffersWords() {
  const t = useTranslations("accounting.month");
  const apartWords = useApartWords();

  return (differs: Differs) => {
    if (differs.part === "files") return t("sent.files");
    if (differs.part === "use") {
      const [was, is] = [differs.was, differs.is].map((use) =>
        use.why === null ? t("sent.counted") : apartWords(use),
      );

      return t("sent.differs", { part: t("sent.part.use"), was: was!, is: is! });
    }

    const { part } = differs;
    const [was, is] = [differs.was, differs.is].map((said) =>
      said === null || said === ""
        ? "–"
        : part === "day" || part === "billedOn"
          ? paperDate(said)
          : part === "branch"
            ? branchInWords(said)
            : moneyParts.includes(part)
              ? groupedMoney(said)
              : said,
    );

    return t("sent.differs", { part: t(`sent.part.${part}`), was: was!, is: is! });
  };
}
