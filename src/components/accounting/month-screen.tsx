"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

import { Band, column, InvoiceScreen, wordKey } from "@/components/tax-invoice/invoice-parts";
import { NativeSelect } from "@/components/ui/native-select";
import type { MonthView } from "@/lib/accounting/load-month";
import { figuresOf, isEmpty, leftToDo, monthName, type MonthPapers } from "@/lib/accounting/month";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { AccountingTabs } from "./accounting-parts";
import { useApartWords } from "./month-apart";
import { InThePack, MonthFoot } from "./month-foot";
import { GapRow, useGapWords } from "./month-gap";
import { ChangedSince, SentTimes } from "./month-sent";

/** The address of a month's page, and of a list behind one of its figures. */
export const monthAt = (month: string, list = "") =>
  `/accounting/month-end${list && `/${list}`}?month=${month.slice(0, 7)}`;

/**
 * **A month before it goes to the accountant** (ADR-0053): what is left to do, its figures, and what
 * the pack has in it. The app files no tax and sends nothing to anybody.
 */
export function MonthScreen({ view }: { view: MonthView }) {
  const t = useTranslations("accounting");
  const { month, papers } = view;
  const hasPapers = !isEmpty(papers);

  return (
    <InvoiceScreen top={{ kind: "title", title: t("title"), heading: false, mark: true }}>
      <div className="flex flex-1 flex-col gap-5 pt-4 pb-5 wrap-anywhere lg:pt-5">
        <header
          className={cn(
            column,
            "grid gap-y-4 lg:grid-cols-[minmax(0,1fr)_13rem] lg:items-center lg:gap-y-3",
          )}
        >
          <h1 className="type-display max-lg:-mb-1">{t("title")}</h1>
          <div className="lg:col-span-2">
            <AccountingTabs at="monthEnd" />
          </div>
          <MonthChoice view={view} />
        </header>
        {view.sent.length === 0 ? null : (
          <div className={column}>
            <SentTimes view={view} />
          </div>
        )}
        {hasPapers ? (
          <>
            <div className={column}>
              <LeftToDo papers={papers} month={month} />
            </div>
            <FigureRows papers={papers} month={month} />
          </>
        ) : (
          <div className={column}>
            <p className="font-medium">{t("month.noPapers")}</p>
            <p className="text-muted-foreground">{t("month.noPapersHelp")}</p>
          </div>
        )}
        <ChangedSince changes={view.changes} />
        <NotCounted view={view} />
        {hasPapers ? <InThePack papers={papers} /> : null}
      </div>
      {/* One that was sent and has lost its last paper since can be marked again all the same. */}
      {hasPapers || view.sent.length > 0 ? <MonthFoot view={view} /> : null}
    </InvoiceScreen>
  );
}

function MonthChoice({ view: { month, months } }: { view: MonthView }) {
  const t = useTranslations("accounting.month");
  const router = useRouter();
  const [isGoing, startGoing] = useTransition();

  return (
    <div className="lg:col-start-2 lg:row-start-1">
      <NativeSelect
        aria-label={t("choose")}
        value={month}
        disabled={isGoing}
        onChange={({ target }) => startGoing(() => router.push(monthAt(target.value)))}
      >
        {months.map((each) => (
          <option key={each} value={each}>
            {monthName(each)}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** What somebody has to do first. Each thing has its own way out. */
function LeftToDo({ papers, month }: { papers: MonthPapers; month: string }) {
  const t = useTranslations("accounting.month");
  const gapWords = useGapWords();
  const { gaps, bills } = leftToDo(papers);
  const count = gaps.length + bills.length;

  return count === 0 ? (
    <p className="flex items-center gap-2.5">
      <CircleCheck aria-hidden className="text-money-green size-5 shrink-0 lg:size-4" />
      {t("nothingLeft")}
    </p>
  ) : (
    <section aria-labelledby="left-to-do" className="border-hairline rounded-control border px-4 py-3">
      <h2 id="left-to-do" className="font-medium">
        {t("left", { count })}
      </h2>
      <ul>
        {gaps.map((gap) => (
          <li key={`${gap.series} ${gap.first}`}>
            <GapRow gap={gap} month={month}>
              {gapWords(gap)}
            </GapRow>
          </li>
        ))}
        {bills.map(({ id, number, vat }) => (
          <li key={id} className="flex items-baseline justify-between gap-x-4">
            <p className="min-w-0">{t("noTaxInvoice", { number, vat: groupedMoney(vat ?? "") })}</p>
            <Link
              href={`/accounting/bills/${id}/tax-invoice?month=${month.slice(0, 7)}`}
              prefetch={false}
              aria-label={t("addFileFor", { number })}
              className={cn(wordKey, "shrink-0 justify-end")}
            >
              {t("addFile")}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── The figures ─────────────────────────────────────────────────────────────────────

function FigureRows({ papers, month }: { papers: MonthPapers; month: string }) {
  const t = useTranslations("accounting.month");
  const figures = figuresOf(papers);

  return (
    <div className={column}>
      <div aria-hidden className={cn("text-ink-faint hidden pb-1 text-xs lg:grid", columns)}>
        <span />
        <span className="text-right">{t("count")}</span>
        <span className="text-right">{t("base")}</span>
        <span className="text-right">{t("vat")}</span>
      </div>
      <ul>
        {(["sales", "purchases", "difference", "held"] as const).map((name) => {
          if (name === "difference") return <Difference key={name} {...figures.difference} />;

          const { count, base, vat } = figures[name];

          return (
            <li key={name} className={cn(row, columns)}>
              <p className="font-medium">{t(name)}</p>
              <p className="text-right tabular-nums lg:order-3">{groupedMoney(vat)}</p>
              <p className="text-muted-foreground lg:text-foreground col-start-1 flex flex-wrap gap-x-1.5 tabular-nums max-lg:text-sm lg:contents">
                <span className="lg:order-1 lg:text-right">
                  <span className="lg:hidden">{t("papers", { count })}</span>
                  <span className="hidden lg:inline">{count}</span>
                </span>
                <span aria-hidden className="lg:hidden">
                  ·
                </span>
                <span className="lg:order-2 lg:text-right">
                  <span className="lg:hidden">{t("ofBase", { amount: groupedMoney(base) })}</span>
                  <span className="hidden lg:inline">{groupedMoney(base)}</span>
                </span>
              </p>
              <Link
                href={monthAt(month, name)}
                prefetch={false}
                aria-label={`${t("see")} ${t(name)}`}
                className={cn(wordKey, "-my-3 justify-self-end max-lg:text-sm lg:order-4 lg:-my-1")}
              >
                {t("see")}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Difference({ amount, isBelowNothing }: { amount: string; isBelowNothing: boolean }) {
  const t = useTranslations("accounting.month");

  return (
    <li className={cn(row, columns)}>
      <p>
        <span className="font-medium">{t("difference")}</span>{" "}
        <span className="text-muted-foreground max-lg:block max-lg:text-sm">{t("early")}</span>
      </p>
      <p className="text-right font-semibold tabular-nums lg:col-start-4">
        {isBelowNothing ? "−" : null}
        {groupedMoney(amount)}
      </p>
    </li>
  );
}

const row =
  "border-hairline-soft grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b py-3 last:border-b-0 lg:min-h-11 lg:items-center lg:py-1.5";
const columns = "lg:grid-cols-[minmax(0,1fr)_6rem_11rem_9rem_7rem] lg:gap-x-4";

// ── What does not count, and why ────────────────────────────────────────────────────

/**
 * Every paper that is in none of the figures, with the plain reason, so that none is left out in
 * silence. A bill that waits for its tax invoice is named above already.
 */
function NotCounted({ view: { papers, drafts, ahead, filesWaiting } }: { view: MonthView }) {
  const t = useTranslations("accounting.month");
  const apartWords = useApartWords();
  const rows: { key: string; href: string; name: string; party: string; why: string }[] = [
    ...papers.purchases
      .filter(({ why }) => why !== null && why !== "no_tax_invoice")
      .map((bill) => ({
        key: bill.id, href: `/accounting/bills/${bill.id}`, name: bill.number, party: bill.party,
        why: apartWords(bill),
      })),
    ...papers.moneyIn
      .filter(({ state }) => state === "apart")
      .map(({ id, papers: paid, party }) => ({
        key: id, href: `/accounting/received/${id}`, name: paid.join(", "), party, why: t("notCounted.noDay"),
      })),
    ...drafts.map(({ poId, day, party }) => ({
      key: `draft ${poId}`, href: `/tax-invoices/po/${poId}`, name: t("notCounted.draft"), party,
      why: t("notCounted.notIssued", { date: paperDate(day) }),
    })),
    ...ahead.map(({ of, id, number, day, party }) => ({
      key: `ahead ${id}`, href: of === "bill" ? `/accounting/bills/${id}` : `/tax-invoices/${id}`,
      name: number, party, why: t("notCounted.ahead", { date: paperDate(day) }),
    })),
  ];

  return rows.length === 0 && filesWaiting === 0 ? null : (
    <section aria-labelledby="not-counted">
      <Band id="not-counted" title={t("notCounted.title")} />
      <ul className={column}>
        {rows.map(({ key, href, name, party, why }) => (
          <li
            key={key}
            className="border-hairline-soft relative grid items-baseline gap-x-4 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1.2fr)] lg:py-2"
          >
            <p>
              <Link
                href={href}
                prefetch={false}
                className="underline-offset-4 after:absolute after:inset-0 hover:underline"
              >
                {name}
              </Link>
            </p>
            <p>{party}</p>
            <p className="text-muted-foreground max-lg:text-sm">{why}</p>
          </li>
        ))}
        {filesWaiting === 0 ? null : (
          <li className="flex items-baseline justify-between gap-x-4 py-1">
            <p>{t("notCounted.waiting", { count: filesWaiting })}</p>
            <Link href="/accounting/bills" prefetch={false} className={cn(wordKey, "shrink-0 justify-end")}>
              {t("notCounted.check")}
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}
