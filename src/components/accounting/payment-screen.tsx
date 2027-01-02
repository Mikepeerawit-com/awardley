"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";

import { addPaymentFileAction, undoPaymentAction } from "@/app/actions/accounting";
import { Fact, Field, SignBox } from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { Question, useAsking } from "@/components/ui/ask-first";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PaymentView } from "@/lib/accounting/load";
import { sumOf } from "@/lib/accounting/money-in";
import { paymentFileKinds } from "@/lib/accounting/payment-file";
import { receiptPaper } from "@/lib/accounting/receipt-paper";
import type { AccountingProblem } from "@/lib/accounting/save";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { AttachButton } from "./payment-files";

/** One payment as it was saved, with its receipt. Nothing of it can be changed, only undone. */
export function PaymentScreen({ view, isOld }: { view: PaymentView; isOld: boolean }) {
  const t = useTranslations("accounting");
  const { payment, receipt } = view;
  const { undone } = payment;
  // Off every time the page is opened, as on an invoice.
  const [signsWith, setSignsWith] = useState<string | null>(null);
  const signs = receipt !== null && receipt.maySign && signsWith === receipt.signMark;
  const [isSeen, setIsSeen] = useState(false);

  return (
    <InsideAccounting here={receipt?.number ?? t("receive.title")}>
      <div
        className={cn(
          "flex flex-1 flex-col",
          receipt && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]",
        )}
      >
        <div className={cn(column, "flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5")}>
          <header>
            <h1 className="type-display">{t("receive.from", { client: payment.client })}</h1>
            {undone ? (
              <p role="status" className="text-destructive">
                {t("payment.undoneOn", { date: paperDate(undone.on), why: undone.why })}
              </p>
            ) : isOld ? (
              <p role="status">{t("payment.already")}</p>
            ) : (
              <p className="text-muted-foreground">{t("payment.kept")}</p>
            )}
          </header>
          <dl className="grid gap-x-10 gap-y-1 lg:flex lg:flex-wrap">
            <Fact label={t("receive.paidOn")}>
              {payment.paidOn === null ? t("received.noDay") : paperDate(payment.paidOn)}
            </Fact>
            <Fact label={t("receive.money")}>
              <span className="tabular-nums">
                {t("baht", { amount: groupedMoney(payment.amount) })}
              </span>
            </Fact>
            {payment.withheld === "0.00" ? null : (
              <Fact label={t("receive.heldBack")}>
                <span className="tabular-nums">
                  {t("baht", { amount: groupedMoney(payment.withheld) })}
                </span>
              </Fact>
            )}
          </dl>
          <table className="w-full tabular-nums">
            <caption className="text-ink-faint pb-1 text-left text-xs">{t("received.for")}</caption>
            <tbody>
              {payment.lines.map(({ number, amount }) => (
                <tr key={number} className="border-hairline-soft border-t">
                  <td className="py-2">{number}</td>
                  <td className="py-2 pl-3 text-right whitespace-nowrap">{groupedMoney(amount)}</td>
                </tr>
              ))}
            </tbody>
            {payment.lines.length < 2 ? null : (
              <tfoot>
                <tr className="border-hairline border-t font-semibold">
                  <td className="py-2">{t("payment.total")}</td>
                  <td className="py-2 pl-3 text-right whitespace-nowrap">
                    {groupedMoney(sumOf(payment.lines.map(({ amount }) => amount)))}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>

          {receipt ? (
            <section
              aria-labelledby="receipt"
              className="border-hairline-soft flex flex-col gap-3 border-t pt-4"
            >
              <h2 id="receipt" className="font-medium">
                {t("receipt.title")} {receipt.number}
                {undone ? ` ${t("received.undone")}` : null}
              </h2>
              {receipt.maySign ? (
                <SignBox
                  pictures={receipt.pictures}
                  checked={signs}
                  onChange={(checked) => setSignsWith(checked ? receipt.signMark : null)}
                />
              ) : null}
              <div className="grid gap-2 lg:flex">
                {/* An attachment, so the page stays where it is. */}
                <a
                  href={`/accounting/received/${payment.id}/receipt${
                    signs ? `?${new URLSearchParams({ sign: receipt.signMark })}` : ""
                  }`}
                  className={buttonVariants({ variant: undone ? "outline" : "default" })}
                >
                  {t("receipt.download")}
                </a>
                <Button
                  variant="outline"
                  className="lg:hidden"
                  aria-expanded={isSeen}
                  onClick={() => setIsSeen(!isSeen)}
                >
                  {t(isSeen ? "receipt.hide" : "receipt.see")}
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">{t("receipt.copies")}</p>
            </section>
          ) : null}

          {undone && payment.files.length === 0 ? null : (
            <section
              aria-label={t("file.title")}
              className="border-hairline-soft flex flex-col gap-2 border-t pt-4"
            >
              {payment.files.length === 0 ? null : (
                <ul>
                  {payment.files.map(({ id, kind }) => (
                    <li key={id}>
                      <a
                        href={`/accounting/received/${payment.id}/file/${id}`}
                        target="_blank"
                        rel="noreferrer"
                        className={wordKey}
                      >
                        {t(`file.open.${kind}`)}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {undone ? null : (
                <div className="flex flex-wrap items-start gap-3">
                  {paymentFileKinds.map((kind) => (
                    <AttachButton
                      key={kind}
                      kind={kind}
                      onLanded={async (file) =>
                        (await addPaymentFileAction({ paymentId: payment.id, file })).error ?? null
                      }
                    />
                  ))}
                </div>
              )}
            </section>
          )}
          {undone ? null : <Undo paymentId={payment.id} receipt={receipt?.number ?? null} />}
        </div>
        {receipt ? (
          <section
            aria-labelledby="receipt-page"
            className={cn(
              "bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5",
              !isSeen && "hidden",
            )}
          >
            <h2 id="receipt-page" className="text-muted-foreground mb-3">
              {t(undone ? "receipt.cancelled" : "receipt.page")}
            </h2>
            <PaperPage
              paper={receiptPaper(receipt.says, receipt.number, { isCancelled: undone !== null })}
              pictures={
                signs ? receipt.pictures : { ...receipt.pictures, signature: null, stamp: null }
              }
              label={t("receipt.page")}
            />
          </section>
        ) : null}
      </div>
    </InsideAccounting>
  );
}

/** A payment that was entered wrongly. Why is asked for, and stays on it. */
function Undo({ paymentId, receipt }: { paymentId: string; receipt: string | null }) {
  const t = useTranslations("accounting");
  const { isAsking, ask, keep, opener, back } = useAsking(paymentId);

  return (
    <div className="border-hairline-soft border-t pt-4">
      {isAsking ? (
        <UndoForm
          action={undoPaymentAction}
          named={{ payment: paymentId }}
          ask={t("payment.undoAsk")}
          says={[
            t("payment.undoSays"),
            ...(receipt === null ? [] : [t("payment.undoReceipt", { number: receipt })]),
          ]}
          yes={t("payment.undoYes")}
          onKeep={keep}
          back={back}
        />
      ) : (
        <Button ref={opener} variant="outline" onClick={ask}>
          {t("payment.undo")}
        </Button>
      )}
    </div>
  );
}

/** The question before something is undone, with the reason that has to be given. */
export function UndoForm<P extends AccountingProblem>({
  action,
  named,
  ask,
  says,
  yes,
  onKeep,
  back,
}: {
  action: (previous: { error?: P }, data: FormData) => Promise<{ error?: P }>;
  named: Record<string, string>;
  ask: string;
  says: string[];
  yes: string;
  onKeep: () => void;
  back: () => HTMLElement | null;
}) {
  const t = useTranslations("accounting");
  const [state, formAction, isPending] = useActionState<{ error?: P }, FormData>(action, {});
  const [why, setWhy] = useState("");
  // Two lists that came in can be asked about at once.
  const id = useId();

  return (
    <form action={formAction} className="flex max-w-lg flex-col gap-3">
      {Object.entries(named).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Field id={id} label={t("payment.why")}>
        <Input
          id={id}
          name="why"
          value={why}
          required
          autoFocus
          maxLength={500}
          autoComplete="off"
          onChange={(event) => setWhy(event.target.value)}
        />
      </Field>
      <Question
        ask={ask}
        says={says}
        confirm={yes}
        pending={t("payment.undoing")}
        isPending={isPending}
        keep={t("payment.undoNo")}
        onKeep={onKeep}
        back={back}
        takesKeyboard={false}
        problem={
          state.error ? (
            <p role="alert" className="text-destructive">
              {t(`problem.${state.error as AccountingProblem}`)}
            </p>
          ) : null
        }
      />
    </form>
  );
}
