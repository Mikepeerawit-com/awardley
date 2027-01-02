"use client";

import Link from "next/link";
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
import { paymentFileKinds, type PaymentFileKind } from "@/lib/accounting/payment-file";
import { receiptPaper } from "@/lib/accounting/receipt-paper";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { MonthSent, type SentMonths } from "./month-sent";
import { AttachButton } from "./payment-files";

/** One payment as it was saved, with its receipt. Nothing of it can be changed, only undone. */
export function PaymentScreen({
  view,
  sent = {},
  isOld,
}: {
  view: PaymentView;
  sent?: SentMonths;
  isOld: boolean;
}) {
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
            {undone ? null : <MonthSent sent={sent} days={[payment.paidOn]} />}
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
          <PaidLines
            title={t("received.for")}
            lines={payment.lines.map(({ number, amount }) => ({ id: number, number, amount }))}
          />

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

          <PaymentPapers
            title={t("file.title")}
            at={`/accounting/received/${payment.id}`}
            payment={payment}
            kinds={paymentFileKinds}
          />
          {undone ? null : (
            <UndoPayment
              paymentId={payment.id}
              action={undoPaymentAction}
              press={t("payment.undo")}
              ask={t("payment.undoAsk")}
              says={[
                t("payment.undoSays"),
                ...(receipt ? [t("payment.undoReceipt", { number: receipt.number })] : []),
              ]}
              yes={t("payment.undoYes")}
              explain={(problem) => t(`problem.${problem}`)}
            />
          )}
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

/** What a payment was for, with the sum of it where there is more than one. */
export function PaidLines({
  title,
  lines,
}: {
  title: string;
  lines: { id: string; number: string; href?: string; amount: string }[];
}) {
  const t = useTranslations("accounting");

  return (
    <table className="w-full tabular-nums">
      <caption className="text-ink-faint pb-1 text-left text-xs">{title}</caption>
      <tbody>
        {lines.map(({ id, number, href, amount }) => (
          <tr key={id} className="border-hairline-soft border-t">
            <td className="py-2">
              {href ? (
                <Link href={href} prefetch={false} className={`${wordKey} -my-2.5 lg:-my-1`}>
                  {number}
                </Link>
              ) : (
                number
              )}
            </td>
            <td className="py-2 pl-3 text-right whitespace-nowrap">{groupedMoney(amount)}</td>
          </tr>
        ))}
      </tbody>
      {lines.length < 2 ? null : (
        <tfoot>
          <tr className="border-hairline border-t font-semibold">
            <td className="py-2">{t("payment.total")}</td>
            <td className="py-2 pl-3 text-right whitespace-nowrap">
              {groupedMoney(sumOf(lines.map(({ amount }) => amount)))}
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/** The papers that are with a payment, and a place for another while it holds. */
export function PaymentPapers({
  title,
  at,
  payment: { id: paymentId, files, undone },
  kinds,
}: {
  title: string;
  /** The page of the payment. The files are under it. */
  at: string;
  payment: { id: string; files: { id: string; kind: PaymentFileKind }[]; undone: object | null };
  kinds: readonly PaymentFileKind[];
}) {
  const t = useTranslations("accounting.file");

  return undone && files.length === 0 ? null : (
    <section
      aria-label={title}
      className="border-hairline-soft flex flex-col gap-2 border-t pt-4"
    >
      {files.length === 0 ? null : (
        <ul>
          {files.map(({ id, kind }) => (
            <li key={id}>
              <a href={`${at}/file/${id}`} target="_blank" rel="noreferrer" className={wordKey}>
                {t(`open.${kind}`)}
              </a>
            </li>
          ))}
        </ul>
      )}
      {undone ? null : (
        <div className="flex flex-wrap items-start gap-3">
          {kinds.map((kind) => (
            <AttachButton
              key={kind}
              kind={kind}
              onLanded={async (file) =>
                (await addPaymentFileAction({ paymentId, file })).error ?? null
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** A payment that was entered wrongly. Why is asked for, and stays on it. */
export function UndoPayment<P extends string>({
  paymentId,
  press,
  ...question
}: {
  paymentId: string;
  /** What the button says that asks. */
  press: string;
} & Pick<UndoQuestion<P>, "action" | "ask" | "says" | "yes" | "explain">) {
  const { isAsking, ask, keep, opener, back } = useAsking(paymentId);

  return (
    <div className="border-hairline-soft border-t pt-4">
      {isAsking ? (
        <UndoForm {...question} named={{ payment: paymentId }} onKeep={keep} back={back} />
      ) : (
        <Button ref={opener} variant="outline" onClick={ask}>
          {press}
        </Button>
      )}
    </div>
  );
}

type UndoQuestion<P extends string> = {
  action: (previous: { error?: P }, data: FormData) => Promise<{ error?: P }>;
  named: Record<string, string>;
  ask: string;
  says: string[];
  yes: string;
  /** A refusal, in words. */
  explain: (problem: P) => string;
  onKeep: () => void;
  back: () => HTMLElement | null;
};

/** The question before something is undone, with the reason that has to be given. */
export function UndoForm<P extends string>({
  action,
  named,
  ask,
  says,
  yes,
  explain,
  onKeep,
  back,
}: UndoQuestion<P>) {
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
              {explain(state.error)}
            </p>
          ) : null
        }
      />
    </form>
  );
}
