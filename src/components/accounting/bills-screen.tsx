"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { removeBillFileAction } from "@/app/actions/bills";
import { Band, column, Either, InvoiceScreen, wordKey } from "@/components/tax-invoice/invoice-parts";
import { Button, buttonVariants } from "@/components/ui/button";
import { billFileTypes } from "@/lib/accounting/bill-file";
import type { MoneyOutView, WaitingFile } from "@/lib/accounting/load-bills";
import { sumOf } from "@/lib/accounting/money-in";
import { toPay, type OpenBill } from "@/lib/accounting/money-out";
import type { BillProblem } from "@/lib/accounting/save-bills";
import { daysBetween } from "@/lib/calendar-date";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { AccountingTabs, Tag } from "./accounting-parts";
import { isMoving, useBillUploads, type OnItsWay } from "./use-bill-uploads";

/** **What suppliers ask for**: the files that somebody has to check, and the bills still to be paid. */
export function BillsScreen({ view: { today, files, bills } }: { view: MoneyOutView }) {
  const t = useTranslations("accounting");

  return (
    <InvoiceScreen top={{ kind: "title", title: t("title"), heading: false, mark: true }}>
      <div className="flex flex-col gap-5 py-4 wrap-anywhere lg:py-5">
        <div className={cn(column, "flex flex-col gap-4")}>
          <header className="flex flex-col gap-3">
            <h1 className="type-display">{t("title")}</h1>
            <AccountingTabs at="moneyOut" />
          </header>
          <AddBills />
        </div>
        {files.length === 0 ? null : <Waiting files={files} />}
        <ToPay bills={bills} today={today} />
        <div className={column}>
          <Link href="/accounting/bills/paid" prefetch={false} className={wordKey}>
            {t("bills.paidList")}
          </Link>
        </div>
      </div>
    </InvoiceScreen>
  );
}

function AddBills() {
  const t = useTranslations("accounting.bills");
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const { files, add } = useBillUploads();

  return (
    <div>
      <div
        role="group"
        aria-labelledby="add-bills"
        onDragOver={(event) => {
          event.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={(event) => {
          // Moving onto a button inside the box is not leaving it.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsOver(false);
          add(event.dataTransfer.files);
        }}
        className={cn(
          "border-input rounded-control flex flex-col gap-3 border border-dashed px-4 py-5 text-center lg:items-center",
          isOver && "bg-hover border-ring",
        )}
      >
        <div>
          <h2 id="add-bills" className="font-medium">
            <Either wide={t("drop")} narrow={t("add")} />
          </h2>
          <p className="text-muted-foreground">{t("help")}</p>
        </div>
        <div className="grid gap-2 lg:flex">
          <Button onClick={() => input.current?.click()}>
            <Either wide={t("choose")} narrow={t("chooseShort")} />
          </Button>
          <Link
            href="/accounting/bills/new"
            prefetch={false}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("type")}
          </Link>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept={billFileTypes}
          aria-label={t("choose")}
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);

            // Cleared at once, or picking the same file again after a refusal does nothing.
            event.target.value = "";
            add(picked);
          }}
        />
      </div>
      <ul aria-live="polite">
        {files.map((file) => (
          <Sent key={file.key} file={file} />
        ))}
      </ul>
    </div>
  );
}

function Sent({ file: { name, is, billId } }: { file: OnItsWay }) {
  const t = useTranslations("accounting.bills");

  return (
    <li className="border-hairline-soft flex flex-wrap items-center justify-between gap-x-4 border-b py-2 last:border-b-0">
      <span>{name}</span>
      {is === "known" ? (
        <span className="flex flex-wrap items-center gap-x-4">
          {t(billId ? "state.same" : "sent.known")}
          {billId ? (
            <Link href={`/accounting/bills/${billId}`} prefetch={false} className={wordKey}>
              {t("seeBill")}
            </Link>
          ) : null}
        </span>
      ) : isMoving(is) ? (
        <span className="text-muted-foreground">{t(`sent.${is}` as "sent.waiting")}</span>
      ) : (
        <span className="text-destructive">{t(`problem.${is as BillProblem}`)}</span>
      )}
    </li>
  );
}

// ── Files to be checked ─────────────────────────────────────────────────────────────

function Waiting({ files }: { files: WaitingFile[] }) {
  const t = useTranslations("accounting.bills");

  return (
    <section aria-labelledby="bills-waiting">
      <Band
        id="bills-waiting"
        title={t("waiting")}
        aside={t("waitingCount", { count: files.length })}
      />
      <ul className={column}>
        {files.map((file) => (
          <WaitingRow key={file.id} file={file} />
        ))}
      </ul>
    </section>
  );
}

function WaitingRow({ file }: { file: WaitingFile }) {
  const t = useTranslations("accounting.bills");
  const { id, name, kind, supplier, total, state, sameAs } = file;
  const isStuck = state === "removing" || state === "missing";
  const check = `/accounting/bills/file/${id}`;
  const way =
    state === "same"
      ? { href: `/accounting/bills/${sameAs}`, says: t("seeBill") }
      : state === "whole" || state === "part"
        ? { href: check, says: t("check") }
        : state === "locked" && kind === "pdf"
          ? { href: check, says: t("unlock") }
          : { href: check, says: t("type") };

  return (
    <li className={cn(row, "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem_minmax(0,11rem)_8.5rem]")}>
      <p>
        {isStuck ? (
          name
        ) : (
          <Link href={check} prefetch={false} className={nameKey}>
            {name}
          </Link>
        )}
      </p>
      <p className="text-right tabular-nums lg:order-2">{total === "" ? null : groupedMoney(total)}</p>
      <p className="hidden lg:order-1 lg:block">{supplier}</p>
      <p className="lg:order-3">
        {state === "whole" ? (
          <span className="flex items-center gap-1.5">
            <CircleCheck aria-hidden className="text-money-green size-4 shrink-0" />
            {t("state.whole")}
          </span>
        ) : (
          <Tag wraps>{t(`state.${state}`)}</Tag>
        )}
      </p>
      <div className="relative justify-self-end lg:order-4">
        {isStuck ? (
          <RemoveAgain id={id} name={name} />
        ) : (
          <Link href={way.href} prefetch={false} aria-label={`${way.says} ${name}`}>
            <span className={cn(wordKey, "-my-2 lg:hidden")}>{way.says}</span>
            <span
              className={cn(
                buttonVariants({ variant: state === "whole" ? "default" : "outline" }),
                "hidden lg:inline-flex",
              )}
            >
              {way.says}
            </span>
          </Link>
        )}
      </div>
    </li>
  );
}

/** One whose bytes did not arrive, or did not go when they were told to. */
function RemoveAgain({ id, name }: { id: string; name: string }) {
  const t = useTranslations("accounting.bills");
  const router = useRouter();
  const [isRemoving, startRemoving] = useTransition();
  const [isRefused, setIsRefused] = useState(false);

  return (
    <div className="flex flex-col items-end">
      <button
        type="button"
        disabled={isRemoving}
        aria-label={`${t("remove")} ${name}`}
        className={wordKey}
        onClick={() =>
          startRemoving(async () => {
            const answer = await removeBillFileAction(id).catch(() => ({ error: "failed" }));

            setIsRefused(answer.error !== undefined);
            // The row goes with the file. Where it was refused, the list was drawn again already.
            if (answer.error === undefined) startRemoving(() => router.refresh());
          })
        }
      >
        {t(isRemoving ? "removing" : "remove")}
      </button>
      {isRefused ? (
        <p role="alert" className="text-destructive text-sm">
          {t("problem.not_removed")}
        </p>
      ) : null}
    </div>
  );
}

// ── Bills to be paid ────────────────────────────────────────────────────────────────

function ToPay({ bills, today }: { bills: OpenBill[]; today: string }) {
  const t = useTranslations("accounting");
  const total = groupedMoney(sumOf(bills.map(toPay)));

  return (
    <section aria-labelledby="bills-to-pay">
      <Band
        id="bills-to-pay"
        title={t("bills.toPay")}
        aside={
          bills.length === 0 ? null : (
            <span className="hidden tabular-nums lg:inline">{t("baht", { amount: total })}</span>
          )
        }
      >
        {bills.length === 0 ? null : (
          <span className="text-muted-foreground tabular-nums lg:hidden">{total}</span>
        )}
      </Band>
      <div className={column}>
        {bills.length === 0 ? (
          <p className="text-muted-foreground py-3">{t("bills.nonePay")}</p>
        ) : (
          <>
            <div aria-hidden className={cn("text-ink-faint hidden gap-x-4 pt-2 text-xs lg:grid", columns)}>
              <span>{t("bills.number")}</span>
              <span>{t("bills.supplier")}</span>
              <span>{t("bills.due")}</span>
              <span className="text-right">{t("bills.mustPay")}</span>
            </div>
            <ul>
              {bills.map((bill) => (
                <Bill key={bill.id} bill={bill} today={today} />
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function Bill({ bill, today }: { bill: OpenBill; today: string }) {
  const t = useTranslations("accounting");
  const { id, number, supplier, dueOn, withheld, hasTaxInvoice } = bill;
  const late = dueOn === null ? 0 : daysBetween(dueOn, today);

  return (
    <li className={cn(row, columns)}>
      <p className="lg:order-1">{supplier}</p>
      <p className="text-right tabular-nums lg:order-3">
        {groupedMoney(toPay(bill))}
        {withheld === "0.00" ? null : (
          <span className="text-muted-foreground block text-xs">
            {t("bills.withheld", { amount: groupedMoney(withheld) })}
          </span>
        )}
      </p>
      <div className="text-muted-foreground lg:text-foreground col-start-1 flex flex-wrap items-baseline gap-x-1.5 max-lg:text-sm lg:contents">
        <p className="flex flex-wrap items-baseline gap-x-2 lg:col-start-1 lg:row-start-1">
          <Link
            href={`/accounting/bills/${id}`}
            prefetch={false}
            className={cn(nameKey, "lg:font-medium")}
          >
            {number}
          </Link>
          {hasTaxInvoice ? null : <Tag>{t("bills.noTaxInvoice")}</Tag>}
        </p>
        <span aria-hidden className="lg:hidden">
          ·
        </span>
        <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums lg:order-2">
          {dueOn === null ? t("bills.noDue") : paperDate(dueOn)}
          {late > 0 ? <Tag isLate>{t("open.lateBy", { days: late })}</Tag> : null}
        </p>
      </div>
      <Link
        href={`/accounting/bills/pay?bill=${id}`}
        prefetch={false}
        aria-label={t("bills.paidFor", { number, supplier })}
        className="relative justify-self-end lg:order-4"
      >
        <span className={cn(wordKey, "-my-2 lg:hidden")}>{t("bills.paid")}</span>
        <span className={cn(buttonVariants({ variant: "outline" }), "hidden lg:inline-flex")}>
          {t("bills.paid")}
        </span>
      </Link>
    </li>
  );
}

/** The whole row is pressed for what it is of, but for what stands over it. */
const nameKey = "underline-offset-4 after:absolute after:inset-0 hover:underline";
const row =
  "border-hairline-soft relative grid grid-cols-[minmax(0,1fr)_fit-content(9.5rem)] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-11 lg:items-center lg:gap-x-4 lg:py-1.5";
const columns = "lg:grid-cols-[11rem_minmax(0,1fr)_11rem_9rem_7.5rem]";
