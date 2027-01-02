"use client";

import { useTranslations } from "next-intl";

import type { ReceivedView } from "@/lib/accounting/load";

import { InsideAccounting, Tag } from "./accounting-parts";
import { PaymentList } from "./payment-list";

/** **What was received**, the last first. One that was undone keeps its place, and so its receipt. */
export function ReceivedScreen({ view: { payments, skipped, next } }: { view: ReceivedView }) {
  const t = useTranslations("accounting");

  return (
    <InsideAccounting here={t("received.title")}>
      <PaymentList
        at="/accounting/received"
        title={t("received.title")}
        none={t("received.none")}
        says={{
          day: t("receive.paidOn"),
          who: t("open.client"),
          numbers: t("received.for"),
          aside: t("receipt.title"),
          money: t("received.money"),
        }}
        payments={payments.map((payment) => ({
          id: payment.id,
          who: payment.client,
          paidOn: payment.paidOn,
          money: payment.amount,
          numbers: payment.lines.map(({ number }) => number),
          isUndone: payment.undone !== null,
          aside: payment.receipt ? (
            <span>
              <span className="lg:sr-only">{t("receipt.title")} </span>
              {payment.receipt.number}
            </span>
          ) : payment.isImported ? (
            <Tag>{t("imported")}</Tag>
          ) : null,
        }))}
        skipped={skipped}
        next={next}
      />
    </InsideAccounting>
  );
}
