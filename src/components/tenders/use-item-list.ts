"use client";

import { useMemo, useRef, useState } from "react";

import {
  charactersIn,
  checkLines,
  listLimits,
  type ItemLine,
  type LineFields,
  type LineProblem,
  type ListProblem,
} from "@/lib/item-list/lines";
import { isOldWorkbook, oldWorkbookGrid } from "@/lib/item-list/old-workbook";
import { readGrid, readText, type ReadList, type ReadResult } from "@/lib/item-list/read";
import { itemAsSubmitted, postedLine } from "@/lib/tenders/tender-form";

/** A client's list between arriving and being confirmed: state, so no form reset empties it. */
export type ItemList = ReturnType<typeof useItemList>;

const none: string[] = [];

type Found = ReadList & {
  file?: File;
  open: ReadonlySet<number>;
  /** Keep a correction in its box through the keystroke that makes it valid. */
  marked: ReadonlyMap<number, LineProblem[]>;
};

function found(list: ReadList, takenCodes: string[], file?: File): Found {
  const problems = checkLines(list.lines, takenCodes);

  return {
    ...list,
    file,
    marked: new Map(list.lines.map((line, index) => [line.id, problems[index]])),
    open: new Set(),
  };
}

export function useItemList({
  takenCodes: onTender = none,
  initialText = "",
}: {
  /** Material codes already on the Tender this list is for. */
  takenCodes?: string[];
  /** A list to open on, already read. For the shared screen record, which cannot paste. */
  initialText?: string;
} = {}) {
  // The Tender's own codes, and any the server has since said were taken — by a colleague
  // adding the same list from another phone.
  const [refusedCodes, setRefusedCodes] = useState(none);
  const takenCodes = useMemo(() => [...onTender, ...refusedCodes], [onTender, refusedCodes]);
  const [text, setText] = useState(initialText);
  const [initial] = useState(() => (initialText === "" ? null : readText(initialText)));
  const [problem, setProblem] = useState<ListProblem | null>(
    initial && !initial.ok ? initial.problem : null,
  );
  const [reading, setReading] = useState(false);
  const [list, setList] = useState<Found | null>(() =>
    initial?.ok ? found(initial, takenCodes) : null,
  );
  const [showBox, setShowBox] = useState(list === null);
  // Only the latest reading may answer: a big file picked first can finish last.
  const latest = useRef(0);

  const lines = useMemo(() => list?.lines ?? [], [list]);
  const problems = useMemo(() => checkLines(lines, takenCodes), [lines, takenCodes]);
  // Counted as the server counts it, after every edit: a correction can make a list longer.
  const tooLong = useMemo(
    () =>
      charactersIn(lines.map((line) => itemAsSubmitted(postedLine(line)))) > listLimits.characters,
    [lines],
  );

  function take(result: ReadResult, file?: File) {
    setReading(false);

    if (!result.ok) {
      setProblem(result.problem);

      return;
    }

    setProblem(null);
    setList(found(result, takenCodes, file));
    setShowBox(false);
  }

  function read(from: string) {
    latest.current += 1;
    take(readText(from));
  }

  async function readFile(file: File) {
    latest.current += 1;

    const mine = latest.current;

    setProblem(null);
    setReading(true);

    let result: ReadResult;

    try {
      if (file.size > listLimits.fileBytes) {
        result = { ok: false, problem: "file_too_big" };
      } else {
        const [{ readXlsx }, data] = await Promise.all([
          import("@/lib/item-list/read-xlsx"),
          file.arrayBuffer(),
        ]);

        // Let go meanwhile: unpacking it would hold up the page for a list nobody will see.
        if (latest.current !== mine) return;

        const bytes = new Uint8Array(data);

        if (isOldWorkbook(bytes)) {
          const sheet = await oldWorkbookGrid(bytes);

          result = sheet.ok ? readGrid(sheet.grid) : sheet;
        } else {
          result = readXlsx(bytes);
        }
      }
    } catch {
      result = { ok: false, problem: "unreadable_file" };
    }

    if (latest.current === mine) take(result, file);
  }

  function change(id: number, fields: Partial<LineFields>) {
    setList((current) => {
      if (current === null) return current;

      return {
        ...current,
        lines: current.lines.map((line) => (line.id === id ? { ...line, ...fields } : line)),
      };
    });
  }

  function remove(id: number) {
    setList((current) =>
      current === null
        ? current
        : { ...current, lines: current.lines.filter((line) => line.id !== id) },
    );
  }

  function toggle(id: number) {
    setList((current) => {
      if (current === null) return current;

      const open = new Set(current.open);
      if (!open.delete(id)) open.add(id);

      return { ...current, open };
    });
  }

  /** Back to the items there were, and a file still being read may not replace them. */
  function closeBox() {
    latest.current += 1;
    setReading(false);
    setShowBox(false);
  }

  function clear() {
    latest.current += 1;
    setText("");
    setProblem(null);
    setReading(false);
    setList(null);
    setShowBox(true);
  }

  const entries = lines.map((line, index): Entry => ({
    line,
    problems: problems[index],
    open: list?.open.has(line.id) ?? false,
    marked: list?.marked.get(line.id) ?? [],
  }));

  return {
    text,
    setText,
    problem,
    reading,
    showBox,
    /** Whether there is a list behind the box to go back to. */
    hasList: list !== null,
    entries,
    file: list?.file,
    lines,
    leftOut: list?.leftOut ?? 0,
    unreadRows: list?.unreadRows ?? none,
    unusedColumns: list?.unusedColumns ?? [],
    /** Whether the lines together are more than one save may hold. */
    tooLong,
    markedCount: problems.filter((each) => each.length > 0).length,
    read,
    readFile,
    change,
    remove,
    toggle,
    clear,
    markTaken: setRefusedCodes,
    openBox: () => setShowBox(true),
    closeBox,
  };
}

export type Entry = {
  line: ItemLine;
  problems: LineProblem[];
  open: boolean;
  marked: LineProblem[];
};
