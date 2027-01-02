"use client";

import { useTranslations } from "next-intl";

import { undoBillPaymentAction } from "@/app/actions/bills";
import { Fact } from "@/components/papers/form-parts";
import { column } from "@/components/tax-invoice/invoice-parts";
import type { BillPayment, BillsPaidView } from "@/lib/accounting/load-bills";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { MonthSent, type SentMonths } from "./month-sent";
import { PaymentList } from "./payment-list";
import { PaidLines, PaymentPapers, UndoPayment } from "./payment-screen";

/** **What was paid to suppliers**, as it was saved here. The app itself pays nothing. */
export function BillsPaidScreen({ view: { payments, skipped, next } }: { view: BillsPaidView }) {
  const t = useTranslations("accounting");

  return (
    <InsideAccounting of="moneyOut" here={t("bills.paidList")}>
      <PaymentList
        at="/accounting/bills/paid"
        title={t("bills.paidList")}
        none={t("paid.none")}
        says={{
          day: t("pay.paidOn"),
          who: t("bills.supplier"),
          numbers: t("paid.for"),
          aside: "",
          money: t("paid.money"),
        }}
        payments={payments.map((payment) => ({
          id: payment.id,
          who: payment.supplier,
          paidOn: payment.paidOn,
          money: payment.amount,
          numbers: payment.lines.map(({ number }) => number),
          isUndone: payment.undone !== null,
        }))}
        skipped={skipped}
        next={next}
      />
    </InsideAccounting>
  );
}

/** One payment as it was saved. Nothing of it can be changed, only undone. */
export function BillPaymentScreen({
  payment,
  sent = {},
  isOld,
}: {
  payment: BillPayment;
  sent?: SentMonths;
  isOld: boolean;
}) {
  const t = useTranslations("accounting");
  const { id, undone, withheld } = payment;
  const title = t("paid.to", { supplier: payment.supplier });

  return (
    <InsideAccounting of="moneyOut" here={title}>
      <div className={cn(column, "flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5")}>
        <header>
          <h1 className="type-display">{title}</h1>
          {undone ? (
            <p role="status" className="text-destructive">
              {t("payment.undoneOn", { date: paperDate(undone.on), why: undone.why })}
            </p>
          ) : isOld ? (
            <p role="status">{t("paid.already")}</p>
          ) : (
            <p className="text-muted-foreground">{t("payment.kept")}</p>
          )}
          {undone ? null : <MonthSent sent={sent} days={[payment.paidOn]} />}
        </header>
        <dl className="grid gap-x-10 gap-y-1 lg:flex lg:flex-wrap">
          <Fact label={t("pay.paidOn")}>{paperDate(payment.paidOn)}</Fact>
          <Fact label={t("pay.money")}>
            <span className="tabular-nums">
              {t("baht", { amount: groupedMoney(payment.amount) })}
            </span>
          </Fact>
          {withheld === "0.00" ? null : (
            <Fact label={t("bill.heldBack")}>
              <span className="tabular-nums">{t("baht", { amount: groupedMoney(withheld) })}</span>
            </Fact>
          )}
        </dl>
        <PaidLines
          title={t("paid.for")}
          lines={payment.lines.map(({ id, number, money }) => ({
            id, number, amount: money, href: `/accounting/bills/${id}`,
          }))}
        />
        <PaymentPapers
          title={t("paid.papers")}
          at={`/accounting/bills/paid/${id}`}
          payment={payment}
          kinds={["slip"]}
        />
        {undone ? null : (
          <UndoPayment
            paymentId={id}
            action={undoBillPaymentAction}
            press={t("paid.undo")}
            ask={t("paid.undoAsk")}
            says={[t("paid.undoSays")]}
            yes={t("paid.undoYes")}
            explain={(problem) => t(`bills.problem.${problem}`)}
          />
        )}
      </div>
    </InsideAccounting>
  );
}
