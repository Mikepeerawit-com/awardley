"use client";

import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { MoreTrigger, Pop, menuRow } from "@/components/request/pop";
import type { Entry, ItemList } from "@/components/tenders/use-item-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsLive } from "@/components/ui/use-is-live";
import { Textarea } from "@/components/ui/textarea";
import {
  fieldLimits,
  parseQuantity,
  type LineFields,
  type LineProblem,
} from "@/lib/item-list/lines";
import { cn } from "@/lib/utils";

/**
 * One box for a client's list, and then what Awardley understood of it, in the client's
 * own order. Nothing is saved from here: the form around it does that, and
 * while it is `saving` the lines can be read and not changed. What was sent is what is on
 * the screen, and a success clears it.
 */
export function ItemListBox({
  list,
  domId,
  saving,
  focusedAtSave,
  offset = 0,
  inPanel = false,
}: {
  offset?: number;
  inPanel?: boolean;
  list: ItemList;
  domId: string;
  saving: boolean;
  /** Where the focus was when the save began. */
  focusedAtSave: RefObject<Element | null>;
}) {
  const t = useTranslations("tenders.list");
  const items = useTranslations("tenders.item");
  const root = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const boxWasShown = useRef(list.showBox);

  // A browser takes the focus off the save button when it is disabled. If the list is still
  // here afterwards, it goes back; or to what is said of the list, if the button now waits.
  useEffect(() => {
    const focused = focusedAtSave.current;

    const invalid = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!saving && focused && invalid) {
      invalid.focus();
      return;
    }

    if (saving || !(focused instanceof HTMLElement) || focused === document.body) return;
    if (document.activeElement !== document.body) return;

    focused.focus({ preventScroll: true });
    if (document.activeElement !== focused) summary.current?.focus({ preventScroll: true });
  }, [focusedAtSave, saving]);

  // The box somebody was in has gone, and focus with it: put them at what replaced it.
  // Going the other way puts them back in the box to edit or paste again.
  useEffect(() => {
    if (boxWasShown.current && !list.showBox) {
      const first = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      const client = domId === "new-tender" ? document.getElementById("clientName") : null;
      (first ?? client ?? summary.current)?.focus();
    } else if (!boxWasShown.current && list.showBox) {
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
    <div ref={root} className="relative flex min-w-0 flex-col gap-2">
      {list.showBox ? <Box list={list} domId={domId} inPanel={inPanel} /> : null}

      {/* Always in the document, so that a screen reader hears it fill. */}
      <div role="status" className="flex min-w-0 flex-col gap-1 empty:hidden">
        {list.showBox ? null : (
          <div
            className={cn(
              "flex min-w-0 flex-wrap items-baseline gap-x-2 py-1.5",
              !inPanel && "bg-muted/50",
            )}
          >
            {!inPanel && <h2 className="type-subhead">{items("plural")}</h2>}
            <p ref={summary} tabIndex={-1} className="type-quiet min-w-0 break-words outline-none">
              {list.lines.length === 0 ? t("empty") : t("found", { count: list.lines.length })}
            </p>
            {list.file ? (
              <span className="type-quiet min-w-0 break-words">{list.file.name}</span>
            ) : null}
          </div>
        )}
        {!list.showBox && list.lines.length > 0 ? (
          <>
            {list.markedCount > 0 ? (
              <p className="sr-only">{t("needLook", { count: list.markedCount })}</p>
            ) : null}
            {list.tooLong ? <p className="type-quiet">{t("unread.list_too_long")}</p> : null}
            {list.markedCount === 0 && !list.tooLong ? (
              <p className="sr-only">{t("ready")}</p>
            ) : null}
          </>
        ) : null}
        {list.showBox ? null : (
          <>
            {list.leftOut > 0 ? (
              <p className="type-quiet">{t("leftOut", { count: list.leftOut })}</p>
            ) : null}
            {list.unusedColumns.length > 0 ? (
              <p className="type-quiet min-w-0 break-words">
                {t("unused", { columns: list.unusedColumns.join(" · ") })}
              </p>
            ) : null}
            {list.unreadRows.length > 0 ? (
              <p className="type-quiet">{t("unreadRows", { count: list.unreadRows.length })}</p>
            ) : null}
          </>
        )}
      </div>

      {/* Outside the status, or a screen reader would read out every row unasked. */}
      {!list.showBox && list.unreadRows.length > 0 ? <UnreadRows rows={list.unreadRows} /> : null}

      {list.showBox ? null : (
        <Lines
          offset={offset}
          inPanel={inPanel}
          list={list}
          domId={domId}
          saving={saving}
          // Removing the last row takes the focused button with it.
          onSettled={() => summary.current?.focus({ preventScroll: true })}
        />
      )}
    </div>
  );
}

function Box({ list, domId, inPanel }: { list: ItemList; domId: string; inPanel: boolean }) {
  const t = useTranslations("tenders.list");
  const live = useIsLive();
  const picker = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");

  function readFile(file: File) {
    setFileName(file.name);
    void list.readFile(file);
  }

  useEffect(() => {
    if (list.problem) document.getElementById(`${domId}-list`)?.focus();
  }, [domId, list.problem]);

  return (
    <div
      className="flex min-w-0 flex-col gap-label lg:max-w-[40.5rem]"
      onDrop={(event) => {
        const [file] = event.dataTransfer.files;

        if (!file) return;

        event.preventDefault();
        readFile(file);
      }}
    >
      <Label htmlFor={`${domId}-list`}>{t("label")}</Label>
      <Textarea
        id={`${domId}-list`}
        value={list.text}
        readOnly={!live}
        data-first=""
        rows={10}
        placeholder={t("placeholder")}
        aria-describedby={`${domId}-list-${list.problem ? "error" : "hint"}`}
        aria-invalid={list.problem ? true : undefined}
        className="max-h-80 min-h-56 lg:min-h-58"
        onChange={(event) => {
          setFileName("");
          list.setText(event.target.value);

          // Pasted is finished; typed is not, and has the button.
          if ((event.nativeEvent as InputEvent).inputType === "insertFromPaste") {
            list.read(event.target.value);
          }
        }}
      />
      {/* Keep the hint’s height when it wraps on a phone. */}
      <p id={`${domId}-list-hint`} role="status" className="type-quiet grid min-w-0 break-words">
        <span
          aria-hidden={list.reading}
          className={cn("col-start-1 row-start-1", list.reading && "invisible")}
        >
          {t("hint")}
        </span>
        {list.reading && <span className="col-start-1 row-start-1">{t("reading")}</span>}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant={domId === "new-tender" || inPanel ? "default" : "outline"}
          disabled={!live || list.reading || list.text.trim() === ""}
          onClick={() => {
            setFileName("");
            list.read(list.text);
          }}
        >
          {t("read")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!live || list.reading}
          onClick={() => picker.current?.click()}
        >
          {t("chooseFile")}
        </Button>
        {list.lines.length > 0 || list.unreadRows.length > 0 ? (
          <Button type="button" variant="ghost" onClick={list.closeBox}>
            {t("back")}
          </Button>
        ) : null}
        <input
          ref={picker}
          disabled={!live}
          type="file"
          hidden
          aria-label={t("chooseFile")}
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            const [file] = event.target.files ?? [];

            if (file) readFile(file);

            // Or picking the same file again, corrected and saved, fires nothing.
            event.target.value = "";
          }}
        />
      </div>
      {list.problem ? (
        <p role="alert" id={`${domId}-list-error`} className="text-destructive text-sm">
          {fileName && <span className="break-all">{fileName} · </span>}
          {t(`unread.${list.problem}`)}
        </p>
      ) : null}
    </div>
  );
}

/** Unread rows drawn at first and by each tap after, and characters of one before it is opened. */
const unreadShown = 5;
const unreadStep = 50;
const unreadCharacters = 200;

/** What the rows left out say, as the client wrote it. To look at: it holds nothing up. */
function UnreadRows({ rows }: { rows: string[] }) {
  const t = useTranslations("tenders.list");
  const [shown, setShown] = useState(unreadShown);

  return (
    <div className="flex min-w-0 flex-col items-start gap-label">
      <ul
        aria-label={t("unreadRows", { count: rows.length })}
        className="flex max-w-full min-w-0 list-disc flex-col gap-1 pl-5 text-sm"
      >
        {rows.slice(0, shown).map((row, index) => (
          <UnreadRow key={index} row={row} />
        ))}
      </ul>
      {rows.length > shown ? (
        <Button type="button" variant="outline" onClick={() => setShown(shown + unreadStep)}>
          {t("moreUnread", { count: Math.min(unreadStep, rows.length - shown) })}
        </Button>
      ) : null}
    </div>
  );
}

function UnreadRow({ row }: { row: string }) {
  const t = useTranslations("tenders.list");
  const [open, setOpen] = useState(row.length <= unreadCharacters);

  return (
    <li className="min-w-0 break-words">
      {open ? row : `${row.slice(0, unreadCharacters)}…`}
      {open ? null : (
        <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
          {t("fullRow")}
        </Button>
      )}
    </li>
  );
}

function Lines({
  offset,
  inPanel,
  list,
  domId,
  saving,
  onSettled,
}: {
  list: ItemList;
  domId: string;
  saving: boolean;
  offset: number;
  inPanel: boolean;
  onSettled: () => void;
}) {
  const t = useTranslations("tenders.list");
  const item = useTranslations("tenders.item");
  const container = useRef<HTMLDivElement>(null);
  // Focus goes to the next line in view, else the one before, else what is said of no lines.
  const focusAfterRemove = (removedId: number) => {
    const buttons = [...(container.current?.querySelectorAll("li") ?? [])].map((row) =>
      row.querySelector<HTMLElement>("[data-line-toggle], input"),
    );
    const index = buttons.findIndex((button) =>
      button?.id.startsWith(`${domId}-line-${removedId}-`),
    );
    const next = buttons[index + 1] ?? buttons[index - 1];

    if (next) next.focus({ preventScroll: true });
    else onSettled();
  };

  return (
    <div ref={container} className="@container min-w-0">
      {list.lines.length > 0 && (
        <>
          {!inPanel && (
            <p className="type-quiet ml-7 lg:@min-[41rem]:hidden">
              {[
                item("productName"),
                item("description"),
                item("quantity"),
                item("materialCode"),
                item("clientRequestNumber"),
              ].join(" · ")}
            </p>
          )}
          <div
            aria-hidden
            className={cn(
              columns,
              "text-muted-foreground hidden py-1 text-xs lg:@min-[41rem]:grid",
            )}
          >
            <span className="col-span-2">{item("productName")}</span>
            <span>{item("description")}</span>
            <span>{item("quantity")}</span>
            <span>{item("materialCode")}</span>
            <span>{item("clientRequestNumber")}</span>
          </div>
          <ol>
            {list.entries.map((entry, index) => (
              <Line
                key={entry.line.id}
                number={offset + index + 1}
                domId={`${domId}-line-${entry.line.id}`}
                entry={entry}
                list={list}
                saving={saving}
                onRemoved={focusAfterRemove}
              />
            ))}
          </ol>
        </>
      )}
      {!inPanel && (
        <button
          type="button"
          className="text-muted-foreground ml-7 min-h-11 text-sm underline underline-offset-3 lg:min-h-8"
          disabled={saving}
          onClick={list.openBox}
        >
          {t("change")}
        </button>
      )}
    </div>
  );
}

const columns =
  "lg:@min-[41rem]:grid-cols-[1.75rem_minmax(0,1.6fr)_minmax(0,1fr)_7rem_7rem_10rem_2rem]";

const atFault: Partial<Record<keyof LineFields, LineProblem[]>> = {
  productName: ["no_name"],
  quantity: ["no_quantity", "unreadable_quantity"],
  unit: ["no_unit"],
  materialCode: ["code_on_tender", "repeated_line"],
};

/** A keystroke redraws one row, and any whose code it now shares. The callbacks all
 * work on the current list, even when the row itself has stayed the same. */
const Line = memo(
  function Line({
    number,
    domId,
    entry: { line, problems, open, marked },
    list,
    saving,
    onRemoved,
  }: {
    number: number;
    domId: string;
    entry: Entry;
    list: ItemList;
    saving: boolean;
    onRemoved: (id: number) => void;
  }) {
    const t = useTranslations("tenders");
    const format = useFormatter();
    const [menu, setMenu] = useState(false);
    const [editing, setEditing] = useState<keyof LineFields | null>(null);
    const quantity = parseQuantity(line.quantity);
    const name = t("request.itemNumber", { number });
    const toggle = () => list.toggle(line.id);
    const remove = () => {
      if (saving) return;
      list.remove(line.id);
      onRemoved(line.id);
    };

    function field(key: keyof LineFields, shown: ReactNode = line[key]) {
      const label = t(`item.${key}`);
      const id = `${domId}-${key}`;
      const problem =
        line[key].length > fieldLimits[key]
          ? "too_long"
          : atFault[key]?.find((one) => problems.includes(one));
      const correct =
        problem || editing === key || atFault[key]?.some((one) => marked.includes(one));

      if (!open && !correct) return shown;

      return (
        <span
          className={cn(
            "flex min-w-0 flex-col gap-1",
            !open && key === "quantity" && "w-20 lg:w-14",
          )}
        >
          <Label className={open ? undefined : "sr-only"} htmlFor={id}>
            {label}
          </Label>
          <Input
            id={id}
            value={line[key]}
            readOnly={saving}
            inputMode={key === "quantity" ? "decimal" : undefined}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-error` : undefined}
            className="scroll-my-40 text-foreground"
            onFocus={() => setEditing(key)}
            onBlur={() => setEditing(null)}
            onChange={(event) => list.change(line.id, { [key]: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
            }}
          />
          {problem && (
            <span id={`${id}-error`} data-line-problems="" className="text-destructive text-xs">
              {t(`list.problem.${problem}`)}
            </span>
          )}
        </span>
      );
    }

    const product = (
      <button
        type="button"
        id={`${domId}-toggle`}
        data-line-toggle=""
        aria-expanded={open}
        aria-label={`${name} · ${line.productName || t("list.noName")}`}
        className="min-h-11 w-full min-w-0 scroll-my-40 text-left font-medium [overflow-wrap:anywhere] lg:min-h-8"
        onClick={toggle}
      >
        {line.productName || t("list.noName")}
      </button>
    );

    return (
      <li
        aria-label={name}
        className="border-hairline-soft hover:bg-hover min-w-0 break-words not-first:border-t lg:@min-[41rem]:not-first:border-0"
      >
        <div
          className={cn(
            columns,
            "grid min-h-10 grid-cols-[1.75rem_minmax(0,1fr)_2.75rem] items-center py-1 text-sm",
          )}
        >
          <span className="text-muted-foreground text-xs tabular-nums">{number}</span>
          <div className="min-w-0 pr-2">{open ? product : field("productName", product)}</div>
          {!open && (
            <>
              <div className="text-muted-foreground col-start-2 min-w-0 pr-2 [overflow-wrap:anywhere] lg:@min-[41rem]:col-start-3">
                {field("description")}
              </div>
              <div className="text-muted-foreground col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 tabular-nums lg:@min-[41rem]:col-span-3 lg:@min-[41rem]:col-start-4 lg:@min-[41rem]:grid lg:@min-[41rem]:grid-cols-subgrid lg:@min-[41rem]:gap-0">
                <div className="flex min-w-0 flex-wrap items-center gap-1 pr-2 [overflow-wrap:anywhere]">
                  {field(
                    "quantity",
                    <span>
                      {quantity === null ? line.quantity : format.number(quantity)}
                    </span>,
                  )}
                  {field("unit", <span>{line.unit}</span>)}
                </div>
                <div className="min-w-0 pr-2 [overflow-wrap:anywhere] empty:p-0">
                  {field("materialCode")}
                </div>
                <div className="min-w-0 pr-2 [overflow-wrap:anywhere] empty:p-0">
                  {field("clientRequestNumber")}
                </div>
              </div>
            </>
          )}
          <div className="col-start-3 row-start-1 self-start justify-self-end lg:@min-[41rem]:col-start-7">
            <Pop
              open={menu}
              onOpenChange={setMenu}
              label={name}
              trigger={<MoreTrigger label={t("request.moreItem", { number })} />}
            >
              <button
                type="button"
                className={menuRow}
                onClick={() => {
                  setMenu(false);
                  if (!open) toggle();
                  requestAnimationFrame(() =>
                    document.getElementById(`${domId}-productName`)?.focus(),
                  );
                }}
              >
                {t("request.editItem")}
              </button>
              <button
                type="button"
                className={cn(menuRow, "text-destructive")}
                disabled={saving}
                onClick={remove}
              >
                {t("item.remove")}
              </button>
            </Pop>
          </div>
        </div>
        {open && (
          <div className="grid min-w-0 grid-cols-2 gap-3 pb-3">
            <div className="col-span-2">{field("productName")}</div>
            <div className="col-span-2">{field("description")}</div>
            {field("quantity")}
            {field("unit")}
            {field("materialCode")}
            {field("clientRequestNumber")}
            <div className="col-span-2 flex flex-wrap justify-between gap-2">
              <Button type="button" variant="ghost" disabled={saving} onClick={remove}>
                {t("item.remove")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  toggle();
                  document.getElementById(`${domId}-toggle`)?.focus();
                }}
              >
                {t("list.done")}
              </Button>
            </div>
          </div>
        )}
      </li>
    );
  },
  (before, after) =>
    before.number === after.number &&
    before.saving === after.saving &&
    before.entry.line === after.entry.line &&
    before.entry.problems.join() === after.entry.problems.join() &&
    before.entry.open === after.entry.open,
);

export function WaitingForLine({
  list,
  offset = 0,
  domId,
}: {
  list: ItemList;
  offset?: number;
  domId: string;
}) {
  const t = useTranslations("tenders");
  const at = list.entries.findIndex((entry) => entry.problems.length > 0);
  const entry = list.entries[at];
  if (!entry) return null;

  return (
    <button
      type="button"
      className="min-h-11 text-left underline underline-offset-3 lg:min-h-7"
      onClick={() =>
        document
          .querySelector<HTMLElement>(
            `[id^="${domId}-line-${entry.line.id}-"][aria-invalid="true"]`,
          )
          ?.focus()
      }
    >
      {entry.problems[0] === "no_quantity"
        ? t("list.needsQuantity", { number: offset + at + 1 })
        : t("request.itemNumber", { number: offset + at + 1 }) +
          " · " +
          t(`list.problem.${entry.problems[0]}`)}
    </button>
  );
}
