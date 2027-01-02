"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Fact } from "@/components/papers/form-parts";
import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { branchInWords } from "@/lib/accounting/branch";
import type { BillFormView, SavedBill } from "@/lib/accounting/load-bills";
import { amountOf, claimsFrom, monthAfter, workedOut } from "@/lib/accounting/money-out";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting, Tag } from "./accounting-parts";
import { BillForm, monthIn } from "./bill-form";
import { BillLinks, BillPaper } from "./bill-paper";
import { TaxInvoiceOfBill } from "./late-tax-invoice";
import { MonthSent, type SentMonths } from "./month-sent";

/** A saved bill: to be put right while nothing is paid on it, and only to be read after that. */
export function BillScreen({
  view,
  bill,
  sent = {},
  isOld = false,
}: {
  view: BillFormView;
  bill: SavedBill;
  sent?: SentMonths;
  isOld?: boolean;
}) {
  const { begun } = view;
  const isSent = (
    <MonthSent
      sent={sent}
      days={[
        begun.billedOn,
        begun.claims ? monthAfter(claimsFrom(begun), begun.claimLater) : null,
      ]}
    />
  );

  return bill.cancelled || bill.payments.some(({ isUndone }) => !isUndone) ? (
    <Settled view={view} bill={bill} />
  ) : (
    <BillForm view={view} isOld={isOld} notice={isSent}>
      <TaxInvoiceOfBill view={view} bill={bill} />
      <Payments bill={bill} />
    </BillForm>
  );
}

function Settled({ view, bill }: { view: BillFormView; bill: SavedBill }) {
  const t = useTranslations("accounting.bill");
  const words = useTranslations("accounting");
  const { begun, files } = view;
  const { held, rate } = workedOut(begun, view);
  const title = t("named", { number: bill.number });
  const baht = (typed: string) => {
    const amount = amountOf(typed);

    return amount ? (
      <span className="tabular-nums">{words("baht", { amount: groupedMoney(amount) })}</span>
    ) : (
      "–"
    );
  };

  return (
    <InsideAccounting of="moneyOut" here={title}>
      <div
        className={cn(
          "flex flex-1 flex-col",
          files.length > 0 && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]",
        )}
      >
        <div className={cn(column, "flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5")}>
          <header>
            <h1 className="type-display">{title}</h1>
            {bill.cancelled ? (
              <p role="status" className="text-destructive">
                {t("cancelledOn", {
                  date: paperDate(bill.cancelled.on),
                  why: bill.cancelled.why,
                })}
              </p>
            ) : (
              <p className="text-muted-foreground">
                {bill.toPay === null || bill.toPay === "0.00"
                  ? t("paidWhole")
                  : t("paidPart", { left: groupedMoney(bill.toPay) })}
              </p>
            )}
          </header>
          <BillLinks files={files} />
          <Facts>
            <Fact label={t("supplier.label")}>
              {bill.supplier}
              {begun.branch === "" ? null : ` (${branchInWords(begun.branch)})`}
            </Fact>
            <Fact label={t("billedOn")}>{paperDate(begun.billedOn)}</Fact>
            <Fact label={t("dueOn")}>
              {begun.dueOn === "" ? words("bills.noDue") : paperDate(begun.dueOn)}
            </Fact>
            <Fact label={t("beforeVat")}>{baht(begun.beforeVat)}</Fact>
            {begun.vatBase === null ? null : (
              <Fact label={t("vatBase")}>{baht(begun.vatBase)}</Fact>
            )}
            <Fact label={t("vat")}>{baht(begun.vat)}</Fact>
            <Fact label={t("total")}>{baht(begun.total)}</Fact>
            <Fact label={t("kind")}>{t(`kinds.${begun.kind}`)}</Fact>
            <Fact label={t("heldBack")}>
              {rate === "none" ? (
                t("notHeld")
              ) : (
                <>
                  {Number(rate) / 100}% · {baht(held ?? "")}
                </>
              )}
            </Fact>
            <Fact label={t("taxInvoice")}>{t(`taxInvoices.${begun.taxInvoice}`)}</Fact>
            <Fact label={t("claim")}>
              {begun.claims
                ? t("claimed", { month: monthIn(monthAfter(claimsFrom(begun), begun.claimLater)) })
                : t("notClaimed")}
            </Fact>
            {bill.orderNumber === null ? null : (
              <Fact label={t("order")}>{bill.orderNumber}</Fact>
            )}
            {begun.special === "" ? null : (
              <Fact label={t("special")}>{t(`specials.${begun.special}`)}</Fact>
            )}
            {begun.note === "" ? null : (
              <Fact label={t("note")}>
                <span className="whitespace-pre-line">{begun.note}</span>
              </Fact>
            )}
          </Facts>
          <TaxInvoiceOfBill view={view} bill={bill} />
          <Payments bill={bill} />
        </div>
        {files.length === 0 ? null : <BillPaper files={files} />}
      </div>
    </InsideAccounting>
  );
}

const Facts = ({ children }: { children: ReactNode }) => (
  <dl className="grid gap-x-10 gap-y-1 lg:grid-cols-3 lg:gap-y-3">{children}</dl>
);

/** Every payment of it, those that were undone too. */
function Payments({ bill: { payments } }: { bill: SavedBill }) {
  const t = useTranslations("accounting");

  return payments.length === 0 ? null : (
    <section aria-labelledby="bill-payments" className="border-hairline-soft border-t pt-4">
      <h2 id="bill-payments" className="font-medium">
        {t("bill.payments")}
      </h2>
      <ul>
        {payments.map(({ id, paidOn, amount, isUndone }) => (
          <li
            key={id}
            className="border-hairline-soft flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-b tabular-nums last:border-b-0 lg:min-h-9"
          >
            <span className="flex flex-wrap items-center gap-x-2">
              <Link
                href={`/accounting/bills/paid/${id}`}
                prefetch={false}
                className={wordKey}
              >
                {paperDate(paidOn)}
              </Link>
              {isUndone ? <Tag isLate>{t("received.undone")}</Tag> : null}
            </span>
            <span className={isUndone ? "text-muted-foreground line-through" : undefined}>
              {groupedMoney(amount)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
