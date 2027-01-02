"use client";

import { ChevronDown, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isBlank, lineWrong, type PoField, type PoFormLine } from "@/lib/invoices/po-form";
import { parseQuantity } from "@/lib/item-list/lines";
import { parseOrderPrice } from "@/lib/orders/paper";
import { groupedMoney } from "@/lib/papers/figures";
import { priceText, quantityText } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { column, wordKey } from "./invoice-parts";

/**
 * A line on the screen: its own name while it is there, and the percent of VAT that it came with from
 * a file, if any, which stays what it said.
 */
export type Row = PoFormLine & { key: number; saidVat?: string | null };

type Change = (key: number, fields: Partial<PoFormLine>) => void;

/** What a line is called when it is spoken of: the client's number for it, or its place. */
export const calledBy = (row: PoFormLine, index: number) => row.label || String(index + 1);

/** The lines as boxes. On a phone a line that is finished folds into its words. */
export function TypedLines({
  rows,
  amounts,
  isBesideFile,
  withPoName,
  onlyNames,
  isShowingWrong,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: Row[];
  amounts: string[];
  /** Half a page wide, where a name has no room beside its figures and stands over them. */
  isBesideFile: boolean;
  /** The client's own name for each, over the box. */
  withPoName: boolean;
  onlyNames: boolean;
  isShowingWrong: boolean;
  onChange: Change;
  onAdd: () => void;
  onRemove: (key: number) => void;
}) {
  const t = useTranslations("taxInvoices.po");
  const [open, setOpen] = useState<number | null>(null);
  const columns = isBesideFile ? narrowColumns : wideColumns;

  return (
    <div className={column}>
      <div aria-hidden className={cn("text-ink-faint hidden pt-2 text-xs lg:grid", columns)}>
        <span className={cn(isBesideFile && "col-span-full")}>{t("name")}</span>
        <span className="text-right">{t("quantity")}</span>
        <span>{t("unit")}</span>
        <span className="text-right">{t("price")}</span>
        <span className="text-right">{t("amount")}</span>
      </div>
      <ol>
        {rows.map((row, index) => {
          const line = calledBy(row, index);
          const wrong = lineWrong(row);
          const isFolded = wrong.length === 0 && open !== row.key;
          const box = (field: PoField, more: string) => ({
            id: `${field}-${row.key}`,
            value: row[field],
            autoComplete: "off",
            disabled: onlyNames && field !== "nameTh",
            "aria-invalid": (isShowingWrong && !isBlank(row) && wrong.includes(field)) || undefined,
            // A line stays open while somebody is in it, or finishing it would close it.
            onFocus: () => setOpen(row.key),
            onChange: (event: { target: { value: string } }) =>
              onChange(row.key, { [field]: event.target.value }),
            className: more,
          });

          return (
            <li key={row.key} className="border-hairline-soft relative border-b py-2.5 lg:py-2">
              {isFolded ? (
                <div className="flex justify-between gap-3 lg:hidden">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {line}. {row.nameTh}
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {t("summary", {
                        ...figuresOf(row), unit: row.unit,
                      })}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end">
                    <span className="tabular-nums">{groupedMoney(amounts[index])}</span>
                    <button
                      type="button"
                      aria-label={t("editLine", { line })}
                      onClick={() => setOpen(row.key)}
                      className={cn(wordKey, "-mb-2.5 justify-end text-sm")}
                    >
                      {t("edit")}
                    </button>
                  </div>
                </div>
              ) : null}
              <div
                className={cn(
                  "grid grid-cols-3 items-end gap-x-3 gap-y-2 lg:items-center",
                  columns,
                  isFolded && "max-lg:hidden",
                )}
              >
                <div className={isBesideFile ? "col-span-full" : "max-lg:col-span-3"}>
                  <div className="flex justify-between gap-3 pr-10 lg:hidden">
                    <Small htmlFor={`nameTh-${row.key}`}>
                      {line}. {t("name")}
                    </Small>
                    {isBlank(row) ? null : (
                      <span className="text-muted-foreground text-sm tabular-nums">
                        {groupedMoney(amounts[index])}
                      </span>
                    )}
                  </div>
                  {withPoName && row.poName !== "" ? (
                    <p className="text-muted-foreground mb-1 text-sm">
                      {line}. {row.poName}
                    </p>
                  ) : null}
                  <Input {...box("nameTh", "")} maxLength={500} aria-label={t("nameOf", { line })} />
                </div>
                {(["quantity", "unit", "unitPrice"] as const).map((field) => {
                  const label = t(field === "unitPrice" ? "price" : field);

                  return (
                    <div key={field}>
                      <Small htmlFor={`${field}-${row.key}`}>{label}</Small>
                      <Input
                        {...box(field, field === "unit" ? "" : "text-right tabular-nums")}
                        inputMode={field === "unit" ? undefined : "decimal"}
                        maxLength={field === "unit" ? 40 : 30}
                        aria-label={t("ofLine", { field: label, line })}
                      />
                    </div>
                  );
                })}
                <span className="hidden text-right tabular-nums lg:block">
                  {isBlank(row) ? null : groupedMoney(amounts[index])}
                </span>
                {onlyNames || isBlank(row) ? null : (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("remove", { line })}
                    onClick={() => onRemove(row.key)}
                    className="max-lg:absolute max-lg:-top-0.5 max-lg:-right-2.5"
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {onlyNames ? null : (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(null);
              onAdd();
            }}
            className={cn(wordKey, "mt-1 hidden lg:flex")}
          >
            {t("addLine")}
          </button>
          <Button
            variant="outline"
            className="mt-3 w-full lg:hidden"
            onClick={() => {
              setOpen(null);
              onAdd();
            }}
          >
            {t("addLine")}
          </Button>
        </>
      )}
    </div>
  );
}

const wideColumns = "gap-x-3 lg:grid-cols-[minmax(0,1fr)_6rem_6rem_7.5rem_7rem_1.75rem]";
const narrowColumns = "gap-x-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_1.75rem]";

function Small({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <Label htmlFor={htmlFor} className="text-muted-foreground mb-1 font-normal lg:hidden">
      {children}
    </Label>
  );
}

/** The lines as they were read from the file, with the name that goes on the invoice to fill in. */
export function ReadLines({
  rows,
  amounts,
  knownNames,
  isShowingWrong,
  onChange,
}: {
  rows: Row[];
  amounts: string[];
  knownNames: Record<string, string>;
  isShowingWrong: boolean;
  onChange: Change;
}) {
  const t = useTranslations("taxInvoices.po");

  return (
    <div className={column}>
      <div aria-hidden className={cn("text-ink-faint hidden pt-2 text-xs lg:grid", readColumns)}>
        <span>{t("names")}</span>
        <span className="text-right">{t("quantity")}</span>
        <span className="text-right">{t("priceShort")}</span>
        <span className="text-right">{t("amount")}</span>
      </div>
      <ol>
        {rows.map((row, index) => {
          const line = calledBy(row, index);
          const isKnown = row.nameTh !== "" && knownNames[row.poName] === row.nameTh;
          const { quantity, price } = figuresOf(row);
          const amount = groupedMoney(amounts[index]);

          return (
            <li
              key={row.key}
              className={cn(
                "border-hairline-soft grid items-center border-b py-2.5 lg:py-2",
                readColumns,
              )}
            >
              <div className="min-w-0">
                <div className="text-muted-foreground mb-1 flex flex-wrap justify-between gap-x-3">
                  <Label htmlFor={`name-${row.key}`} className="text-base font-normal lg:text-sm">
                    {line}. {row.poName}
                  </Label>
                  {isKnown ? <span className="text-sm">{t("known")}</span> : null}
                </div>
                <Input
                  id={`name-${row.key}`}
                  value={row.nameTh}
                  maxLength={500}
                  autoComplete="off"
                  aria-invalid={(isShowingWrong && row.nameTh.trim() === "") || undefined}
                  onChange={(event) => onChange(row.key, { nameTh: event.target.value })}
                />
                <p className="text-muted-foreground mt-1 text-sm tabular-nums lg:hidden">
                  {t("summaryAmount", {
                    quantity, unit: row.unit, price, amount,
                  })}
                </p>
              </div>
              {[`${quantity} ${row.unit}`, price, amount].map((figure, at) => (
                <span key={at} className="hidden self-end pb-1.5 text-right tabular-nums lg:block">
                  {figure}
                </span>
              ))}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const readColumns = "gap-x-3 lg:grid-cols-[minmax(0,1fr)_4.5rem_4.75rem_5.75rem]";

/** The quantity and the price of a line that is finished, as a paper writes them. */
const figuresOf = ({ quantity, unitPrice }: Row) => ({
  quantity: quantityText(parseQuantity(quantity) ?? 0),
  price: priceText(parseOrderPrice(unitPrice) ?? 0),
});

/** What is never required. Closed, with what is in it beside it. */
export function More({ inside, children }: { inside: ReactNode; children: ReactNode }) {
  const t = useTranslations("taxInvoices.po");

  return (
    <details className="group/more">
      <summary className="flex min-h-11 w-fit cursor-default list-none items-center gap-2 lg:min-h-7 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          aria-hidden
          className="text-icon size-4 -rotate-90 group-open/more:rotate-0"
        />
        <span className="font-medium">{t("more")}</span>
        <span className="text-muted-foreground">{inside}</span>
      </summary>
      <div className="mt-1 flex flex-col gap-4 lg:pl-6">{children}</div>
    </details>
  );
}

/** The other names of each line: what the client calls it, and its name in English. */
export function OtherNames({
  rows,
  fields,
  onChange,
}: {
  rows: Row[];
  fields: ("poName" | "nameEn")[];
  onChange: Change;
}) {
  const t = useTranslations("taxInvoices.po");

  return (
    <ol className="flex flex-col gap-3">
      {rows.map((row, index) =>
        isBlank(row) ? null : (
          <li key={row.key}>
            <p className="mb-1">
              {calledBy(row, index)}. {row.nameTh || row.poName}
            </p>
            <div className={cn("grid gap-2", fields.length > 1 && "lg:grid-cols-2")}>
              {fields.map((field) => {
                const label = t(field === "poName" ? "poName" : "englishName");

                return (
                  <div key={field}>
                    <Label
                      htmlFor={`${field}-${row.key}`}
                      className="text-muted-foreground mb-1 font-normal"
                    >
                      {label}
                    </Label>
                    <Input
                      id={`${field}-${row.key}`}
                      value={row[field]}
                      maxLength={500}
                      autoComplete="off"
                      aria-label={t("ofLine", { field: label, line: calledBy(row, index) })}
                      onChange={(event) => onChange(row.key, { [field]: event.target.value })}
                    />
                  </div>
                );
              })}
            </div>
          </li>
        ),
      )}
    </ol>
  );
}
