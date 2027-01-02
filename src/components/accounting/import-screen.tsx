"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { undoImportAction } from "@/app/actions/accounting";
import { Band, column, Either, Halves, wordKey } from "@/components/tax-invoice/invoice-parts";
import { useAsking } from "@/components/ui/ask-first";
import { Button } from "@/components/ui/button";
import type { ImportBatch, ImportView } from "@/lib/accounting/load";
import { less, sumOf } from "@/lib/accounting/money-in";
import { workbookTypes } from "@/lib/item-list/lines";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { ColumnsPanel, ImportRows } from "./import-rows";
import { ToLookAt } from "./import-waiting";
import { MonthSent, type SentMonths } from "./month-sent";
import { UndoForm } from "./payment-screen";
import { useOldList, type OldListOnPage } from "./use-old-list";

/**
 * **The invoices of before, from a sales list kept in Excel.** What the file says is checked here
 * first, and nothing is saved until the button is pressed. Rows with a question wait on the page.
 */
export function ImportScreen({ view, ...its }: { view: ImportView } & ItsMonths) {
  return <OldList view={view} on={useOldList(view)} {...its} />;
}

/** The months that were marked as sent, and those that each list that came in has papers in. */
type ItsMonths = { sent?: SentMonths; months?: Record<string, string[]> };

export function OldList({
  view,
  on,
  ...its
}: { view: ImportView; on: OldListOnPage } & ItsMonths) {
  const t = useTranslations("accounting");
  const { picked, list } = on;
  const [isMatching, setIsMatching] = useState(false);
  const isMissing = on.missing.length > 0;

  return (
    <InsideAccounting here={t("old.here")}>
      <div className="flex flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
        <div className="flex flex-1 flex-col gap-5 pb-5">
          <div className={cn(column, "flex flex-col gap-4")}>
            <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                <h1 className="type-display">{t("old.title")}</h1>
                <p className="text-muted-foreground">
                  {picked && list
                    ? t("old.read", { file: picked.name, count: list.rows.length })
                    : t("old.help")}{" "}
                  {picked ? <span className="max-lg:hidden">{t("old.notSaved")}</span> : null}
                </p>
              </div>
              {picked ? <PickButton on={on} label={t("old.another")} variant="outline" /> : null}
            </header>
            {picked ? null : (
              <div>
                <PickButton on={on} label={t("old.choose")} variant="default" />
              </div>
            )}
            {on.problem === null ? null : (
              <p role="alert" className="text-destructive">
                {t(`old.file.${on.problem}`)}
              </p>
            )}
            {on.added === null ? null : (
              <div role="status" className="flex flex-wrap items-center gap-x-4">
                <p className="flex items-center gap-2.5 font-medium">
                  <Right />
                  {t("old.added", { count: on.added })}
                </p>
                <Link href="/accounting" prefetch={false} className={wordKey}>
                  {t("old.toMoneyIn")}
                </Link>
              </div>
            )}
            {picked && isMissing ? (
              <p role="status">
                {t("old.missing", {
                  columns: on.missing.map((each) => t(`old.column.${each}`)).join(", "),
                })}
              </p>
            ) : null}
            {picked && list && !isMissing ? (
              <fieldset disabled={on.isHeld} className="contents">
                <Sum on={on} />
                {/* What is asked is of one file, and of what its columns were taken for. */}
                <ToLookAt
                  key={[picked.file, ...Object.values(picked.matched)].join()}
                  on={on}
                  clients={view.clients}
                  offered={view.prefix}
                />
              </fieldset>
            ) : null}
          </div>

          {picked && list ? (
            <section aria-label={t("old.rows")}>
              <div className="lg:hidden">
                <Band id="old-rows" title={t("old.rows")}>
                  <button
                    type="button"
                    className={wordKey}
                    aria-expanded={isMatching || isMissing}
                    onClick={() => setIsMatching(!isMatching)}
                  >
                    {t("old.match")}
                  </button>
                </Band>
              </div>
              {isMatching || isMissing ? (
                <ColumnsPanel on={on} className={isMissing ? undefined : "lg:hidden"} />
              ) : null}
              {isMissing ? null : <ImportRows on={on} clients={view.clients} />}
            </section>
          ) : (
            <Batches batches={view.batches} {...its} />
          )}
        </div>
        {picked && list && !isMissing ? <Foot on={on} /> : null}
      </div>
    </InsideAccounting>
  );
}

const Right = () => (
  <CircleCheck aria-hidden className="text-money-green size-5 shrink-0 lg:size-4" />
);

function PickButton({
  on,
  label,
  variant,
}: {
  on: OldListOnPage;
  label: string;
  variant: "default" | "outline";
}) {
  const t = useTranslations("accounting.old");
  const input = useRef<HTMLInputElement>(null);
  const isOff = on.isReading || on.isHeld;

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={workbookTypes}
        aria-label={label}
        className="sr-only"
        tabIndex={-1}
        disabled={isOff}
        onChange={(event) => {
          const file = event.target.files?.[0];

          // Cleared at once, or picking the same file again after a refusal does nothing.
          event.target.value = "";
          if (file) void on.pick(file);
        }}
      />
      <Button
        variant={variant}
        focusableWhenDisabled
        disabled={isOff}
        onClick={() => input.current?.click()}
      >
        {on.isReading ? t("reading") : label}
      </Button>
    </>
  );
}

/** Whether the rows come to what the file says itself. */
function Sum({ on: { picked, list, set, isHeld } }: { on: OldListOnPage }) {
  const t = useTranslations("accounting.old");
  const { worked, counted, said } = list!.sum;
  const figures = { count: counted, sum: groupedMoney(worked) };

  return (
    <div className="flex flex-col gap-3">
      {said === null ? (
        <p>{t("noTotal", figures)}</p>
      ) : said === worked ? (
        <p className="flex items-center gap-2.5">
          <Right />
          <Either wide={t("right", figures)} narrow={t("rightShort", figures)} />
        </p>
      ) : (
        <div>
          <p className="text-destructive font-medium">
            {t("wrong", {
              ...figures,
              said: groupedMoney(said),
              by: groupedMoney(sumOf([less(said, worked), less(worked, said)])),
            })}
          </p>
          <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
            <input
              type="checkbox"
              checked={picked!.accepted === worked}
              onChange={(event) => set({ accepted: event.target.checked ? worked : null })}
              className="accent-primary size-5 lg:size-4"
            />
            {t("accept")}
          </label>
        </div>
      )}
      {picked!.sheet.hidden === 0 ? null : (
        <p className="text-muted-foreground">{t("hidden", { count: picked!.sheet.hidden })}</p>
      )}
      <div className={cn("max-w-sm", isHeld && "text-ink-faint")}>
        <Halves
          id="old-vat"
          label={t("vat")}
          choices={[
            { value: "with", label: t("withVat") },
            { value: "none", label: t("noVat") },
          ]}
          disabled={isHeld}
          chosen={picked!.withVat ? "with" : "none"}
          onChoose={(choice) => set({ withVat: choice === "with" })}
        />
      </div>
    </div>
  );
}

function Foot({ on }: { on: OldListOnPage }) {
  const t = useTranslations("accounting");
  const { picked, ready, list } = on;
  const open = ready.filter(({ total, paid }) => total !== paid);
  const sum = groupedMoney(sumOf(open.map(({ total, paid }) => less(total!, paid))));
  const { said, worked } = list!.sum;
  const isHeldUp = said !== null && said !== worked && picked!.accepted !== worked;

  return (
    <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
      <div
        className={cn(
          column,
          "flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
        )}
      >
        <p className="flex flex-wrap justify-between gap-x-1.5 lg:justify-start">
          {t("old.unpaid", { count: open.length })}
          <b className="font-semibold tabular-nums">{t("baht", { amount: sum })}</b>
          <span className="max-lg:hidden">{t("old.willShow")}</span>
        </p>
        <Button
          focusableWhenDisabled
          disabled={
            ready.length === 0 || isHeldUp || on.isChecking || on.isReading || on.isImporting
          }
          onClick={on.bringIn}
        >
          {on.isImporting
            ? t("old.importing")
            : on.isChecking
              ? t("old.checking")
              : t("old.import", { count: ready.length })}
        </Button>
        {on.refused === null ? null : (
          <p role="alert" className="text-destructive w-full text-sm">
            {t(`problem.${on.refused}`)}
          </p>
        )}
      </div>
    </div>
  );
}

/** The lists that were brought in before. One goes out again while nothing in it was changed. */
function Batches({ batches, ...its }: { batches: ImportBatch[] } & ItsMonths) {
  const t = useTranslations("accounting.old");

  return batches.length === 0 ? null : (
    <section aria-labelledby="old-batches">
      <Band id="old-batches" title={t("before")} />
      <ul className={column}>
        {batches.map((batch) => (
          <Batch key={batch.id} batch={batch} {...its} />
        ))}
      </ul>
    </section>
  );
}

function Batch({ batch, sent = {}, months = {} }: { batch: ImportBatch } & ItsMonths) {
  const t = useTranslations("accounting.old");
  const explain = useTranslations("accounting.problem");
  const { isAsking, ask, keep, opener, back } = useAsking(batch.id);
  const { undone } = batch;

  return (
    <li className="border-hairline-soft flex flex-col gap-2 border-b py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <div className="min-w-0">
          <p className={cn("font-medium", undone && "text-muted-foreground")}>{batch.fileName}</p>
          <p className="text-muted-foreground text-sm">
            {t("batch", { count: batch.rowsIn, date: paperDate(batch.importedOn) })}
          </p>
          {undone ? (
            <p className="text-destructive text-sm">
              {t("undoneOn", { date: paperDate(undone.on), why: undone.why })}
            </p>
          ) : batch.canUndo ? null : (
            <p className="text-muted-foreground text-sm">{t("touched")}</p>
          )}
        </div>
        {batch.canUndo && !isAsking ? (
          <button ref={opener} type="button" className={wordKey} onClick={ask}>
            {t("undo")}
          </button>
        ) : null}
      </div>
      {isAsking && batch.canUndo ? (
        <>
          <MonthSent sent={sent} days={months[batch.id] ?? []} />
          <UndoForm
            action={undoImportAction}
            named={{ batch: batch.id }}
            ask={t("undoAsk")}
            says={[t("undoSays", { count: batch.rowsIn })]}
            yes={t("undo")}
            explain={explain}
            onKeep={keep}
            back={back}
          />
        </>
      ) : null}
    </li>
  );
}
