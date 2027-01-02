"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Band, column } from "@/components/tax-invoice/invoice-parts";
import type { MonthView } from "@/lib/accounting/load-month";
import {
  figuresOf,
  monthName,
  numbersOf,
  type Gap,
  type Held,
  type MonthList,
  type Purchase,
  type Sale,
} from "@/lib/accounting/month";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting, Tag } from "./accounting-parts";
import { useApartWords } from "./month-apart";
import { GapRow } from "./month-gap";

/** **The papers behind one figure of a month**, and below them those that are there and do not count. */
export function MonthListScreen({ view: { month, papers }, list }: { view: MonthView; list: MonthList }) {
  const t = useTranslations("accounting.month");
  const title = t("list.titled", { list: t(`list.${list}`), month: monthName(month) });
  const { count, base, vat } = figuresOf(papers)[list];

  return (
    <InsideAccounting of="monthEnd" query={`?month=${month.slice(0, 7)}`} here={title}>
      <div className="flex flex-col gap-4 py-4 wrap-anywhere lg:py-5">
        <header className={column}>
          <h1 className="type-display">{title}</h1>
          <p className="text-muted-foreground">{t(`list.${list}By`)}</p>
        </header>
        <div className={column}>
          {count === 0 ? (
            <p className="text-muted-foreground">{t("list.none")}</p>
          ) : (
            <Heads list={list} />
          )}
          <ul>
            {list === "sales"
              ? papers.sales.filter(isCounted).map((sale) => <SaleRow key={sale.id} sale={sale} />)
              : list === "purchases"
                ? papers.purchases.filter(isCounted).map((bill) => <BillRow key={bill.id} bill={bill} />)
                : papers.held.map((held) => <HeldRow key={`${held.id} ${held.billId}`} held={held} />)}
            {count === 0 ? null : (
              <li className={cn(row, columns, "font-semibold")}>
                <p className="lg:col-span-3">{t("list.sum", { count })}</p>
                <p className="text-right tabular-nums lg:col-start-5">{groupedMoney(vat)}</p>
                <p className="col-start-1 font-normal tabular-nums max-lg:text-sm lg:col-start-4 lg:row-start-1 lg:text-right lg:font-semibold">
                  <span className="text-muted-foreground lg:hidden">{t("ofBase", { amount: groupedMoney(base) })}</span>
                  <span className="hidden lg:inline">{groupedMoney(base)}</span>
                </p>
              </li>
            )}
          </ul>
        </div>
        {list === "sales" ? <Gaps gaps={papers.missing} month={month} /> : null}
        {list === "held" ? null : (
          <Apart>
            {list === "sales"
              ? papers.sales.filter(isNotCounted).map((sale) => <SaleRow key={sale.id} sale={sale} />)
              : papers.purchases.filter(isNotCounted).map((bill) => <BillRow key={bill.id} bill={bill} />)}
          </Apart>
        )}
      </div>
    </InsideAccounting>
  );
}

const isCounted = ({ state }: { state: string }) => state === "counted";
const isNotCounted = ({ state }: { state: string }) => state !== "counted";

function Heads({ list }: { list: MonthList }) {
  const t = useTranslations("accounting.month");
  const isHeld = list === "held";

  return (
    <div
      aria-hidden
      className={cn("text-ink-faint border-hairline-soft hidden border-b pb-1.5 text-xs lg:grid", columns)}
    >
      <span>{t("list.day")}</span>
      <span>{t("list.number")}</span>
      <span>{t(list === "sales" ? "list.client" : "list.supplier")}</span>
      <span className="text-right">{t(isHeld ? "list.heldBase" : "base")}</span>
      <span className="text-right">{t(isHeld ? "list.heldVat" : "vat")}</span>
      <span className="text-right">{isHeld ? null : t("list.total")}</span>
    </div>
  );
}

function Gaps({ gaps, month }: { gaps: Gap[]; month: string }) {
  const t = useTranslations("accounting.month");

  return gaps.length === 0 ? null : (
    <section aria-labelledby="month-gaps">
      <Band id="month-gaps" title={t("list.missing")} />
      <ul className={column}>
        {gaps.map((gap) => (
          <li key={`${gap.series} ${gap.first}`} className="border-hairline-soft border-b py-1 last:border-b-0">
            <GapRow gap={gap} month={month}>
              {`${numbersOf(gap)} · ${gap.why ?? t("gap.none")}`}
            </GapRow>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Apart({ children }: { children: ReactNode[] }) {
  const t = useTranslations("accounting.month");

  return children.length === 0 ? null : (
    <section aria-labelledby="month-apart">
      <Band id="month-apart" title={t("notCounted.title")} />
      <ul className={column}>{children}</ul>
    </section>
  );
}

// ── One row ─────────────────────────────────────────────────────────────────────────

function SaleRow({ sale }: { sale: Sale }) {
  const t = useTranslations("accounting.month.list");
  const { id, isImported, number, day, party, beforeVat, vat, total, state } = sale;

  return (
    <Row
      href={isImported ? null : `/tax-invoices/${id}`}
      {...{ number, day, party, total, vat }}
      base={beforeVat}
      isCancelled={state === "cancelled"}
    >
      {isImported ? <Tag wraps>{t("imported")}</Tag> : null}
    </Row>
  );
}

function BillRow({ bill }: { bill: Purchase }) {
  const t = useTranslations("accounting.month.list");
  const apartWords = useApartWords();
  const { id, number, billNumber, day, party, beforeVat, vatBase, vat, total, state, files } = bill;

  return (
    <Row
      href={`/accounting/bills/${id}`}
      {...{ number, day, party, total, vat }}
      base={vatBase}
      isCancelled={state === "cancelled"}
    >
      {number === billNumber ? null : (
        <span className="text-muted-foreground">{t("ofBill", { number: billNumber })}</span>
      )}
      {/* With VAT on a part of it, the amounts of the row are not the whole of the bill. */}
      {beforeVat === null || beforeVat === vatBase ? null : (
        <span className="text-muted-foreground">
          {t("wholeBill", { amount: groupedMoney(beforeVat) })}
        </span>
      )}
      {state === "apart" ? <Tag wraps>{apartWords(bill)}</Tag> : null}
      {files.length === 0 && state !== "cancelled" ? <Tag>{t("noFile")}</Tag> : null}
    </Row>
  );
}

function HeldRow({ held }: { held: Held }) {
  const t = useTranslations("accounting");
  const { id, number, day, party, kind, rate, base, withheld } = held;
  const what = t(`bill.kinds.${kind}`);

  return (
    <Row
      href={`/accounting/bills/paid/${id}`}
      {...{ number, day, party, base }}
      vat={withheld}
      total={null}
      isCancelled={false}
    >
      <span className="text-muted-foreground">
        {rate === null ? what : t("month.list.rate", { kind: what, rate: rate / 100 })}
      </span>
    </Row>
  );
}

function Row({
  href,
  number,
  day,
  party,
  base,
  vat,
  total,
  isCancelled,
  children,
}: {
  /** The page of the paper. An imported invoice has none. */
  href: string | null;
  number: string;
  day: string;
  party: string;
  /** Null for what nobody has said. */
  base: string | null;
  vat: string | null;
  total: string | null;
  isCancelled: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations("accounting.month");
  const amount = (money: string | null) => (money === null ? "–" : groupedMoney(money));
  const struck = isCancelled && "line-through";

  return (
    <li className={cn(row, columns, isCancelled && "text-muted-foreground")}>
      <p className="lg:order-2">
        {href === null ? (
          number
        ) : (
          <Link
            href={href}
            prefetch={false}
            className="underline-offset-4 after:absolute after:inset-0 hover:underline max-lg:font-medium"
          >
            {number}
          </Link>
        )}
      </p>
      <p className={cn("text-right tabular-nums lg:order-5", struck)}>{amount(vat)}</p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 tabular-nums max-lg:text-sm lg:order-1 lg:col-start-auto">
        {paperDate(day)}
      </p>
      <p className={cn("text-muted-foreground text-right text-sm tabular-nums lg:hidden", struck)}>
        {t("ofBase", { amount: amount(base) })}
      </p>
      <div className="col-span-2 flex flex-wrap items-baseline gap-x-2 max-lg:text-sm lg:order-3 lg:col-span-1">
        <span>{party}</span>
        {children}
        {isCancelled ? <Tag isLate>{t("list.cancelled")}</Tag> : null}
      </div>
      <p className={cn("hidden text-right tabular-nums lg:order-4 lg:block", struck)}>{amount(base)}</p>
      <p className={cn("hidden text-right tabular-nums lg:order-6 lg:block", struck)}>
        {total === null ? null : amount(total)}
      </p>
    </li>
  );
}

const row =
  "border-hairline-soft relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:py-2";
const columns = "lg:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1.4fr)_7.5rem_7rem_7.5rem] lg:gap-x-4";
