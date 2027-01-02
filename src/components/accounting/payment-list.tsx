"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { Tag } from "./accounting-parts";

/** One payment, in or out, as it stands in its list. */
export type ListedPayment = {
  id: string;
  /** Who paid, or was paid. */
  who: string;
  paidOn: string | null;
  money: string;
  numbers: string[];
  isUndone: boolean;
  /** What else is said of it. */
  aside?: ReactNode;
};

/** **The payments of one side**, the last first. One that was undone keeps its place. */
export function PaymentList({
  at,
  title,
  none,
  says,
  payments,
  skipped,
  next,
}: {
  /** The page of the list. Each payment has its own under it. */
  at: "/accounting/received" | "/accounting/bills/paid";
  title: string;
  none: string;
  says: { day: string; who: string; numbers: string; aside: string; money: string };
  payments: ListedPayment[];
  skipped: number;
  next: number | null;
}) {
  const t = useTranslations("accounting.received");

  return (
    <div className={cn(column, "flex flex-col gap-4 py-4 wrap-anywhere lg:py-5")}>
      <h1 className="type-display">{title}</h1>
      {payments.length === 0 ? (
        <p className="text-muted-foreground">{none}</p>
      ) : (
        <div>
          <div
            aria-hidden
            className={cn(
              "text-ink-faint border-hairline-soft hidden border-b pb-1.5 text-xs lg:grid",
              columns,
            )}
          >
            <span>{says.day}</span>
            <span>{says.who}</span>
            <span>{says.numbers}</span>
            <span>{says.aside}</span>
            <span className="text-right">{says.money}</span>
          </div>
          <ul>
            {payments.map((payment) => (
              <Payment key={payment.id} at={at} payment={payment} />
            ))}
          </ul>
        </div>
      )}
      {skipped === 0 && next === null ? null : (
        <nav aria-label={t("pages")} className="flex gap-6">
          {skipped === 0 ? null : (
            <Link href={at} prefetch={false} className={wordKey}>
              {t("latest")}
            </Link>
          )}
          {next === null ? null : (
            <Link href={`${at}?skip=${next}`} prefetch={false} className={wordKey}>
              {t("older")}
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

function Payment({ at, payment }: { at: string; payment: ListedPayment }) {
  const t = useTranslations("accounting.received");
  const { id, who, paidOn, money, numbers, isUndone, aside } = payment;

  return (
    <li
      className={cn(
        "border-hairline-soft relative grid grid-cols-[minmax(0,1fr)_fit-content(9.5rem)] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:py-2",
        columns,
        isUndone && "text-muted-foreground",
      )}
    >
      <p className="lg:order-1">
        {/* The whole row is pressed, and for a screen reader it is this link. */}
        <Link
          href={`${at}/${id}`}
          prefetch={false}
          className="font-medium underline-offset-4 after:absolute after:inset-0 hover:underline lg:font-normal"
        >
          {who}
        </Link>
      </p>
      <p className={cn("text-right tabular-nums lg:order-4", isUndone && "line-through")}>
        {groupedMoney(money)}
      </p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 tabular-nums max-lg:text-sm lg:order-none lg:col-start-auto lg:row-start-1">
        {paidOn === null ? t("noDay") : paperDate(paidOn)}
      </p>
      <p className="col-start-1 max-lg:text-sm lg:order-2 lg:col-start-auto">{numbers.join(", ")}</p>
      <p className="col-start-1 flex flex-wrap items-baseline gap-x-2 max-lg:text-sm lg:order-3 lg:col-start-auto">
        {aside}
        {isUndone ? <Tag isLate>{t("undone")}</Tag> : null}
      </p>
    </li>
  );
}

const columns = "gap-x-4 lg:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)_11rem_8rem]";
