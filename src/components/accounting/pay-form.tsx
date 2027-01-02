"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { payBillsAction } from "@/app/actions/bills";
import { Field } from "@/components/papers/form-parts";
import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { More } from "@/components/tax-invoice/po-lines";
import { useHeld } from "@/components/tax-invoice/use-held";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BillPaymentFormView } from "@/lib/accounting/load-bills";
import { differenceOf, less, sumOf } from "@/lib/accounting/money-in";
import { amountOf, settled, sharedOver, toPay } from "@/lib/accounting/money-out";
import type { PaymentFile } from "@/lib/accounting/save";
import type { BillProblem } from "@/lib/accounting/save-bills";
import { isCalendarDate } from "@/lib/calendar-date";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting, Tag } from "./accounting-parts";
import { AttachButton } from "./payment-files";

/**
 * **That bills of one supplier were paid**, one or several, whole or in part. Every amount here is the
 * money that went to the supplier. The tax held back goes along with it, and is never part of it.
 */
export function PayForm({ view }: { view: BillPaymentFormView }) {
  const t = useTranslations("accounting");
  const router = useRouter();
  const { supplier, open, today } = view;
  const { typed, isBack, change, forget, startAgain } = useHeld(view.heldAs, begunWith(view));
  const [refused, setRefused] = useState<BillProblem | "unanswered" | null>(null);
  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [isGone, setIsGone] = useState(false);
  const [sending, setSending] = useState(0);
  const [isSaving, startSaving] = useTransition();
  const form = useRef<HTMLDivElement>(null);

  const chosen = open.filter(({ id }) => typed.chosen.includes(id));
  const parts = chosen.map((bill) => {
    const part = typed.parts[bill.id];

    return { bill, money: part === undefined ? toPay(bill) : (amountOf(part) ?? null) };
  });
  const lines = parts.map(({ bill, money }) => settled(bill, money ?? nothing));
  const withheld = sumOf(lines.map((line) => line.withheld));
  const all = sumOf(parts.map(({ money }) => money ?? nothing));
  const money = typed.money === null ? all : (amountOf(typed.money) ?? null);
  const difference = differenceOf(all, money ?? nothing, nothing);
  const isCompared = chosen.length > 0 && money !== null;
  const isPartWrong = (part: string | null, bill: (typeof open)[number]) =>
    part === null || part === nothing || less(part, toPay(bill)) !== nothing;
  // Accepted is what was asked about. With any other bill or payment it is asked again.
  const copies = chosen.flatMap(({ id, number, paidBefore }) =>
    paidBefore.map((other) => ({ bill: id, number, other })),
  );
  const copiesAre = copies.map(({ bill, other }) => `${bill} ${other.paymentId}`).join(" ");
  const isSure = copies.length === 0 || typed.sure === copiesAre;

  const set = (fields: Partial<Typed>) => {
    setRefused(null);
    change(fields);
  };

  /** What somebody typed for a bill stands, as on a payment that came in. */
  const isByHand = (id: string) => typed.parts[id] !== undefined && !typed.sharedOut.includes(id);
  const byHand = parts.filter(({ bill }) => isByHand(bill.id));
  const shared = sharedOver(
    [
      ...byHand.map(({ bill, money }) => ({ ...bill, left: money ?? nothing, withheld: nothing })),
      ...chosen.filter(({ id }) => !isByHand(id)),
    ],
    money ?? nothing,
  );
  const mayLeaveRest =
    difference?.is === "short" &&
    money !== nothing &&
    parts.every(({ bill, money }) => !isPartWrong(money, bill)) &&
    byHand.every(({ bill, money }) => shared[bill.id] === money);

  /** Less was paid than the bills ask for, on purpose: the rest of them stays open. */
  function leaveTheRest() {
    set({
      money: groupedMoney(money ?? nothing),
      chosen: chosen.map(({ id }) => id).filter((id) => shared[id] !== nothing),
      parts: Object.fromEntries(
        chosen
          .filter((bill) => isByHand(bill.id) || (shared[bill.id] !== nothing && shared[bill.id] !== toPay(bill)))
          .map(({ id }) => [id, groupedMoney(shared[id])]),
      ),
      sharedOut: chosen.map(({ id }) => id).filter((id) => !isByHand(id)),
    });
  }

  /** What is in the way, the first thing first. The database asks all of it again. */
  function wrongNow(): BillProblem | null {
    if (chosen.length === 0) return "nothing_chosen";
    if (parts.some((part) => part.money !== null && less(part.money, toPay(part.bill)) !== nothing)) {
      return "too_much";
    }
    if (parts.some((part) => isPartWrong(part.money, part.bill)) || money === null) return "no_amount";
    if (!isDay(typed.paidOn)) return "no_date";
    if (typed.paidOn > today) return "date_ahead";
    if (difference !== null) return "not_equal";

    return isSure ? null : "paid_before";
  }

  function save() {
    const wrong = wrongNow();

    setIsShowingWrong(true);
    setRefused(wrong);

    if (wrong !== null || money === null) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );

      return;
    }

    // With the mark of this save. Where its answer is lost, the same one is sent again.
    change(typed);
    startSaving(async () => {
      const answer = await payBillsAction({
        request: typed.request,
        supplierId: supplier.id,
        paidOn: typed.paidOn,
        amount: money,
        withheld,
        lines,
        files: typed.files.map(({ path }) => path),
        sure: copies.map(({ bill, other }) => ({ bill, payment: other.paymentId })),
      }).catch(() => ({ error: "unanswered" as const }));

      if ("error" in answer) {
        setRefused(answer.error);

        return;
      }

      forget();
      setIsGone(true);
      router.push(`/accounting/bills/paid/${answer.id}${answer.wasSaved ? "?already" : ""}`);
    });
  }

  const isBusy = isSaving || isGone;

  return (
    <InsideAccounting of="moneyOut" here={t("pay.title")}>
      <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
        <div className={cn(column, "flex flex-1 flex-col gap-5 pb-5")}>
          <header>
            <h1 className="type-display">{t("pay.to", { supplier: supplier.name })}</h1>
            <p className="text-muted-foreground">
              {open.length === 0 ? t("pay.none") : `${t("pay.help")} ${t("pay.onlyKept")}`}
            </p>
          </header>
          {isBack ? (
            <div role="status" className="flex flex-wrap items-center gap-x-3">
              <p className="text-muted-foreground">{t("receive.back")}</p>
              <button
                type="button"
                className={wordKey}
                // A slip on its way would land on the payment that is begun instead.
                disabled={isBusy || sending > 0}
                onClick={() => {
                  // What was refused was about what stood there.
                  setRefused(null);
                  setIsShowingWrong(false);
                  startAgain(begunWith(view));
                }}
              >
                {t("receive.startAgain")}
              </button>
            </div>
          ) : null}

          {open.length === 0 ? null : (
            <>
              <ul aria-label={t("pay.bills")} className="border-hairline-soft -mt-2 border-b">
                {open.map((bill) => (
                  <li key={bill.id} className="border-hairline-soft border-b last:border-b-0">
                    <label className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_fit-content(9.5rem)] items-center gap-3 py-2 lg:min-h-10 lg:py-1.5">
                      <input
                        type="checkbox"
                        checked={typed.chosen.includes(bill.id)}
                        onChange={({ target: { checked } }) => {
                          const others = typed.chosen.filter((id) => id !== bill.id);

                          set({ chosen: checked ? [...others, bill.id] : others });
                        }}
                        className="accent-primary size-5 lg:size-4"
                      />
                      <span className="flex flex-wrap items-baseline gap-x-2.5">
                        <span className="font-medium">{bill.number}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {bill.dueOn === null
                            ? t("bills.noDue")
                            : t("receive.due", { date: paperDate(bill.dueOn) })}
                        </span>
                        {bill.hasTaxInvoice ? null : <Tag>{t("bills.noTaxInvoice")}</Tag>}
                      </span>
                      <span className="text-right tabular-nums">
                        {groupedMoney(toPay(bill))}
                        {bill.withheld === nothing ? null : (
                          <span className="text-muted-foreground block text-xs">
                            {t("bills.withheld", { amount: groupedMoney(bill.withheld) })}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>

              {copies.length === 0 ? null : (
                <div role="alert" className="flex flex-col gap-1">
                  {copies.map(({ bill, number, other }) => (
                    <div key={`${bill} ${other.id}`} className="flex flex-wrap items-center gap-x-4">
                      <p className="text-destructive">
                        {t("pay.copy", {
                          number,
                          other: other.number,
                          date: paperDate(other.paidOn),
                        })}
                      </p>
                      <Link
                        href={`/accounting/bills/${other.id}`}
                        prefetch={false}
                        target="_blank"
                        className={wordKey}
                      >
                        {t("pay.seeCopy", { other: other.number })}
                      </Link>
                    </div>
                  ))}
                  <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
                    <input
                      type="checkbox"
                      checked={isSure}
                      aria-invalid={(isShowingWrong && !isSure) || undefined}
                      onChange={({ target: { checked } }) =>
                        set({ sure: checked ? copiesAre : null })
                      }
                      className="accent-primary size-5 lg:size-4"
                    />
                    {t("pay.sure")}
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
                <Field id="paid-on" label={t("pay.paidOn")}>
                  <Input
                    id="paid-on"
                    type="date"
                    value={typed.paidOn}
                    min="1990-01-01"
                    max={today}
                    aria-invalid={
                      (isShowingWrong && (!isDay(typed.paidOn) || typed.paidOn > today)) ||
                      undefined
                    }
                    onChange={(event) => set({ paidOn: event.target.value })}
                  />
                </Field>
                <Field id="money" label={t("pay.money")}>
                  <Input
                    id="money"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={20}
                    value={typed.money ?? groupedMoney(money ?? nothing)}
                    aria-invalid={money === null || undefined}
                    aria-describedby={isCompared ? "money-is" : undefined}
                    className="tabular-nums"
                    onChange={(event) => set({ money: event.target.value })}
                  />
                </Field>
              </div>

              <div className="-mt-2">
                {!isCompared ? null : difference === null ? (
                  <p id="money-is" role="status" className="flex items-center gap-2.5">
                    <CircleCheck
                      aria-hidden
                      className="text-money-green size-5 shrink-0 lg:size-4"
                    />
                    {t("pay.right")}
                  </p>
                ) : (
                  <>
                    <p id="money-is" role="status" className="text-destructive font-medium">
                      {t(`pay.${difference.is}`, { by: groupedMoney(difference.by) })}
                    </p>
                    {mayLeaveRest ? (
                      <button type="button" className={wordKey} onClick={leaveTheRest}>
                        {t("pay.leaveRest")}
                      </button>
                    ) : null}
                  </>
                )}
                {withheld === nothing ? null : (
                  <p className="text-muted-foreground">
                    {t("pay.withheld", { amount: groupedMoney(withheld) })}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <AttachButton
                  kind="slip"
                  isOff={isBusy}
                  onSending={(by) => setSending((now) => now + by)}
                  onLanded={(file) => change((now) => ({ files: [...now.files, file] }))}
                />
                {typed.files.length === 0 ? null : (
                  <ul>
                    {typed.files.map(({ path }) => (
                      <li key={path} className="flex flex-wrap items-center gap-x-4">
                        {t("file.attached.slip")}
                        <button
                          type="button"
                          className={wordKey}
                          disabled={isBusy}
                          onClick={() =>
                            set({ files: typed.files.filter((file) => file.path !== path) })
                          }
                        >
                          {t("file.remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {chosen.length === 0 ? null : (
                <More inside={t("pay.more")}>
                  <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
                    {parts.map(({ bill, money }) => (
                      <Field
                        key={bill.id}
                        id={`part-${bill.id}`}
                        label={t("pay.partOf", { number: bill.number })}
                      >
                        <Input
                          id={`part-${bill.id}`}
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={20}
                          value={typed.parts[bill.id] ?? groupedMoney(toPay(bill))}
                          aria-invalid={isPartWrong(money, bill) || undefined}
                          className="tabular-nums"
                          onChange={(event) =>
                            set({
                              parts: { ...typed.parts, [bill.id]: event.target.value },
                              sharedOut: typed.sharedOut.filter((id) => id !== bill.id),
                            })
                          }
                        />
                      </Field>
                    ))}
                    <p className="text-muted-foreground col-span-2 -mt-2 text-sm">
                      {t("pay.partHelp")}
                    </p>
                  </div>
                </More>
              )}
            </>
          )}
        </div>

        {open.length === 0 ? null : (
          <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
            <div
              className={cn(
                column,
                "flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
              )}
            >
              <p className="flex justify-between gap-x-2 lg:justify-start">
                {t("pay.money")}
                <b className="font-semibold tabular-nums">
                  {t("baht", { amount: groupedMoney(money ?? nothing) })}
                </b>
              </p>
              {/* A file that lands after the save would belong to no payment. */}
              <Button focusableWhenDisabled disabled={isBusy || sending > 0} onClick={save}>
                {t(isBusy ? "receive.saving" : sending > 0 ? "file.sending" : "pay.save")}
              </Button>
              {refused === null ? null : (
                <p role="alert" className="text-destructive w-full text-sm">
                  {t(`bills.problem.${refused}`)}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </InsideAccounting>
  );
}

const nothing = "0.00";

/** A day that somebody could mean, as the database has it. */
const isDay = (day: string) => isCalendarDate(day) && day >= "1990";

/** What is held in the browser until it is saved. */
type Typed = {
  request: string;
  chosen: string[];
  paidOn: string;
  /** Null for as long as it follows the bills. */
  money: string | null;
  /** What is paid of a bill, where it is not all that is left. */
  parts: Record<string, string>;
  /** The bills whose part the page worked out. It may do so again, and not where somebody typed. */
  sharedOut: string[];
  files: PaymentFile[];
  /** The bills that look like paid ones, each with that payment, as somebody looked at them. */
  sure: string | null;
};

const begunWith = ({ request, chosen, today }: BillPaymentFormView): Typed => ({
  request,
  chosen: chosen === null ? [] : [chosen],
  paidOn: today,
  money: null,
  parts: {},
  sharedOut: [],
  files: [],
  sure: null,
});
