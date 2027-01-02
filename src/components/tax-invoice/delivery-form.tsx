"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import {
  issueInvoiceAction,
  offeredNumberAction,
  saveInvoiceAction,
} from "@/app/actions/tax-invoices";
import { CompanyMissing, Fact, Field } from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { useKept } from "@/components/papers/use-kept";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isCalendarDate, plusDays } from "@/lib/calendar-date";
import type { DeliveryView } from "@/lib/invoices/load";
import { invoiceFigures, invoicePaper, type InvoiceLanguage } from "@/lib/invoices/paper";
import { quantityNow } from "@/lib/invoices/po-form";
import type { InvoiceProblem, TypedInvoice } from "@/lib/invoices/save";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate, quantityText } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InvoiceClientForm } from "./client-card";
import { Band, column, Either, Halves, InsideInvoices, wordKey } from "./invoice-parts";

/**
 * **What was delivered, and beside it the invoice the client gets.** Both are drawn from what is
 * typed here and from the same figures. Keeping it takes no number. Issuing gives the number, and
 * from then on the invoice is as it was issued.
 */
export function DeliveryForm({ view, isOld }: { view: DeliveryView; isOld: boolean }) {
  const t = useTranslations("taxInvoices");
  const router = useRouter();
  const { po, says, lines, issued } = view;
  const [typed, setTyped] = useState(begunWith(view));
  // The number for each day that was asked about: an answer may come after a later one's.
  const [offers, setOffers] = useState<Record<string, string>>({});
  const [isDueTyped, setIsDueTyped] = useState(dueIsTyped(view));
  const [refused, setRefused] = useState<InvoiceProblem | null>(null);
  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [isKept, setIsKept] = useState(false);
  const [isChangingClient, setIsChangingClient] = useState(false);
  const [isSeen, setIsSeen] = useState(false);
  const [isKeeping, startKeeping] = useTransition();
  const [isIssuing, startIssuing] = useTransition();
  const [isGone, setIsGone] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const invoicedNow = lines.map(({ id, invoiced }) => `${id} ${invoiced}`).join();
  // What was invoiced when the quantities were typed.
  const typedOver = useRef(invoicedNow);
  const { problem, keep, send } = useKept<TypedInvoice, InvoiceProblem>({
    view,
    draft: view.draft,
    isSent: false,
    begun: begunWith(view),
    // Once some of it is invoiced, by this page or another, the quantities are of the last delivery.
    refilled: () => (typedOver.current === invoicedNow ? null : begunWith(view)),
    typed,
    asKept: ({ quantities, number, ...terms }) => [
      terms,
      number?.trim() || null,
      lines.map(({ id }) => quantityNow(quantities[id] ?? "")),
    ],
    save: (draft, typed) => saveInvoiceAction({ poId: po.id, draft, typed }),
    onShow: (terms) => {
      typedOver.current = invoicedNow;
      // What was said and offered was of what stood there before.
      setOffers({});
      setRefused(null);
      setIsShowingWrong(false);
      setIsKept(false);
      setIsDueTyped(dueIsTyped(view));
      setTyped(terms);
    },
  });

  const now = lines.map((line) => {
    const left = thousandths(line.ordered - line.invoiced);
    const quantity = quantityNow(typed.quantities[line.id] ?? "");

    return { ...line, left, quantity: quantity ?? 0, isNumber: quantity !== null };
  });
  const open = now.filter(({ left }) => left > 0);
  const onIt = open.filter(({ quantity }) => quantity > 0);
  const figures = invoiceFigures(now, says.vatRate);
  const offered =
    (typed.invoicedOn === view.terms.invoicedOn ? null : offers[typed.invoicedOn]) ??
    view.offeredNumber;
  const paper = invoicePaper(says, now, typed, typed.number?.trim() || offered || null);
  const isWithoutEnglish =
    typed.language === "en" && onIt.some(({ nameEn }) => nameEn.trim() === "");
  const rate = String(says.vatRate / 100);

  const set = (fields: Partial<TypedInvoice>) => {
    setRefused(null);
    setIsKept(false);
    setTyped({ ...typed, ...fields });
  };

  /** What is in the way, the first thing first. The database asks all of it again. */
  function wrongNow(): InvoiceProblem | null {
    if (open.some(({ isNumber, quantity, left }) => !isNumber || quantity > left)) {
      return "too_many";
    }
    if (!isCalendarDate(typed.invoicedOn)) return "no_date";
    if (!isCalendarDate(typed.dueOn) || typed.dueOn < typed.invoicedOn) return "no_due_date";

    return null;
  }

  function stopsAt(wrong: InvoiceProblem | null): boolean {
    setIsShowingWrong(true);
    setRefused(wrong);

    if (wrong !== null) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );
    }

    return wrong !== null;
  }

  function setDay(invoicedOn: string) {
    const isDay = isCalendarDate(invoicedOn);

    set({
      invoicedOn,
      // It follows the day until somebody types another one.
      ...(isDay && view.paymentDays !== null && !isDueTyped
        ? { dueOn: plusDays(invoicedOn, view.paymentDays) }
        : {}),
    });

    if (isDay) {
      if (isDueTyped && typed.dueOn < invoicedOn) {
        setIsShowingWrong(true);
        setRefused("no_due_date");
      }

      // Only to show it. The number is given when the invoice is issued.
      offeredNumberAction(invoicedOn).then(
        (number) => setOffers((others) => ({ ...others, [invoicedOn]: number })),
        () => undefined,
      );
    }
  }

  function keepIt() {
    if (stopsAt(wrongNow())) return;

    startKeeping(async () => {
      setIsKept((await keep()) !== null);
    });
  }

  function issue() {
    if (stopsAt(onIt.length === 0 ? "nothing_on_it" : isWithoutEnglish ? "no_english" : wrongNow())) {
      return;
    }

    startIssuing(async () => {
      await send(async (draft) => {
        const answer = await issueInvoiceAction({ poId: po.id, draft, typed, shown: view.mark });

        if ("error" in answer) return answer;

        setIsGone(true);
        router.push(`/tax-invoices/${answer.issued}`);

        return {};
      });
    });
  }

  const isBusy = isKeeping || isIssuing || isGone;
  // Issued from here, the page is on its way to the invoice, and nobody else has changed it.
  const said = isGone ? null : (refused ?? problem);

  return (
    <InsideInvoices here={t("po.named", { number: says.poNumber })}>
      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]">
        <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
          <div className="flex flex-1 flex-col gap-5 pb-5">
            <div className={cn(column, "flex flex-col gap-5")}>
              <header>
                <h1 className="type-display">{t("delivery.title")}</h1>
                <p className="text-muted-foreground">
                  {t(open.length === 0 ? "delivery.allDone" : "delivery.help")}
                </p>
              </header>
              {isOld ? <p role="status">{t("delivery.already")}</p> : null}
              <div className="flex flex-col gap-1">
                <dl className="grid gap-x-10 gap-y-1 lg:flex">
                  <Fact label={t("po.client")}>{says.client.name}</Fact>
                  <Fact label={t("po.number")}>{says.poNumber}</Fact>
                </dl>
                <div className="flex flex-wrap gap-x-5">
                  {view.client === null || open.length === 0 ? null : (
                    <button
                      type="button"
                      className={wordKey}
                      aria-expanded={isChangingClient}
                      onClick={() => setIsChangingClient(!isChangingClient)}
                    >
                      {t("clientForm.change")}
                    </button>
                  )}
                  <Link
                    href={`/tax-invoices/po/${po.id}/edit`}
                    prefetch={false}
                    className={wordKey}
                  >
                    {t("delivery.correctPo")}
                  </Link>
                  {po.hasFile ? (
                    <a
                      href={`/tax-invoices/po/${po.id}/file`}
                      target="_blank"
                      rel="noreferrer"
                      className={wordKey}
                    >
                      {t("delivery.openFile")}
                    </a>
                  ) : null}
                </div>
              </div>
              {isChangingClient && view.client ? (
                <InvoiceClientForm
                  client={view.client}
                  onSaved={() => setIsChangingClient(false)}
                  onCancel={() => setIsChangingClient(false)}
                />
              ) : null}
              <CompanyMissing company={says.company} mayFill={view.isAdmin} needsBranch />
            </div>

            <section aria-labelledby="delivered">
              <Band
                id="delivered"
                title={t("po.items")}
                aside={
                  <>
                    {t("delivery.chosen", { chosen: onIt.length, total: lines.length })}
                    <span className="hidden lg:inline"> {t("delivery.beforeVat")}</span>
                  </>
                }
              >
                {open.length === 0 ? null : (
                  <button
                    type="button"
                    className={wordKey}
                    onClick={() =>
                      set({
                        quantities: Object.fromEntries(
                          open.map(({ id, left }) => [id, quantityText(left)]),
                        ),
                      })
                    }
                  >
                    <Either wide={t("delivery.sendAll")} narrow={t("delivery.sendAllShort")} />
                  </button>
                )}
              </Band>
              <div className={column}>
                <div aria-hidden className={cn("text-ink-faint hidden pt-2 text-xs lg:grid", columns)}>
                  <span>{t("delivery.item")}</span>
                  <span className="text-right">{t("delivery.ordered")}</span>
                  <span className="text-right">{t("delivery.invoiced")}</span>
                  <span className="text-right">{t("delivery.now")}</span>
                  <span />
                  <span className="text-right">{t("delivery.amount")}</span>
                </div>
                <ol>
                  {now.map((line, index) => {
                    const called = line.label || String(index + 1);
                    const ordered = quantityText(line.ordered);
                    const invoiced = quantityText(line.invoiced);

                    if (line.left <= 0) {
                      return (
                        <li key={line.id} className={cn(row, columns, "text-muted-foreground")}>
                          <div className="max-lg:col-span-2">
                            <p>
                              {called}. {line.nameTh}
                            </p>
                            <p className="text-sm lg:hidden">
                              {t("delivery.allInvoiced", { ordered })}
                            </p>
                          </div>
                          <Figure>{ordered}</Figure>
                          <Figure>{invoiced}</Figure>
                          <span className="hidden text-right lg:block">{t("delivery.done")}</span>
                        </li>
                      );
                    }

                    const isOver = line.quantity > line.left;
                    const after = thousandths(line.left - line.quantity);
                    const under = !line.isNumber
                      ? t("delivery.notNumber")
                      : isOver
                        ? t("delivery.over", { quantity: quantityText(line.left) })
                        : after > 0
                          ? t("delivery.left", { quantity: quantityText(after) })
                          : null;
                    const isWrong = isOver || !line.isNumber;

                    return (
                      <li key={line.id} className={cn(row, columns)}>
                        <p className="font-medium">
                          {called}. {line.nameTh}
                        </p>
                        <span className="text-right tabular-nums lg:order-6">
                          {groupedMoney(figures.amounts[index])}
                        </span>
                        <p className="text-muted-foreground self-end text-sm lg:hidden">
                          {t("delivery.orderedIs", { ordered, invoiced })}
                          <br />
                          <span className={isWrong ? "text-destructive" : undefined}>
                            {under ?? t("delivery.doneWith")}
                          </span>
                        </p>
                        <Figure className="lg:order-1">{ordered}</Figure>
                        <Figure className="lg:order-2">{invoiced}</Figure>
                        <div className="lg:order-3">
                          <label
                            htmlFor={`now-${line.id}`}
                            className="text-muted-foreground mb-1 block text-sm lg:sr-only"
                          >
                            <span className="lg:hidden">
                              {t("delivery.nowIn", { unit: line.unit })}
                            </span>
                            <span className="hidden lg:inline">
                              {t("delivery.nowOf", { line: called })}
                            </span>
                          </label>
                          <Input
                            id={`now-${line.id}`}
                            inputMode="decimal"
                            autoComplete="off"
                            maxLength={20}
                            value={typed.quantities[line.id] ?? "0"}
                            aria-invalid={isWrong || undefined}
                            aria-describedby={under === null ? undefined : `left-${line.id}`}
                            className="text-right tabular-nums"
                            // The nought that stands there is typed over.
                            onFocus={({ target }) => target.setSelectionRange(0, target.value.length)}
                            onChange={(event) =>
                              set({
                                quantities: { ...typed.quantities, [line.id]: event.target.value },
                              })
                            }
                          />
                        </div>
                        <span className="hidden lg:order-4 lg:block">{line.unit}</span>
                        {under === null ? null : (
                          <p
                            id={`left-${line.id}`}
                            className={cn(
                              "hidden text-right text-sm lg:order-7 lg:col-span-4 lg:block",
                              isWrong ? "text-destructive" : "text-muted-foreground",
                            )}
                          >
                            {under}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            </section>

            <div className={cn(column, "flex flex-col gap-5")}>
              {open.length === 0 ? null : (
                <>
                  <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
                    <Field
                      id="invoiced-on"
                      label={
                        <Either wide={t("delivery.date")} narrow={t("delivery.dateShort")} />
                      }
                    >
                      <Input
                        id="invoiced-on"
                        type="date"
                        value={typed.invoicedOn}
                        aria-invalid={
                          (isShowingWrong && !isCalendarDate(typed.invoicedOn)) || undefined
                        }
                        onChange={(event) => setDay(event.target.value)}
                      />
                    </Field>
                    <Field id="due-on" label={t("delivery.due")}>
                      <Input
                        id="due-on"
                        type="date"
                        value={typed.dueOn}
                        min={typed.invoicedOn}
                        aria-invalid={
                          (isShowingWrong &&
                            (!isCalendarDate(typed.dueOn) || typed.dueOn < typed.invoicedOn)) ||
                          undefined
                        }
                        onChange={({ target: { value } }) => {
                          // Cleared, it follows the day again.
                          setIsDueTyped(value !== "");
                          set({ dueOn: value });
                        }}
                      />
                    </Field>
                    <p className="text-muted-foreground col-span-2 -mt-2.5 text-sm lg:hidden">
                      {t("delivery.dateHelp")}
                    </p>
                    <div className="max-lg:col-span-2">
                      <Field id="invoice-number" label={t("delivery.number")}>
                        <Input
                          id="invoice-number"
                          value={typed.number ?? offered}
                          maxLength={40}
                          autoComplete="off"
                          aria-describedby="invoice-number-help"
                          aria-invalid={said === "number_used" || undefined}
                          onChange={({ target: { value } }) =>
                            set({ number: value === offered ? null : value })
                          }
                          // Left empty, it is the offered one again.
                          onBlur={() => {
                            if (typed.number?.trim() === "") setTyped({ ...typed, number: null });
                          }}
                        />
                        <p id="invoice-number-help" className="text-muted-foreground text-sm">
                          {t("delivery.numberHelp")}
                        </p>
                      </Field>
                    </div>
                    <div className="flex flex-col gap-1.5 max-lg:col-span-2">
                      <Halves<InvoiceLanguage>
                        id="invoice-language"
                        label={t("delivery.language")}
                        choices={[
                          { value: "th", label: t("delivery.th") },
                          { value: "en", label: t("delivery.en") },
                        ]}
                        chosen={typed.language}
                        onChoose={(language) => set({ language })}
                      />
                      <p
                        className={cn(
                          "text-sm",
                          isWithoutEnglish ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {t(isWithoutEnglish ? "problem.no_english" : "delivery.languageHelp")}
                      </p>
                    </div>
                  </div>
                  <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
                    <input
                      type="checkbox"
                      checked={typed.withPoNames}
                      onChange={(event) => set({ withPoNames: event.target.checked })}
                      className="accent-primary size-5 lg:size-4"
                    />
                    {t("delivery.poNames")}
                  </label>
                  <p className="border-hairline-soft text-muted-foreground border-t pt-4">
                    {t("delivery.signHelp")}
                  </p>
                </>
              )}
              {issued.length === 0 ? null : (
                <section aria-labelledby="issued-before">
                  <h2 id="issued-before" className="text-ink-faint text-xs">
                    {t("delivery.issued")}
                  </h2>
                  <ul>
                    {issued.map((invoice) => (
                      <li key={invoice.id}>
                        <Link
                          href={`/tax-invoices/${invoice.id}`}
                          prefetch={false}
                          className="text-signal-ink flex min-h-11 w-fit items-center hover:underline lg:min-h-7"
                        >
                          {invoice.number} · {paperDate(invoice.invoicedOn)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>

          {open.length === 0 ? null : (
            <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
              <div
                className={cn(
                  column,
                  "flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
                )}
              >
                <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-1 gap-y-1 tabular-nums lg:hidden">
                  <dt className="text-muted-foreground">{t("po.beforeVat")}</dt>
                  <dd className="text-right">{groupedMoney(figures.subtotal)}</dd>
                  <dt className="text-muted-foreground">{t("po.vatIs", { rate })}</dt>
                  <dd className="text-right">{groupedMoney(figures.vat ?? "0.00")}</dd>
                  <dt>{t("po.totalLong")}</dt>
                  <dd className="text-right font-semibold">
                    {t("po.baht", { amount: groupedMoney(figures.total) })}
                  </dd>
                </dl>
                <p className="hidden lg:block">
                  {t("delivery.totalWithVat", { rate })}{" "}
                  <b className="font-semibold tabular-nums">
                    {t("po.baht", { amount: groupedMoney(figures.total) })}
                  </b>
                </p>
                <div className="grid grid-cols-2 gap-2 lg:flex">
                  <Button
                    className="col-span-2"
                    focusableWhenDisabled
                    disabled={isBusy}
                    onClick={issue}
                  >
                    {t(isIssuing || isGone ? "delivery.issuing" : "delivery.issue")}
                  </Button>
                  <Button
                    variant="outline"
                    className="lg:hidden"
                    aria-expanded={isSeen}
                    onClick={() => setIsSeen(!isSeen)}
                  >
                    {t(isSeen ? "delivery.hide" : "delivery.see")}
                  </Button>
                  <Button
                    variant="outline"
                    focusableWhenDisabled
                    disabled={isBusy}
                    onClick={keepIt}
                  >
                    {t(isKeeping ? "delivery.keeping" : "delivery.keep")}
                  </Button>
                </div>
                {said !== null ? (
                  <p role="alert" className="text-destructive w-full text-sm">
                    {t(`problem.${said}`)}
                  </p>
                ) : isKept ? (
                  <p role="status" className="text-muted-foreground w-full text-sm">
                    {t("delivery.kept")}
                  </p>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {open.length === 0 ? null : (
          <section
            aria-labelledby="invoice-page"
            className={cn(
              "bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5",
              !isSeen && "hidden",
            )}
          >
            <h2 id="invoice-page" className="text-muted-foreground mb-3">
              {t("delivery.page")}
            </h2>
            <PaperPage paper={paper} pictures={view.pictures} label={t("delivery.page")} />
          </section>
        )}
      </div>
    </InsideInvoices>
  );
}

function Figure({ className, children }: { className?: string; children: string }) {
  return (
    <span className={cn("hidden text-right tabular-nums lg:block", className)}>{children}</span>
  );
}

/** A difference of two quantities, which have three decimals at most. */
const thousandths = (quantity: number) => Math.round(quantity * 1000) / 1000;

/** Whether the draft is due on another day than the client's own days make it. */
const dueIsTyped = ({ terms, paymentDays }: DeliveryView) =>
  isCalendarDate(terms.dueOn) &&
  (paymentDays === null || terms.dueOn !== plusDays(terms.invoicedOn, paymentDays));

/** What the boxes begin with. */
function begunWith({ terms, typedNumber, lines }: DeliveryView): TypedInvoice {
  return {
    ...terms,
    number: typedNumber,
    quantities: Object.fromEntries(
      lines
        .filter(({ quantity }) => quantity > 0)
        .map(({ id, quantity }) => [id, quantityText(quantity)]),
    ),
  };
}

const row =
  "border-hairline-soft grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-y-1 border-b py-2.5 lg:min-h-10 lg:py-1.5";
const columns =
  "gap-x-3 lg:gap-x-2.5 lg:grid-cols-[minmax(0,1fr)_2.75rem_3rem_4.5rem_3rem_5.25rem]";
