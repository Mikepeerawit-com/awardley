"use client";

import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Field } from "@/components/papers/form-parts";
import { Input } from "@/components/ui/input";
import type { TotalCheck } from "@/lib/invoices/po-form";
import { groupedMoney } from "@/lib/papers/figures";

/**
 * **The last total on the client's PO, which a person types.** It is never filled in, and what the
 * lines come to is not said beside it before somebody has typed something and left the box, so that
 * nobody copies that. Then it says that both are the same, or what each of them is.
 */
export function PoTotal({
  typed,
  check,
  isTold,
  onTold,
  onChange,
}: {
  typed: string;
  /** Null where what is typed is no amount. */
  check: TotalCheck | null;
  /** Whether it is time to say how it compares. */
  isTold: boolean;
  onTold: (isTold: boolean) => void;
  onChange: (typed: string) => void;
}) {
  const t = useTranslations("taxInvoices");
  const isRight = check !== null && check.said === check.worked;

  return (
    <div className="flex w-full flex-col gap-2 lg:order-first lg:flex-row lg:items-center lg:gap-4">
      <div className="lg:w-80 lg:shrink-0">
        <Field id="po-total" label={t("po.poTotal")}>
          <Input
            id="po-total"
            inputMode="decimal"
            autoComplete="off"
            maxLength={30}
            value={typed}
            aria-describedby="po-total-said"
            aria-invalid={(isTold && !isRight) || undefined}
            className="text-right tabular-nums"
            onFocus={() => {
              if (typed.trim() === "") onTold(false);
            }}
            onBlur={() => onTold(true)}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      </div>
      <p
        id="po-total-said"
        role="status"
        className={
          isRight
            ? "flex items-center gap-2.5"
            : isTold
              ? "text-destructive text-sm"
              : "text-muted-foreground text-sm"
        }
      >
        {!isTold ? (
          t("po.poTotalHelp")
        ) : check === null ? (
          t("problem.no_total")
        ) : isRight ? (
          <>
            <CircleCheck aria-hidden className="text-money-green size-5 shrink-0 lg:size-4" />
            {t("po.poTotalRight")}
          </>
        ) : (
          t("po.poTotalWrong", {
            worked: groupedMoney(check.worked),
            said: groupedMoney(check.said),
            apart: groupedMoney(check.apart),
          })
        )}
      </p>
    </div>
  );
}
