"use client";

import { Circle, CircleAlert, CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { wordKey } from "@/components/tax-invoice/invoice-parts";
import type { BillCompany, TypedBill, WorkedOut } from "@/lib/accounting/money-out";
import { groupedMoney } from "@/lib/papers/figures";
import { cn } from "@/lib/utils";

/**
 * **The three checks of a bill**: that its amounts add up, that it names the company, and that it asks
 * what the order said. One that fails says what differs, and holds nothing up.
 */
export function BillChecks({
  typed,
  worked: { sums, buyer, order },
  company,
  onPart,
  onOurs,
}: {
  typed: TypedBill;
  worked: WorkedOut;
  company: BillCompany;
  /** The VAT is on a part of the amount. Null where that is said already. */
  onPart: (() => void) | null;
  /** Somebody looked, and the bill names the company. */
  onOurs: () => void;
}) {
  const t = useTranslations("accounting.bill.checks");

  return (
    <ul aria-label={t("title")} className="flex flex-col gap-2 lg:gap-1.5">
      {sums.is === "total" ? (
        <Check is="wrong">
          {t("sums.total", { worked: groupedMoney(sums.worked), by: groupedMoney(sums.by) })}
        </Check>
      ) : sums.is === "vat" ? (
        <Check is="wrong">
          {t("sums.vat", {
            rate: sums.rate / 100,
            base: groupedMoney(sums.base),
            worked: groupedMoney(sums.worked),
          })}
          {onPart ? (
            <button type="button" className={`${wordKey} text-foreground lg:-my-1`} onClick={onPart}>
              {t("sums.onPart")}
            </button>
          ) : null}
        </Check>
      ) : sums.is === "base" ? (
        <Check is="wrong">{t("sums.base")}</Check>
      ) : sums.is === "right" ? (
        <Check is="right">
          {sums.rate === null ? t("sums.noVat") : t("sums.right", { rate: sums.rate / 100 })}
        </Check>
      ) : (
        <Check is="open">{t("sums.open")}</Check>
      )}

      {buyer.is === "wrong" ? (
        <Check is="wrong">
          {buyer.name ? <span>{t("buyer.name", { said: typed.buyerName })}</span> : null}{" "}
          {buyer.taxNumber ? (
            <span>
              {t("buyer.taxNumber", { said: typed.buyerTaxNumber, own: company.taxNumber })}
            </span>
          ) : null}
        </Check>
      ) : buyer.is === "open" ? (
        <Check is="open">
          {t("buyer.open", {
            name: company.names.find((name) => name !== "") ?? "",
            number: company.taxNumber,
          })}
          <button type="button" className={`${wordKey} text-foreground lg:-my-1`} onClick={onOurs}>
            {t("buyer.yes")}
          </button>
        </Check>
      ) : (
        <Check is={buyer.is === "right" ? "right" : "open"}>{t(`buyer.${buyer.is}`)}</Check>
      )}

      {order.is === "wrong" ? (
        <Check is="wrong">
          {t("order.wrong", {
            number: order.number,
            total: groupedMoney(order.total),
            by: groupedMoney(order.by),
          })}
        </Check>
      ) : order.is === "right" ? (
        <Check is="right">{t("order.right", { number: order.number })}</Check>
      ) : (
        <Check is="open">{t("order.open")}</Check>
      )}
    </ul>
  );
}

const icons = {
  right: <CircleCheck aria-hidden className="text-money-green size-5 shrink-0 lg:size-4" />,
  wrong: <CircleAlert aria-hidden className="text-destructive size-5 shrink-0 lg:size-4" />,
  open: <Circle aria-hidden className="text-icon size-5 shrink-0 lg:size-4" />,
};

function Check({ is, children }: { is: keyof typeof icons; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="flex h-6 items-center lg:h-5">{icons[is]}</span>
      <div
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-3",
          is === "wrong" && "text-destructive",
          is === "open" && "text-muted-foreground",
        )}
      >
        {children}
      </div>
    </li>
  );
}
