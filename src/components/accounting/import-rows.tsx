"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Field } from "@/components/papers/form-parts";
import { column, wordKey } from "@/components/tax-invoice/invoice-parts";
import { NativeSelect } from "@/components/ui/native-select";
import { oldColumns, type OldColumn, type OldRow } from "@/lib/accounting/old-list";
import type { InvoiceClient } from "@/lib/invoices/po-form";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { Tag } from "./accounting-parts";
import type { OldListOnPage } from "./use-old-list";

/** How many rows are shown until all of them are asked for. */
const few = 4;

/** What the rows say once the columns are matched. The heads have the file's own names under them. */
export function ImportRows({ on, clients }: { on: OldListOnPage; clients: InvoiceClient[] }) {
  const t = useTranslations("accounting.old");
  const [isAll, setIsAll] = useState(false);
  const rows = on.list!.rows;

  return (
    <div className={column}>
      <div
        className={cn("border-hairline-soft hidden items-end border-b pb-1.5 lg:grid", columns)}
      >
        {heads.map((head) => (
          <div key={head} className={cn("min-w-0", amounts.includes(head) && "text-right")}>
            <span className="font-medium">{t(`column.${head}`)}</span>
            <ColumnSelect on={on} column={head} isSmall />
          </div>
        ))}
      </div>
      <ul>
        {(isAll ? rows : rows.slice(0, few)).map((row) => (
          <Row
            key={row.at}
            row={row}
            client={clients.find(({ id }) => id === row.clientId)?.name ?? row.said.client}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-baseline gap-x-2 pt-1.5">
        <span className="font-medium max-lg:hidden">{t("column.dueOn")}</span>
        <div className="w-36 max-lg:hidden">
          <ColumnSelect on={on} column="dueOn" isSmall />
        </div>
        {on.picked!.matched.dueOn === null ? (
          <p className="text-muted-foreground">{t("dueHelp")}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 pt-1">
        <p className="text-muted-foreground max-lg:hidden">{t("matchHelp")}</p>
        {rows.length <= few ? null : (
          <button
            type="button"
            className={wordKey}
            aria-expanded={isAll}
            onClick={() => setIsAll(!isAll)}
          >
            {isAll ? t("fewer") : t("all", { count: rows.length })}
          </button>
        )}
      </div>
    </div>
  );
}

function Row({ row, client }: { row: OldRow; client: string }) {
  const t = useTranslations("accounting");
  const { said, state, number, total, paid, paidOn, invoicedOn, dueOn } = row;
  const isPaid = paid !== "0.00";
  const due = dueOn === null ? said.dueOn : paperDate(dueOn);
  const tag =
    state === "known" || state === "out" || state === "waiting" ? (
      <Tag isLate={state === "waiting"}>{t(`old.state.${state}`)}</Tag>
    ) : isPaid ? null : (
      <Tag>{t("old.notPaid")}</Tag>
    );
  const paidDay = !isPaid
    ? null
    : paidOn === null
      ? said.paidOn || t("received.noDay")
      : paperDate(paidOn);

  return (
    <li
      className={cn(
        "border-hairline-soft grid grid-cols-[minmax(0,1fr)_fit-content(9.5rem)] items-baseline gap-x-3 border-b py-2.5 last:border-b-0 lg:min-h-10 lg:py-2",
        columns,
        (state === "known" || state === "out") && "text-muted-foreground",
      )}
    >
      <p className="font-medium lg:order-2">{number || "–"}</p>
      <p className="text-right tabular-nums lg:order-4">
        {total === null ? said.total || "–" : groupedMoney(total)}
      </p>
      <p className="text-muted-foreground lg:text-foreground col-start-1 max-lg:text-sm lg:order-3 lg:col-start-auto">
        {client || "–"}
      </p>
      <p className="text-muted-foreground text-right text-sm tabular-nums lg:hidden">
        {tag ?? (paid === total ? t("old.paid") : t("old.paidPart", { amount: groupedMoney(paid) }))}
      </p>
      <p className="text-muted-foreground col-span-2 text-sm tabular-nums lg:hidden">
        {invoicedOn === null ? said.invoicedOn || "–" : paperDate(invoicedOn)}
        {due ? ` · ${t("receive.due", { date: due })}` : null}
        {said.poNumber ? ` · PO ${said.poNumber}` : null}
      </p>
      <p className="hidden tabular-nums lg:order-none lg:block lg:[grid-row-start:1]">
        {invoicedOn === null ? said.invoicedOn || "–" : paperDate(invoicedOn)}
        {due ? (
          <span className="text-muted-foreground block text-xs">
            {t("receive.due", { date: due })}
          </span>
        ) : null}
      </p>
      <p className="hidden lg:order-1 lg:block">{said.poNumber}</p>
      <p className="hidden text-right tabular-nums lg:order-5 lg:block">
        {isPaid ? groupedMoney(paid) : null}
      </p>
      <p className="hidden flex-wrap gap-x-2 tabular-nums lg:order-6 lg:flex">
        {paidDay}
        {tag}
      </p>
    </li>
  );
}

/** Every column with the one of the file that it is taken from. */
export function ColumnsPanel({ on, className }: { on: OldListOnPage; className?: string }) {
  const t = useTranslations("accounting.old");

  return (
    <div className={cn(column, "grid gap-4 py-3 sm:grid-cols-2", className)}>
      {oldColumns.map((each) => (
        <Field key={each} id={`column-${each}`} label={t(`column.${each}`)}>
          <ColumnSelect on={on} column={each} />
        </Field>
      ))}
    </div>
  );
}

function ColumnSelect({
  on: { picked, match, isHeld },
  column,
  isSmall = false,
}: {
  on: OldListOnPage;
  column: OldColumn;
  /** Under the head of a column, as words to press. */
  isSmall?: boolean;
}) {
  const t = useTranslations("accounting.old");
  const at = picked!.matched[column];
  const choices = (
    <>
      <option value="">{t("notInFile")}</option>
      {picked!.sheet.headings.map((heading) => (
        <option key={heading.at} value={heading.at}>
          {heading.name}
        </option>
      ))}
    </>
  );
  const shared = {
    value: at ?? "",
    disabled: isHeld,
    onChange: ({ target: { value } }: { target: { value: string } }) =>
      match(column, value === "" ? null : Number(value)),
  };

  return isSmall ? (
    <select
      {...shared}
      aria-label={t("columnOf", { column: t(`column.${column}`) })}
      className={cn(
        "text-muted-foreground block min-h-7 w-full appearance-none truncate bg-transparent text-xs underline underline-offset-4 disabled:text-ink-faint",
        amounts.includes(column) && "text-right [text-align-last:right]",
      )}
    >
      {choices}
    </select>
  ) : (
    <NativeSelect {...shared} id={`column-${column}`}>
      {choices}
    </NativeSelect>
  );
}

const heads = ["invoicedOn", "poNumber", "number", "client", "total", "paid", "paidOn"] as const;
const amounts: OldColumn[] = ["total", "paid"];
const columns =
  "gap-x-4 lg:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.5fr)_7rem_7rem_8rem]";
