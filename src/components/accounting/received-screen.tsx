"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import type { ReceivedPayment, ReceivedView } from "@/lib/accounting/load";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting, Tag } from "./accounting-parts";

/** **What was received**, the last first. One that was undone keeps its place, and so its receipt. */
export function ReceivedScreen({ view: { payments, skipped, next } }: { view: ReceivedView }) {
  const t = useTranslations("accounting");

  return (
    <InsideAccounting here={t("received.title")}>
      <div className={cn(column, "flex flex-col gap-4 py-4 wrap-anywhere lg:py-5")}>
        <h1 className="type-display">{t("received.title")}</h1>
        {payments.length === 0 ? (
          <p className="text-muted-foreground">{t("received.none")}</p>
        ) : (
          <div>
            <div
              aria-hidden
              className={cn(
                "text-ink-faint border-hairline-soft hidden border-b pb-1.5 text-xs lg:grid",
                columns,
              )}
            >
              <span>{t("receive.paidOn")}</span>
              <span>{t("open.client")}</span>
              <span>{t("received.for")}</span>
              <span>{t("receipt.title")}</span>
              <span className="text-right">{t("received.money")}</span>
            </div>
            <ul>
              {payments.map((payment) => (
                <Payment key={payment.id} payment={payment} />
              ))}
            </ul>
          </div>
        )}
        {skipped === 0 && next === null ? null : (
          <nav aria-label={t("received.pages")} className="flex gap-6">
            {skipped === 0 ? null : (
              <Link href="/accounting/received" prefetch={false} className={wordKey}>
                {t("received.latest")}
              </Link>
            )}
            {next === null ? null : (
              <Link
                href={`/accounting/received?skip=${next}`}
                prefetch={false}
                className={wordKey}
              >
                {t("received.older")}
              </Link>
            )}
          </nav>
        )}
      </div>
    </InsideAccounting>
  );
}

function Payment({ payment }: { payment: ReceivedPayment }) {
  const t = useTranslations("accounting");
  const { id, client, paidOn, amount, lines, receipt, undone, isImported } = payment;
  const numbers = lines.map(({ number }) => number).join(", ");

  return (
    <li
      className={cn(
        "border-hairline-soft relative grid grid-cols-[minmax(0,1fr)_fit-content(9.5rem)] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:py-2",
        columns,
        undone && "text-muted-foreground",
      )}
    >
      <p className="lg:order-1">
        {/* The whole row is pressed, and for a screen reader it is this link. */}
        <Link
          href={`/accounting/received/${id}`}
          prefetch={false}
          className="font-medium underline-offset-4 after:absolute after:inset-0 hover:underline lg:font-normal"
        >
          {client}
        </Link>
      </p>
      <p className={cn("text-right tabular-nums lg:order-4", undone && "line-through")}>
        {groupedMoney(amount)}
      </p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 tabular-nums max-lg:text-sm lg:order-none lg:col-start-auto lg:row-start-1">
        {paidOn === null ? t("received.noDay") : paperDate(paidOn)}
      </p>
      <p className="col-start-1 max-lg:text-sm lg:order-2 lg:col-start-auto">{numbers}</p>
      <p className="col-start-1 flex flex-wrap items-baseline gap-x-2 max-lg:text-sm lg:order-3 lg:col-start-auto">
        {receipt ? (
          <span>
            <span className="lg:sr-only">{t("receipt.title")} </span>
            {receipt.number}
          </span>
        ) : isImported ? (
          <Tag>{t("imported")}</Tag>
        ) : null}
        {undone ? <Tag isLate>{t("received.undone")}</Tag> : null}
      </p>
    </li>
  );
}

const columns = "gap-x-4 lg:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)_11rem_8rem]";
