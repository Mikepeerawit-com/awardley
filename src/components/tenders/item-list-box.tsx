"use client";

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, FileSpreadsheet } from "lucide-react";
import { useTranslations } from "next-intl";

import type { Entry, ItemList } from "@/components/tenders/use-item-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  parseQuantity,
  type ItemLine,
  type LineFields,
  type LineProblem,
} from "@/lib/item-list/lines";

/**
 * One box for a client's list, and then what Awardley understood of it.
 *
 * Paste, drop or pick, and it is read at once; type, and there is one button to press.
 * What comes back is said in a sentence and listed a line at a time, with the lines that
 * need somebody first and the reason beside each. Nothing is saved from here — the form
 * around it owns the button that does that.
 */
export function ItemListBox({ list, domId }: { list: ItemList; domId: string }) {
  const t = useTranslations("tenders.list");
  const summary = useRef<HTMLParagraphElement>(null);
  const boxWasShown = useRef(list.showBox);

  // The box somebody was in has gone, and focus with it: put them at what replaced it.
  // Going the other way puts them back in the box to edit or paste again.
  useEffect(() => {
    if (boxWasShown.current && !list.showBox) summary.current?.focus();
    else if (!boxWasShown.current && list.showBox) {
      document.getElementById(`${domId}-list`)?.focus();
    }

    boxWasShown.current = list.showBox;
  }, [domId, list.showBox]);

  // A file let go a centimetre beside the box would otherwise be opened by the browser in
  // place of this page, and everything on it would be gone.
  useEffect(() => {
    const keepThePage = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };

    window.addEventListener("dragover", keepThePage);
    window.addEventListener("drop", keepThePage);

    return () => {
      window.removeEventListener("dragover", keepThePage);
      window.removeEventListener("drop", keepThePage);
    };
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-field">
      {list.showBox ? <Box list={list} domId={domId} /> : null}

      {/* Always in the document, so that a screen reader hears it fill. */}
      <div role="status" className="flex min-w-0 flex-col gap-1 empty:hidden">
        {!list.showBox && !list.reading ? (
          list.lines.length === 0 ? (
            <p ref={summary} tabIndex={-1} className="type-subhead outline-none">
              {t("empty")}
            </p>
          ) : (
            <>
              <p ref={summary} tabIndex={-1} className="type-subhead outline-none">
                {t("found", { count: list.lines.length })}
              </p>
              <p className="type-quiet">
                {list.markedCount > 0
                  ? t("needLook", { count: list.markedCount })
                  : t("ready")}
              </p>
              {list.leftOut > 0 ? (
                <p className="type-quiet">{t("leftOut", { count: list.leftOut })}</p>
              ) : null}
              {list.unusedColumns.length > 0 ? (
                <p className="type-quiet min-w-0 break-words">
                  {t("unused", { columns: list.unusedColumns.join(" · ") })}
                </p>
              ) : null}
            </>
          )
        ) : null}
      </div>

      {list.showBox ? null : (
        <Lines
          list={list}
          domId={domId}
          // A line put away or removed takes the focused button with it.
          onSettled={() => summary.current?.focus({ preventScroll: true })}
        />
      )}
    </div>
  );
}

function Box({ list, domId }: { list: ItemList; domId: string }) {
  const t = useTranslations("tenders.list");
  const picker = useRef<HTMLInputElement>(null);

  return (
    <div
      className="flex min-w-0 flex-col gap-label"
      onDrop={(event) => {
        const [file] = event.dataTransfer.files;

        if (!file) return;

        event.preventDefault();
        void list.readFile(file);
      }}
    >
      <Label htmlFor={`${domId}-list`}>{t("label")}</Label>
      <Textarea
        id={`${domId}-list`}
        value={list.text}
        rows={5}
        placeholder={t("placeholder")}
        aria-describedby={`${domId}-list-hint`}
        className="max-h-80 min-h-32"
        onChange={(event) => {
          list.setText(event.target.value);

          // Pasted is finished; typed is not, and has the button.
          if ((event.nativeEvent as InputEvent).inputType === "insertFromPaste") {
            list.read(event.target.value);
          }
        }}
      />
      {/* The hint holds the row's height while "Reading…" takes its place, so nothing
          underneath jumps when a file starts being read. */}
      <div className="grid min-w-0">
        <p
          id={`${domId}-list-hint`}
          aria-hidden={list.reading || undefined}
          className={
            list.reading
              ? "type-quiet invisible col-start-1 row-start-1 min-w-0 break-words"
              : "type-quiet col-start-1 row-start-1 min-w-0 break-words"
          }
        >
          {t("hint")}
        </p>
        <p role="status" className="type-quiet col-start-1 row-start-1 min-w-0 break-words">
          {list.reading ? t("reading") : null}
        </p>
      </div>

      {list.problem ? (
        <p
          role="alert"
          className="border-destructive/40 bg-destructive/10 text-destructive rounded-surface border px-3 py-2 text-sm"
        >
          {t(`unread.${list.problem}`)}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          className="h-11"
          disabled={list.reading || list.text.trim() === ""}
          onClick={() => list.read(list.text)}
        >
          {t("read")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={list.reading}
          onClick={() => picker.current?.click()}
        >
          <FileSpreadsheet aria-hidden="true" />
          {t("chooseFile")}
        </Button>
        {list.lines.length > 0 ? (
          <Button type="button" variant="ghost" className="h-11" onClick={list.closeBox}>
            {t("back")}
          </Button>
        ) : null}
        <input
          ref={picker}
          type="file"
          hidden
          aria-label={t("chooseFile")}
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            const [file] = event.target.files ?? [];

            if (file) void list.readFile(file);

            // Or picking the same file again, corrected and saved, fires nothing.
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

/** Ready lines drawn before somebody asks for the rest, so the button stays in reach. */
const readyShown = 10;

function Lines({
  list,
  domId,
  onSettled,
}: {
  list: ItemList;
  domId: string;
  onSettled: () => void;
}) {
  const t = useTranslations("tenders.list");
  const [showAll, setShowAll] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const marked = list.entries.filter((entry) => entry.place === "marked");
  const ready = list.entries.filter((entry) => entry.place === "ready");
  const visibleReady = showAll ? ready : ready.slice(0, readyShown);

  // Removing a line takes its own controls with it: move focus to the next line in view,
  // or the previous one when the last line went, or the empty-list summary when none remain.
  const focusAfterRemove = (removedId: number) => {
    const buttons = [
      ...(container.current?.querySelectorAll<HTMLButtonElement>("[data-line-toggle]") ?? []),
    ];
    const index = buttons.findIndex(
      (button) => button.id === `${domId}-line-${removedId}-toggle`,
    );
    const next = buttons[index + 1] ?? buttons[index - 1];

    if (next) {
      next.focus({ preventScroll: true });

      return;
    }

    onSettled();
  };

  return (
    <div ref={container} className="flex min-w-0 flex-col gap-field">
      {[marked, visibleReady].map((entries, half) =>
        entries.length === 0 ? null : (
          <ul
            key={half}
            className="bg-card rounded-surface shadow-surface min-w-0 overflow-hidden"
          >
            {entries.map((entry) => (
              <Line
                key={entry.line.id}
                domId={`${domId}-line-${entry.line.id}`}
                line={entry.line}
                problems={entry.problems.join(" ")}
                open={entry.open}
                place={entry.place}
                list={list}
                onSettled={onSettled}
                onRemoved={focusAfterRemove}
              />
            ))}
          </ul>
        ),
      )}
      <div className="flex flex-wrap items-center gap-3">
        {!showAll && ready.length > readyShown ? (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => setShowAll(true)}
          >
            {t("showAll", { count: ready.length })}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={list.lines.length === 0 ? "outline" : "ghost"}
          className="h-11"
          onClick={list.openBox}
        >
          {t("change")}
        </Button>
      </div>
    </div>
  );
}

/**
 * One line, shut or open.
 *
 * Redrawn only when it changed: with 150 on screen, a keystroke in one of them is
 * otherwise 150 rows of work on a phone. The list's functions are left out of the
 * comparison because each works on the state as it is when it runs.
 */
const Line = memo(
  function Line({
    domId,
    line,
    problems,
    open,
    place,
    list,
    onSettled,
    onRemoved,
  }: {
    domId: string;
    line: ItemLine;
    /** Joined, so that the comparison below sees a change and not a new array. */
    problems: string;
    open: boolean;
    place: Entry["place"];
    list: ItemList;
    onSettled: () => void;
    onRemoved: (id: number) => void;
  }) {
    const t = useTranslations("tenders");
    const wrong = problems === "" ? [] : (problems.split(" ") as LineProblem[]);
    const quantity = parseQuantity(line.quantity);
    const amount =
      quantity === null || line.unit === ""
        ? [line.quantity, line.unit].filter(Boolean).join(" ")
        : t("item.quantified", { quantity, unit: line.unit });
    const codes = [line.materialCode, line.clientRequestNumber].filter(Boolean);

    return (
      <li className="border-hairline-soft min-w-0 not-first:border-t">
        <button
          id={`${domId}-toggle`}
          data-line-toggle=""
          type="button"
          aria-expanded={open}
          onClick={() => list.toggle(line.id, place)}
          className="hover:bg-muted/50 focus-visible:ring-ring flex min-h-11 w-full min-w-0 cursor-pointer flex-col items-start justify-center gap-0.5 px-4 py-2 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-inset"
        >
          <span className="max-w-full min-w-0 text-sm font-medium break-words">
            {line.productName || t("list.noName")}
          </span>
          {amount || codes.length > 0 ? (
            <span className="text-muted-foreground max-w-full min-w-0 text-xs break-words">
              {[amount, ...codes].filter(Boolean).join(" · ")}
            </span>
          ) : null}
          {wrong.length > 0 ? (
            <span
              data-line-problems=""
              className="text-destructive flex max-w-full min-w-0 items-start gap-1.5 text-xs font-medium break-words"
            >
              <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {wrong.map((problem) => t(`list.problem.${problem}`)).join(" · ")}
              </span>
            </span>
          ) : null}
        </button>

        {open ? (
          <div className="border-hairline-soft flex min-w-0 flex-col gap-field border-t p-4">
            <LineInputs domId={domId} line={line} wrong={wrong} list={list} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => {
                  list.toggle(line.id, place);
                  onSettled();
                }}
              >
                {t("list.done")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="h-11"
                onClick={() => {
                  list.remove(line.id);
                  onRemoved(line.id);
                }}
              >
                {t("item.remove")}
              </Button>
            </div>
          </div>
        ) : null}
      </li>
    );
  },
  (before, after) =>
    before.line === after.line &&
    before.problems === after.problems &&
    before.open === after.open &&
    before.place === after.place,
);

const atFault: Partial<Record<keyof LineFields, LineProblem[]>> = {
  productName: ["no_name"],
  quantity: ["no_quantity", "unreadable_quantity"],
  unit: ["no_unit"],
  materialCode: ["code_on_tender", "repeated_line"],
};

function LineInputs({
  domId,
  line,
  wrong,
  list,
}: {
  domId: string;
  line: ItemLine;
  wrong: LineProblem[];
  list: ItemList;
}) {
  const t = useTranslations("tenders.item");

  const field = (name: keyof LineFields): ReactNode => (
    <div className="flex min-w-0 flex-col gap-label">
      <Label htmlFor={`${domId}-${name}`}>{t(name)}</Label>
      {/* Text and not `type="number"`, which throws away a "10-20" it cannot parse and
          leaves an empty box where the thing to correct was. */}
      <Input
        id={`${domId}-${name}`}
        value={line[name]}
        inputMode={name === "quantity" ? "decimal" : undefined}
        placeholder={name === "unit" ? t("unitPlaceholder") : undefined}
        aria-invalid={atFault[name]?.some((problem) => wrong.includes(problem)) || undefined}
        // The primitive's invalid ring takes the place of the focus ring and its border is
        // under 3:1 in the dark. Here the border says invalid and the ring says focus.
        className="h-11 aria-invalid:ring-0 aria-invalid:ring-ring aria-invalid:focus-visible:ring-3 dark:aria-invalid:border-destructive dark:aria-invalid:ring-ring"
        onChange={(event) => list.change(line.id, { [name]: event.target.value })}
        onKeyDown={(event) => {
          // Enter in here means "done with this field". In a form it means "save it all".
          if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
        }}
      />
    </div>
  );

  return (
    <>
      <div className="grid gap-field sm:grid-cols-2">
        {field("productName")}
        {field("description")}
      </div>
      <div className="grid grid-cols-2 gap-field">
        {field("quantity")}
        {field("unit")}
      </div>
      <div className="grid grid-cols-2 items-end gap-field">
        {field("materialCode")}
        {field("clientRequestNumber")}
      </div>
    </>
  );
}
