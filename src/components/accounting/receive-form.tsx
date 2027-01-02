"use client";

import { CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { offeredReceiptNumberAction, savePaymentAction } from "@/app/actions/accounting";
import { CompanyMissing, Field, isCompanyKnown } from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { column, Either, Halves, wordKey } from "@/components/tax-invoice/invoice-parts";
import { More } from "@/components/tax-invoice/po-lines";
import { useHeld } from "@/components/tax-invoice/use-held";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PaymentFormView } from "@/lib/accounting/load";
import { differenceOf, heldBack, less, paidInPart, ratesOn, sumOf } from "@/lib/accounting/money-in";
import { paymentFileKinds } from "@/lib/accounting/payment-file";
import { receiptOf, receiptPaper } from "@/lib/accounting/receipt-paper";
import type { AccountingProblem, PaymentFile } from "@/lib/accounting/save";
import { isCalendarDate } from "@/lib/calendar-date";
import { groupedMoney, parseMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting, Tag } from "./accounting-parts";
import { AttachButton } from "./payment-files";

/**
 * **Money that one client paid**, for one invoice or several, and beside it the receipt they get.
 * The money follows the invoices that are ticked until somebody types what reached the bank.
 */
export function ReceiveForm({ view }: { view: PaymentFormView }) {
  const t = useTranslations("accounting");
  const router = useRouter();
  const { client, company, open, today } = view;
  const { typed, isBack, change, forget, startAgain } = useHeld(view.heldAs, begunWith(view));
  const [offered, setOffered] = useState(view.offeredNumber);
  const [refused, setRefused] = useState<AccountingProblem | "unanswered" | null>(null);
  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [isSeen, setIsSeen] = useState(false);
  const [isGone, setIsGone] = useState(false);
  const [sending, setSending] = useState(0);
  const [isSaving, startSaving] = useTransition();
  const form = useRef<HTMLDivElement>(null);

  const rates = ratesOn(view.rates, typed.paidOn || today);
  const choice =
    typed.rate === "none" || rates.includes(Number(typed.rate)) ? typed.rate : "other";
  const chosen = open.filter(({ id }) => typed.chosen.includes(id));
  const parts = chosen.map((invoice) => {
    const part = typed.parts[invoice.id];

    return { invoice, amount: part === undefined ? invoice.left : amountIn(part) };
  });
  const read = parts.map((part) => ({ ...part, amount: part.amount ?? nothing }));
  const toPay = sumOf(read.map(({ amount }) => amount));
  const worked = choice === "none" || choice === "other" ? null : heldBack(read, Number(choice));
  const held =
    choice === "none" ? nothing : typed.held === null ? worked : amountIn(typed.held);
  const money = typed.money === null ? less(toPay, held ?? nothing) : amountIn(typed.money);
  const difference = differenceOf(toPay, money ?? nothing, held ?? nothing);
  const isCompared = chosen.length > 0 && money !== null && held !== null;
  const isPartWrong = parts.some(
    ({ invoice, amount }) => amount === null || amount === nothing || isMore(amount, invoice.left),
  );

  const hasImported = chosen.some(({ isImported }) => isImported);
  const mayHaveReceipt = !hasImported && isCompanyKnown(company);
  const withReceipt = typed.withReceipt && mayHaveReceipt;
  const paper = receiptPaper(
    receiptOf(read, { receivedOn: typed.paidOn, withheld: held ?? nothing, client, company }),
    offered || null,
  );

  const set = (fields: Partial<Typed>) => {
    setRefused(null);
    change(fields);
  };

  function choose(id: string, isChosen: boolean) {
    const others = typed.chosen.filter((other) => other !== id);

    set({ chosen: isChosen ? [...others, id] : others });
  }

  function setDay(paidOn: string) {
    set({ paidOn });

    // Only to show it. The number is given when the payment is saved.
    if (isDay(paidOn)) offeredReceiptNumberAction(paidOn).then(setOffered, () => undefined);
  }

  /** What somebody typed for an invoice stands. What is missing comes off the others. */
  const isByHand = (id: string) => typed.parts[id] !== undefined && !typed.sharedOut.includes(id);
  const shared = paidInPart(
    [
      ...read
        .filter(({ invoice }) => isByHand(invoice.id))
        .map(({ invoice, amount }) => ({ ...invoice, left: amount })),
      ...chosen.filter(({ id }) => !isByHand(id)),
    ],
    money ?? nothing,
    typed.held === null && worked !== null ? { rate: Number(choice) } : { amount: held ?? nothing },
  );
  const mayLeaveRest =
    difference?.is === "short" &&
    money !== nothing &&
    !isPartWrong &&
    read.every(({ invoice: { id }, amount }) => !isByHand(id) || shared[id] === amount);

  /** What came is less than the invoices on purpose: the rest of them stays open. */
  function leaveTheRest() {
    set({
      money: groupedMoney(money ?? nothing),
      chosen: chosen.map(({ id }) => id).filter((id) => shared[id] !== nothing),
      parts: Object.fromEntries(
        chosen
          .filter(({ id, left }) => isByHand(id) || (shared[id] !== nothing && shared[id] !== left))
          .map(({ id }) => [id, groupedMoney(shared[id])]),
      ),
      sharedOut: chosen.map(({ id }) => id).filter((id) => !isByHand(id)),
    });
  }

  /** What is in the way, the first thing first. The database asks all of it again. */
  function wrongNow(): AccountingProblem | null {
    if (chosen.length === 0) return "nothing_chosen";
    if (isPartWrong) {
      return parts.some(({ invoice, amount }) => amount !== null && isMore(amount, invoice.left))
        ? "too_much"
        : "no_amount";
    }
    if (!isDay(typed.paidOn)) return "no_date";
    if (typed.paidOn > today) return "date_ahead";
    if (money === null || held === null) return "no_amount";

    return difference === null ? null : "not_equal";
  }

  function save() {
    const wrong = wrongNow();

    setIsShowingWrong(true);
    setRefused(wrong);

    if (wrong !== null || money === null || held === null) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );

      return;
    }

    // With the mark of this save. Where its answer is lost, the same one is sent again.
    change(typed);
    startSaving(async () => {
      const answer = await savePaymentAction({
        request: typed.request,
        shown: view.mark,
        clientId: client.id,
        paidOn: typed.paidOn,
        amount: money,
        withheld: held,
        lines: read.map(({ invoice, amount }) => ({ id: invoice.id, amount })),
        files: typed.files,
        withReceipt,
      }).catch(() => ({ error: "unanswered" as const }));

      if ("error" in answer) {
        setRefused(answer.error);

        return;
      }

      forget();
      setIsGone(true);
      router.push(`/accounting/received/${answer.id}${answer.wasSaved ? "?already" : ""}`);
    });
  }

  const isBusy = isSaving || isGone;
  const page = t("receipt.page");

  return (
    <InsideAccounting here={t("receive.title")}>
      <div
        className={cn(
          "flex flex-1 flex-col",
          withReceipt && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]",
        )}
      >
        <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
          <div className={cn(column, "flex flex-1 flex-col gap-5 pb-5")}>
            <header>
              <h1 className="type-display">
                <span className="lg:hidden">{t("receive.title")}</span>
                <span className="hidden lg:inline">{t("receive.from", { client: client.name })}</span>
              </h1>
              <p className="text-muted-foreground">
                {t(open.length === 0 ? "receive.none" : "receive.help")}
              </p>
              <p className="mt-3 font-medium lg:hidden">{client.name}</p>
            </header>
            {isBack ? (
              <div role="status" className="flex flex-wrap items-center gap-x-3">
                <p className="text-muted-foreground">{t("receive.back")}</p>
                <button
                  type="button"
                  className={wordKey}
                  // A file on its way would land on the payment that is begun instead.
                  disabled={isBusy || sending > 0}
                  onClick={() => startAgain(begunWith(view))}
                >
                  {t("receive.startAgain")}
                </button>
              </div>
            ) : null}

            {open.length === 0 ? null : (
              <>
                <ul
                  aria-label={t("receive.invoices")}
                  className="border-hairline-soft -mt-2 border-b"
                >
                  {open.map((invoice) => (
                    <li
                      key={invoice.id}
                      className="border-hairline-soft border-b last:border-b-0"
                    >
                      <label className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2 lg:min-h-10 lg:py-1.5">
                        <input
                          type="checkbox"
                          checked={typed.chosen.includes(invoice.id)}
                          onChange={(event) => choose(invoice.id, event.target.checked)}
                          className="accent-primary size-5 lg:size-4"
                        />
                        <span className="flex flex-wrap items-baseline gap-x-2.5">
                          <span className="font-medium">{invoice.number}</span>
                          <span className="text-muted-foreground tabular-nums">
                            {t("receive.due", { date: paperDate(invoice.dueOn) })}
                          </span>
                          {invoice.isImported ? <Tag>{t("imported")}</Tag> : null}
                        </span>
                        <span className="text-right tabular-nums">{groupedMoney(invoice.left)}</span>
                      </label>
                    </li>
                  ))}
                </ul>

                <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
                  <Field id="paid-on" label={t("receive.paidOn")}>
                    <Input
                      id="paid-on"
                      type="date"
                      value={typed.paidOn}
                      min="1990-01-01"
                      max={today}
                      aria-invalid={
                        (isShowingWrong &&
                          (!isDay(typed.paidOn) || typed.paidOn > today)) ||
                        undefined
                      }
                      onChange={(event) => setDay(event.target.value)}
                    />
                  </Field>
                  <Field id="money" label={t("receive.money")}>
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
                  <div className="max-lg:col-span-2">
                    <Halves
                      id="held-back"
                      label={t("receive.heldBack")}
                      choices={[
                        { value: "none", label: t("receive.notHeld") },
                        ...rates.map((rate) => ({ value: String(rate), label: `${rate / 100}%` })),
                        { value: "other", label: t("receive.other") },
                      ]}
                      chosen={choice}
                      onChoose={(rate) => set({ rate, held: null })}
                    />
                  </div>
                  {choice === "none" ? null : (
                    <div className="max-lg:col-span-2">
                      <Field id="held" label={t("receive.held")}>
                        <Input
                          id="held"
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={20}
                          value={typed.held ?? (worked === null ? "" : groupedMoney(worked))}
                          aria-invalid={
                            (held === null && (isShowingWrong || typed.held !== null)) || undefined
                          }
                          aria-describedby={worked === null ? undefined : "held-help"}
                          className="tabular-nums"
                          onChange={(event) => set({ held: event.target.value })}
                        />
                        {worked === null ? null : (
                          <p id="held-help" className="text-muted-foreground text-sm">
                            {t("receive.heldHelp")}
                          </p>
                        )}
                      </Field>
                    </div>
                  )}
                </div>

                {!isCompared ? null : difference === null ? (
                  <p id="money-is" role="status" className="-mt-2 flex items-center gap-2.5">
                    <CircleCheck
                      aria-hidden
                      className="text-money-green size-5 shrink-0 lg:size-4"
                    />
                    {t(held === nothing ? "receive.right" : "receive.rightWithHeld")}
                  </p>
                ) : (
                  <div className="-mt-2">
                    <p id="money-is" role="status" className="text-destructive font-medium">
                      {t(`receive.${difference.is}`, { by: groupedMoney(difference.by) })}
                    </p>
                    {mayLeaveRest ? (
                      <button type="button" className={wordKey} onClick={leaveTheRest}>
                        {t("receive.leaveRest")}
                      </button>
                    ) : null}
                  </div>
                )}

                <div>
                  <label
                    className={cn(
                      "flex min-h-11 w-fit items-center gap-3 lg:min-h-7",
                      !mayHaveReceipt && "text-muted-foreground",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={withReceipt}
                      disabled={!mayHaveReceipt}
                      onChange={(event) => set({ withReceipt: event.target.checked })}
                      className="accent-primary size-5 lg:size-4"
                    />
                    <span>
                      {t("receive.makeReceipt")} {withReceipt ? <b className="font-semibold">{offered}</b> : null}
                    </span>
                  </label>
                  {hasImported ? (
                    <p className="text-muted-foreground text-sm">{t("problem.no_receipt")}</p>
                  ) : (
                    <CompanyMissing company={company} mayFill={view.isAdmin} />
                  )}
                </div>

                <More
                  inside={<Either wide={t("receive.more")} narrow={t("receive.moreShort")} />}
                >
                  {chosen.length === 0 ? null : (
                    <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
                      {parts.map(({ invoice, amount }) => (
                        <Field
                          key={invoice.id}
                          id={`part-${invoice.id}`}
                          label={t("receive.partOf", { number: invoice.number })}
                        >
                          <Input
                            id={`part-${invoice.id}`}
                            inputMode="decimal"
                            autoComplete="off"
                            maxLength={20}
                            value={typed.parts[invoice.id] ?? groupedMoney(invoice.left)}
                            aria-invalid={
                              amount === null ||
                              isMore(amount, invoice.left) ||
                              (isShowingWrong && amount === nothing) ||
                              undefined
                            }
                            className="tabular-nums"
                            onChange={(event) =>
                              set({
                                parts: { ...typed.parts, [invoice.id]: event.target.value },
                                sharedOut: typed.sharedOut.filter((id) => id !== invoice.id),
                              })
                            }
                          />
                        </Field>
                      ))}
                      <p className="text-muted-foreground col-span-2 -mt-2 text-sm">
                        {t("receive.partHelp")}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap items-start gap-3">
                    {paymentFileKinds.map((kind) => (
                      <AttachButton
                        key={kind}
                        kind={kind}
                        isOff={isBusy}
                        onSending={(by) => setSending((now) => now + by)}
                        onLanded={(file) => change((now) => ({ files: [...now.files, file] }))}
                      />
                    ))}
                  </div>
                  {typed.files.length === 0 ? null : (
                    <ul>
                      {typed.files.map(({ kind, path }) => (
                        <li key={path} className="flex flex-wrap items-center gap-x-4">
                          {t(`file.attached.${kind}`)}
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
                </More>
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
                  {t("receive.title")}
                  <b className="font-semibold tabular-nums">
                    {t("baht", { amount: groupedMoney(money ?? nothing) })}
                  </b>
                </p>
                <div className="grid gap-2 lg:flex">
                  {/* A file that lands after the save would belong to no payment. */}
                  <Button focusableWhenDisabled disabled={isBusy || sending > 0} onClick={save}>
                    {t(isBusy ? "receive.saving" : sending > 0 ? "file.sending" : "receive.save")}
                  </Button>
                  {withReceipt ? (
                    <Button
                      variant="outline"
                      className="lg:hidden"
                      aria-expanded={isSeen}
                      onClick={() => setIsSeen(!isSeen)}
                    >
                      {t(isSeen ? "receipt.hide" : "receipt.see")}
                    </Button>
                  ) : null}
                </div>
                {refused === null ? null : (
                  <p role="alert" className="text-destructive w-full text-sm">
                    {t(`problem.${refused}`)}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {withReceipt && open.length > 0 ? (
          <section
            aria-labelledby="receipt-page"
            className={cn(
              "bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5",
              !isSeen && "hidden",
            )}
          >
            <h2 id="receipt-page" className="text-muted-foreground mb-3">
              {page}
            </h2>
            <PaperPage paper={paper} pictures={view.pictures} label={page} />
          </section>
        ) : null}
      </div>
    </InsideAccounting>
  );
}

const nothing = "0.00";

/** What is typed for an amount, or null. A box that was emptied is no amount. */
const amountIn = (typed: string) => (typed.trim() === "" ? null : parseMoney(typed));

/** A day that somebody could mean, as the database has it. */
const isDay = (day: string) => isCalendarDate(day) && day >= "1990";

const isMore = (a: string, b: string) => less(a, b) !== nothing;

/** What is held in the browser until it is saved. */
type Typed = {
  request: string;
  chosen: string[];
  paidOn: string;
  /** Null for as long as it follows the invoices. */
  money: string | null;
  /** `none`, `other`, or one of the rates. */
  rate: string;
  /** Null for as long as it is worked out. */
  held: string | null;
  /** What is paid of an invoice, where it is not all that is left. */
  parts: Record<string, string>;
  /** The invoices whose part the page worked out. It may do so again, and not where somebody typed. */
  sharedOut: string[];
  withReceipt: boolean;
  files: PaymentFile[];
};

const begunWith = ({ request, chosen, today }: PaymentFormView): Typed => ({
  request,
  chosen: chosen === null ? [] : [chosen],
  paidOn: today,
  money: null,
  rate: "none",
  held: null,
  parts: {},
  sharedOut: [],
  withReceipt: true,
  files: [],
});
