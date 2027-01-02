"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { AccountingTabs } from "@/components/accounting/accounting-parts";
import { Button, buttonVariants } from "@/components/ui/button";
import type { InvoiceStart } from "@/lib/invoices/load";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { Band, column, Either, InvoiceScreen } from "./invoice-parts";
import { usePoUpload } from "./use-po-upload";

/** Where a tax invoice begins: with a PO, one that is there or a new one. */
export function StartScreen({ start }: { start: InvoiceStart }) {
  const t = useTranslations("taxInvoices");

  return (
    <InvoiceScreen top={{ kind: "title", title: t("title"), heading: false, mark: true }}>
      <div className="flex flex-col gap-5 py-4 wrap-anywhere lg:py-5">
        <div className={cn(column, "flex flex-col gap-4")}>
          <header className="flex flex-col gap-3">
            <h1 className="type-display">{t("title")}</h1>
            <AccountingTabs at="taxInvoices" />
            <p className="text-muted-foreground">{t("description")}</p>
          </header>
          <AddPo />
        </div>
        <OpenPos open={start.open} />
        <Latest latest={start.latest} />
      </div>
    </InvoiceScreen>
  );
}

function AddPo() {
  const t = useTranslations("taxInvoices");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const [isReading, startReading] = useTransition();
  const { problem, isSending, upload } = usePoUpload((fileId) =>
    startReading(() => router.push(`/tax-invoices/new?file=${fileId}`)),
  );
  const isBusy = isSending || isReading;

  return (
    <div
      role="group"
      aria-labelledby="add-po"
      aria-busy={isBusy || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        if (!isBusy) setIsOver(true);
      }}
      onDragLeave={(event) => {
        // Moving onto a button inside the box is not leaving it.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsOver(false);
        if (!isBusy) upload(event.dataTransfer.files[0]);
      }}
      className={cn(
        "border-input rounded-control flex flex-col gap-3 border border-dashed px-4 py-5 text-center lg:items-center",
        isOver && "bg-hover border-ring",
      )}
    >
      <div>
        <h2 id="add-po" className="font-medium">
          <Either wide={t("start.drop")} narrow={t("start.add")} />
        </h2>
        <p className="text-muted-foreground">{t("start.help")}</p>
      </div>
      <div className="grid gap-2 lg:flex">
        <Button
          focusableWhenDisabled
          disabled={isBusy}
          onClick={() => input.current?.click()}
        >
          {t(isSending ? "start.uploading" : isReading ? "start.reading" : "start.choose")}
        </Button>
        <Link
          href="/tax-invoices/new"
          prefetch={false}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("start.type")}
        </Link>
      </div>
      <input
        ref={input}
        type="file"
        accept=".pdf,application/pdf"
        aria-label={t("start.choose")}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];

          // Cleared at once, or picking the same file again after a refusal does nothing.
          event.target.value = "";
          upload(file);
        }}
      />
      {problem === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {t(`problem.${problem}`)}
        </p>
      )}
    </div>
  );
}

function OpenPos({ open }: { open: InvoiceStart["open"] }) {
  const t = useTranslations("taxInvoices");

  return (
    <section aria-labelledby="open-pos">
      <Band
        id="open-pos"
        title={<Either wide={t("start.open")} narrow={t("start.openShort")} />}
        aside={
          open.length === 0 ? null : (
            <Either
              wide={t("start.openCount", { count: open.length })}
              narrow={t("start.openCountShort", { count: open.length })}
            />
          )
        }
      />
      <div className={column}>
        {open.length === 0 ? (
          <p className="text-muted-foreground py-3">{t("start.noneOpen")}</p>
        ) : (
          <>
            <div aria-hidden className={cn(heads, openColumns)}>
              <span>{t("column.poNumber")}</span>
              <span>{t("column.client")}</span>
              <span className="text-right">{t("start.invoiced")}</span>
              <span className="text-right">{t("start.left")}</span>
            </div>
            <ul>
              {open.map((po) => (
                <li key={po.id} className={cn(row, openColumns)}>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <Link
                      href={`/tax-invoices/po/${po.id}`}
                      prefetch={false}
                      aria-label={t("start.issueFor", { number: po.number, client: po.client })}
                      className={whole}
                    >
                      {po.number}
                    </Link>
                    {po.hasDraft ? (
                      <span className="bg-field rounded-[4px] px-1.5 text-xs">
                        {t("start.draft")}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-right tabular-nums lg:order-3">
                    {groupedMoney(po.left)}
                  </span>
                  <span className="text-muted-foreground lg:text-foreground max-lg:text-sm lg:order-1">
                    {po.client}
                  </span>
                  <span className="text-muted-foreground lg:text-foreground max-lg:col-start-1 max-lg:text-sm lg:order-2 lg:text-right lg:tabular-nums">
                    <Either
                      wide={groupedMoney(po.invoiced)}
                      narrow={t("start.invoicedIs", { amount: groupedMoney(po.invoiced) })}
                    />
                  </span>
                  {/* The whole row is the link. This is where a pointer looks for it. */}
                  <span
                    aria-hidden
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "hidden justify-self-end lg:order-4 lg:inline-flex",
                    )}
                  >
                    {t("start.issue")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function Latest({ latest }: { latest: InvoiceStart["latest"] }) {
  const t = useTranslations("taxInvoices");

  return (
    <section aria-labelledby="latest-invoices">
      <Band id="latest-invoices" title={t("start.latest")} />
      <div className={column}>
        {latest.length === 0 ? (
          <p className="text-muted-foreground py-3">{t("start.noneLatest")}</p>
        ) : (
          <>
            <div aria-hidden className={cn(heads, latestColumns)}>
              <span>{t("column.number")}</span>
              <span>{t("column.client")}</span>
              <span>{t("column.poNumber")}</span>
              <span>{t("column.date")}</span>
              <span className="text-right">{t("column.beforeVat")}</span>
            </div>
            <ul>
              {latest.map((invoice) => (
                <li key={invoice.id} className={cn(row, latestColumns)}>
                  <Link
                    href={`/tax-invoices/${invoice.id}`}
                    prefetch={false}
                    className={whole}
                  >
                    {invoice.number}
                  </Link>
                  <span className="text-right tabular-nums lg:order-4">
                    {groupedMoney(invoice.amount)}
                  </span>
                  <span className="text-muted-foreground lg:text-foreground max-lg:text-sm lg:order-1">
                    {invoice.client}
                  </span>
                  <span className="text-muted-foreground col-start-1 text-sm lg:hidden">
                    {t("start.ofPo", {
                      number: invoice.poNumber,
                      date: paperDate(invoice.invoicedOn),
                    })}
                  </span>
                  <span className="hidden lg:order-2 lg:block">{invoice.poNumber}</span>
                  <span className="hidden tabular-nums lg:order-3 lg:block">
                    {paperDate(invoice.invoicedOn)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

const heads = "text-ink-faint hidden pt-2 text-xs lg:grid";
const row =
  "border-hairline-soft hover:bg-hover relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:items-center lg:py-1.5";
const whole = "font-medium after:absolute after:inset-0";
const openColumns = "gap-x-4 lg:grid-cols-[10rem_minmax(0,1fr)_7.5rem_7.5rem_9rem]";
const latestColumns = "gap-x-4 lg:grid-cols-[10rem_minmax(0,1fr)_9rem_7rem_7.5rem]";
