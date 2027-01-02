"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Band, column, InvoiceScreen, wordKey } from "@/components/tax-invoice/invoice-parts";
import { buttonVariants } from "@/components/ui/button";
import type { MoneyInView } from "@/lib/accounting/load";
import { inDueGroups, soonDays, sumOf, type DueGroup, type OpenInvoice } from "@/lib/accounting/money-in";
import { daysBetween } from "@/lib/calendar-date";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { AccountingTabs, Tag } from "./accounting-parts";

/** **Who has not paid**: every invoice with something left, by when it is due. */
export function MoneyInScreen({ view: { today, open } }: { view: MoneyInView }) {
  const t = useTranslations("accounting");

  return (
    <InvoiceScreen top={{ kind: "title", title: t("title"), heading: false, mark: true }}>
      <div className="flex flex-col gap-5 py-4 wrap-anywhere lg:py-5">
        <div className={cn(column, "flex flex-col gap-3")}>
          <h1 className="type-display">{t("title")}</h1>
          <AccountingTabs at="moneyIn" />
        </div>
        <div className={cn(column, "flex flex-wrap items-end justify-between gap-x-6 gap-y-3")}>
          {open.length === 0 ? (
            <div>
              <p className="font-medium">{t("open.none")}</p>
              <p className="text-muted-foreground">{t("open.noneHelp")}</p>
            </div>
          ) : (
            <p>
              <span className="text-muted-foreground block">
                {t("open.count", { count: open.length })}
              </span>
              <b className="type-display tabular-nums">
                {t("baht", { amount: groupedMoney(sumOf(open.map(({ left }) => left))) })}
              </b>
            </p>
          )}
          <Ways className="hidden lg:flex" />
        </div>
        {open.length === 0 ? null : <Groups open={open} today={today} />}
        <Ways className={cn(column, "lg:hidden")} />
      </div>
    </InvoiceScreen>
  );
}

/** To the other pages of this part. On a phone they stand after the list. */
function Ways({ className }: { className: string }) {
  const t = useTranslations("accounting.open");

  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-2", className)}>
      <Link href="/accounting/received" prefetch={false} className={wordKey}>
        {t("received")}
      </Link>
      <Link
        href="/accounting/import"
        prefetch={false}
        className={buttonVariants({ variant: "outline" })}
      >
        {t("import")}
      </Link>
    </div>
  );
}

function Groups({ open, today }: { open: OpenInvoice[]; today: string }) {
  const t = useTranslations("accounting.open");

  return (
    <div>
      <div aria-hidden className={column}>
        <div className={cn("text-ink-faint hidden pb-1.5 text-xs lg:grid", columns)}>
          <span>{t("number")}</span>
          <span>{t("client")}</span>
          <span>{t("due")}</span>
          <span className="text-right">{t("left")}</span>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {inDueGroups(open, today).map(({ of, invoices, total }) => (
          <section key={of} aria-labelledby={`due-${of}`}>
            <Band
              id={`due-${of}`}
              title={t(of, { days: soonDays })}
              aside={<span className="hidden tabular-nums lg:inline">{groupedMoney(total)}</span>}
            >
              <span className="text-muted-foreground tabular-nums lg:hidden">
                {groupedMoney(total)}
              </span>
            </Band>
            <ul className={column}>
              {invoices.map((invoice) => (
                <Invoice key={invoice.id} invoice={invoice} of={of} today={today} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function Invoice({ invoice, of, today }: { invoice: OpenInvoice; of: DueGroup; today: string }) {
  const t = useTranslations("accounting");
  const { id, number, clientId, client, dueOn, left, total } = invoice;
  const days = daysBetween(today, dueOn);

  return (
    <li
      className={cn(
        "border-hairline-soft grid grid-cols-[minmax(0,1fr)_fit-content(9.5rem)] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-11 lg:items-center lg:py-1.5",
        columns,
      )}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 font-medium">
        {number}
        {invoice.isImported ? <Tag>{t("imported")}</Tag> : null}
      </p>
      <p className="text-right tabular-nums lg:order-3">
        {groupedMoney(left)}
        {left === total ? null : (
          <span className="text-muted-foreground block text-xs">
            {t("open.ofTotal", { total: groupedMoney(total) })}
          </span>
        )}
      </p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 max-lg:text-sm lg:order-1 lg:col-start-auto">
        {client}
      </p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 flex flex-wrap items-baseline gap-x-2 tabular-nums max-lg:text-sm lg:order-2 lg:col-start-auto">
        {paperDate(dueOn)}
        {of === "late" ? (
          <Tag isLate>{t("open.lateBy", { days: -days })}</Tag>
        ) : of === "soon" ? (
          <Tag>
            {days === 0
              ? t("open.today")
              : days === 1
                ? t("open.tomorrow")
                : t("open.inDays", { days })}
          </Tag>
        ) : null}
      </p>
      <Link
        href={`/accounting/receive?${new URLSearchParams({ client: clientId, invoice: id })}`}
        prefetch={false}
        aria-label={t("open.paidFor", { number, client })}
        className="justify-self-end lg:order-4"
      >
        <span className={cn(wordKey, "-my-2 lg:hidden")}>{t("open.paid")}</span>
        <span className={cn(buttonVariants({ variant: "outline" }), "hidden lg:inline-flex")}>
          {t("open.paid")}
        </span>
      </Link>
    </li>
  );
}

const columns = "gap-x-4 lg:grid-cols-[11rem_minmax(0,1fr)_11rem_9rem_7.5rem]";
