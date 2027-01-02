"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { addTaxInvoiceAction } from "@/app/actions/bills";
import { Fact, Field } from "@/components/papers/form-parts";
import { useUpload } from "@/components/papers/use-upload";
import { useShownOrg } from "@/components/shown-org";
import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { useHeld } from "@/components/tax-invoice/use-held";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { billFileTypes } from "@/lib/accounting/bill-file";
import type { BillFormView, SavedBill } from "@/lib/accounting/load-bills";
import { amountOf, awaitsTaxInvoice, buyerCheck, laterMonths, monthAfter } from "@/lib/accounting/money-out";
import type { BillProblem } from "@/lib/accounting/save-bills";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { firstDay, isLikely, lastDay, monthIn } from "./bill-form";
import { MonthSent, type SentMonths } from "./month-sent";
import { sendBillFile } from "./use-bill-uploads";

const amounts = ["beforeVat", "vat", "total"] as const;

type Typed = Record<(typeof amounts)[number], string> & {
  request: string;
  /** The version of the bill that it was typed beside. */
  version: number;
  number: string;
  invoicedOn: string;
  file: { id: string; name: string } | null;
  /** How many months after its own its VAT is used, or that it is not. */
  claimLater: string;
};

const notUsed = "none";

/**
 * **The tax invoice that came after its bill**, paid or not (ADR-0053). The three amounts are typed from
 * the paper and not taken from the bill, since that is how it is seen that they are the same. Where they
 * are not, nothing is saved here and the bill has to be put right first. One that the bill does not say is
 * not asked for: there is nothing to hold it against, and the bill is not changed.
 */
export function LateTaxInvoice({
  view,
  bill,
  month,
  sent,
}: {
  view: BillFormView;
  bill: SavedBill;
  /** The page of this month is where somebody came from, as `yyyy-mm`. */
  month: string | null;
  sent: SentMonths;
}) {
  const t = useTranslations("accounting.late");
  const words = useTranslations("accounting");
  const router = useRouter();
  const { begun } = view;
  const mayUse = begun.special === "";
  // As on the form of a bill: for another buyer, or one that the bill does not say, a person chooses.
  const isOurs = buyerCheck(begun, view.company).is === "right";
  const blank: Typed = {
    request: view.request, version: bill.version, number: "", invoicedOn: "", file: null, beforeVat: "",
    vat: "", total: "", claimLater: mayUse && isOurs ? "0" : notUsed,
  };
  const { typed, change, forget, startAgain } = useHeld(`${view.heldAs}:tax-invoice`, blank);
  const [problem, setProblem] = useState<{ is: Problem; other?: string } | null>(null);
  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [isSaving, startSaving] = useTransition();
  const [isGone, setIsGone] = useState(false);
  /** The amount that is being typed. Half of one is never that of the bill. */
  const [typing, setTyping] = useState<string | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const shownOrgId = useShownOrg();

  const set = (fields: Partial<Typed>) => {
    setProblem(null);
    change(fields);
  };
  const { upload, isSending, problem: notSent } = useUpload<BillProblem>(async (file) => {
    // Somebody wants another one, so the one from before is not saved in its place.
    set({ file: null });

    const sent = await sendBillFile(file, shownOrgId, () => undefined);

    if ("error" in sent) return sent.error;
    // It may be with this bill already, where nobody said that it is the tax invoice.
    if (sent.billId !== null && sent.billId !== bill.id) return "exists";

    set({ file: { id: sent.id, name: file.name } });

    return null;
  });
  const back = month === null ? `/accounting/bills/${bill.id}` : `/accounting/month-end?month=${month}`;
  const hasDay = isLikely(typed.invoicedOn);
  const claimedIn =
    typed.claimLater === notUsed || !hasDay ? null : monthAfter(typed.invoicedOn, Number(typed.claimLater));
  const isUnsure = mayUse && !isOurs && typed.claimLater === notUsed;
  const said = {
    beforeVat: amountOf(typed.beforeVat), vat: amountOf(typed.vat), total: amountOf(typed.total),
  };
  const inBill = {
    beforeVat: amountOf(begun.beforeVat), vat: amountOf(begun.vat), total: amountOf(begun.total),
  };
  const wrong = {
    number: !/[\p{L}\p{N}]/u.test(typed.number),
    invoicedOn: !hasDay,
    file: typed.file === null,
  };
  const asked = amounts.filter((each) => inBill[each]);
  // What the month counts of it. It can be there where the amount before VAT is not.
  const hasBase = amountOf(begun.vatBase ?? begun.beforeVat) !== null;
  const isPaid = bill.payments.some(({ isUndone }) => !isUndone);
  // Somebody else changed the bill since, its supplier for one. What is typed is about what stood there.
  const isStale = !isSaving && !isGone && typed.version !== bill.version;

  function wrongNow(): Problem | null {
    if (wrong.number) return "no_number";
    if (wrong.invoicedOn) return "no_invoice_date";
    if (wrong.file) return "no_file";

    return asked.some((each) => !said[each]) ? "no_amount" : null;
  }

  function save() {
    const wrongFirst = wrongNow();

    setIsShowingWrong(true);
    setProblem(wrongFirst && { is: wrongFirst });

    if (wrongFirst !== null || typed.file === null) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );

      return;
    }

    const { request, version, number, invoicedOn, file } = typed;

    // With the mark of this save. Where its answer is lost, the same one is sent again.
    change(typed);
    startSaving(async () => {
      const answer = await addTaxInvoiceAction({
        request,
        bill: { id: bill.id, version },
        file: file.id,
        says: {
          number, invoicedOn, claimedIn,
          beforeVat: (inBill.beforeVat && said.beforeVat) || null, vat: said.vat ?? null,
          total: said.total ?? null,
        },
      }).catch(() => ({ error: "unanswered" as const }));

      if (answer.error !== undefined) {
        setProblem({ is: answer.error, other: "other" in answer ? answer.other : undefined });

        return;
      }

      forget();
      setIsGone(true);
      router.push(back);
    });
  }

  const isBusy = isSaving || isGone;

  return (
    <InsideAccounting
      of={month === null ? "moneyOut" : "monthEnd"}
      query={month === null ? "" : `?month=${month}`}
      here={t("title")}
    >
      <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
        <div className={cn(column, "flex flex-1 flex-col gap-5 pb-5")}>
          <header>
            <h1 className="type-display">{t("title")}</h1>
            <p className="text-muted-foreground">{t("help")}</p>
            <MonthSent sent={sent} days={[begun.billedOn, claimedIn]} />
          </header>
          {isStale ? (
            <div role="alert" className="flex flex-wrap items-center gap-x-3">
              <p>{words("bills.problem.changed")}</p>
              <button
                type="button"
                className={wordKey}
                // A file that is still on its way is of what was typed before.
                disabled={isSending}
                onClick={() => {
                  setProblem(null);
                  setIsShowingWrong(false);
                  startAgain(blank);
                }}
              >
                {words("bill.startAgain")}
              </button>
            </div>
          ) : null}
          <dl className="grid gap-x-10 gap-y-1 lg:flex lg:flex-wrap">
            <Fact label={words("bill.number")}>{bill.number}</Fact>
            <Fact label={words("bills.supplier")}>{bill.supplier}</Fact>
            <Fact label={words("bill.billedOn")}>{paperDate(begun.billedOn)}</Fact>
          </dl>
          <div className="grid items-start gap-x-4 gap-y-4 lg:grid-cols-3">
            <Field id="late-number" label={words("bill.taxNumber")}>
              <Input
                id="late-number"
                value={typed.number}
                maxLength={60}
                autoComplete="off"
                aria-invalid={(isShowingWrong && wrong.number) || undefined}
                onChange={(event) => set({ number: event.target.value })}
              />
            </Field>
            <Field id="late-day" label={t("invoicedOn")}>
              <Input
                id="late-day"
                type="date"
                value={typed.invoicedOn}
                min={firstDay}
                max={lastDay}
                aria-invalid={(isShowingWrong && wrong.invoicedOn) || undefined}
                onChange={(event) => set({ invoicedOn: event.target.value })}
              />
            </Field>
            <Field id="late-claimed" label={words("bill.claimedIn")}>
              <NativeSelect
                id="late-claimed"
                value={typed.claimLater}
                disabled={!mayUse}
                aria-describedby={isUnsure ? "late-claimed-help" : undefined}
                onChange={(event) => set({ claimLater: event.target.value })}
              >
                {mayUse
                  ? Array.from({ length: laterMonths + 1 }, (_, later) => (
                      <option key={later} value={later}>
                        {!hasDay
                          ? t(later === 0 ? "ownMonth" : "later", { count: later })
                          : later === 0
                            ? t("ownMonthIs", { month: monthIn(typed.invoicedOn) })
                            : monthIn(monthAfter(typed.invoicedOn, later))}
                      </option>
                    ))
                  : null}
                <option value={notUsed}>{words("bill.notClaimed")}</option>
              </NativeSelect>
              {isUnsure ? (
                <p id="late-claimed-help" className="text-muted-foreground text-sm">
                  {words("bill.claimBuyer")}
                </p>
              ) : null}
            </Field>
            {asked.map((each) => {
              const theirs = inBill[each];
              const differs = typing !== each && said[each] !== null && said[each] !== theirs;

              return (
                <Field key={each} id={`late-${each}`} label={words(`bill.${each}`)}>
                  <Input
                    id={`late-${each}`}
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={20}
                    value={typed[each]}
                    aria-describedby={`late-${each}-bill`}
                    aria-invalid={differs || (isShowingWrong && !said[each]) || undefined}
                    className="tabular-nums"
                    onFocus={() => setTyping(each)}
                    onBlur={() => setTyping(null)}
                    onChange={(event) => set({ [each]: event.target.value })}
                  />
                  <p
                    id={`late-${each}-bill`}
                    className={cn("text-sm", differs ? "text-destructive" : "text-muted-foreground")}
                  >
                    {t(differs ? "notInBill" : "inBill", {
                      amount: theirs ? groupedMoney(theirs) : "–",
                    })}
                  </p>
                </Field>
              );
            })}
          </div>
          {inBill.beforeVat ? null : (
            <p className="text-muted-foreground">
              {t("noBeforeVat")} {hasBase ? null : t("noBase")}
            </p>
          )}
          <PickFile
            picked={typed.file}
            isWrong={isShowingWrong && wrong.file && !isSending}
            isSending={isSending}
            isOff={isBusy || isStale}
            problem={notSent}
            onPick={upload}
          />
        </div>
        <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
          <div className={cn(column, "flex flex-col gap-3")}>
            {problem === null ? null : (
              <div role="alert">
                <p className="text-destructive">
                  {problem.is === "differs"
                    ? t(isPaid ? "differsPaid" : "differs")
                    : words(`bills.problem.${problem.is}`)}
                </p>
                {problem.is === "differs" || problem.other ? (
                  <Link
                    href={`/accounting/bills/${problem.other ?? bill.id}`}
                    prefetch={false}
                    className={wordKey}
                  >
                    {t("toBill")}
                  </Link>
                ) : null}
              </div>
            )}
            <div className="grid lg:flex lg:justify-end">
              <Button focusableWhenDisabled disabled={isBusy || isStale || isSending} onClick={save}>
                {words(isBusy ? "bill.saving" : isSending ? "bill.attaching" : "late.save")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </InsideAccounting>
  );
}

type Problem = BillProblem | "unanswered";

function PickFile({
  picked,
  isWrong,
  isSending,
  isOff,
  problem,
  onPick,
}: {
  picked: Typed["file"];
  isWrong: boolean;
  isSending: boolean;
  isOff: boolean;
  problem: BillProblem | null;
  onPick: (file: File | undefined) => void;
}) {
  const t = useTranslations("accounting.late");
  const words = useTranslations("accounting");
  const picker = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col items-start gap-1">
      <input
        ref={picker}
        type="file"
        accept={billFileTypes}
        aria-label={t("file")}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];

          event.target.value = "";
          onPick(file);
        }}
      />
      <Button
        variant="outline"
        focusableWhenDisabled
        disabled={isSending || isOff}
        aria-invalid={isWrong || undefined}
        onClick={() => picker.current?.click()}
      >
        {isSending ? words("bill.attaching") : t(picked ? "otherFile" : "file")}
      </Button>
      {picked ? (
        <p role="status" className="text-muted-foreground">
          {words("bill.attached", { name: picked.name })}
        </p>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {words(`bills.problem.${problem}`)}
        </p>
      )}
    </div>
  );
}

/** On the page of a bill: the tax invoice that came later, or the way to put it there. */
export function TaxInvoiceOfBill({ view, bill }: { view: BillFormView; bill: SavedBill }) {
  const t = useTranslations("accounting.late");
  if (bill.taxInvoice) {
    const { number, on } = bill.taxInvoice;
    const isPaid = bill.payments.some(({ isUndone }) => !isUndone);

    return (
      <div>
        <p>{t("came", { number, date: paperDate(on) })}</p>
        {bill.cancelled ? null : (
          <p className="text-muted-foreground text-sm">{t(isPaid ? "putRightPaid" : "putRight")}</p>
        )}
      </div>
    );
  }

  return bill.cancelled || !awaitsTaxInvoice(view.begun) ? null : (
    <div>
      <Link href={`/accounting/bills/${bill.id}/tax-invoice`} prefetch={false} className={wordKey}>
        {t("title")}
      </Link>
      <p className="text-muted-foreground text-sm">{t("when")}</p>
    </div>
  );
}
