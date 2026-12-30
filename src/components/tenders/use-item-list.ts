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
import { readText, type ReadList, type ReadResult } from "@/lib/item-list/read";
import { itemAsSubmitted, postedLine } from "@/lib/tenders/tender-form";

/** A client's list between arriving and being confirmed: state, so no form reset empties it. */
export type ItemList = ReturnType<typeof useItemList>;

/** Which half of the list a line is drawn in. */
type Place = "marked" | "ready";

/** Past this many, opening every marked line is a wall of inputs and not a help. */
const openAtOnce = 5;

const none: string[] = [];

type Found = ReadList & {
  /** Where a line stays while it is worked on, or the fix that moves it takes the cursor. */
  places: ReadonlyMap<number, Place>;
  open: ReadonlySet<number>;
};

function found(list: ReadList, takenCodes: string[]): Found {
  const problems = checkLines(list.lines, takenCodes);
  const marked = list.lines.filter((_line, index) => problems[index].length > 0);

  return {
    ...list,
    places: new Map(marked.map((line) => [line.id, "marked"])),
    open: new Set(marked.slice(0, openAtOnce).map((line) => line.id)),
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
  const takenCodes = useMemo(
    () => [...onTender, ...refusedCodes],
    [onTender, refusedCodes],
  );
  const [text, setText] = useState(initialText);
  const [problem, setProblem] = useState<ListProblem | null>(null);
  const [reading, setReading] = useState(false);
  const [list, setList] = useState<Found | null>(() => {
    const result = initialText === "" ? null : readText(initialText);

    return result?.ok ? found(result, takenCodes) : null;
  });
  const [showBox, setShowBox] = useState(list === null);
  // Only the latest reading may answer: a big file picked first can finish last.
  const latest = useRef(0);

  const lines = useMemo(() => list?.lines ?? [], [list]);
  const problems = useMemo(() => checkLines(lines, takenCodes), [lines, takenCodes]);
  // Counted as the server counts it, after every edit: a correction can make a list longer.
  const tooLong = useMemo(
    () =>
      charactersIn(lines.map((line) => itemAsSubmitted(postedLine(line)))) >
      listLimits.characters,
    [lines],
  );

  function take(result: ReadResult) {
    setReading(false);

    if (!result.ok) {
      setProblem(result.problem);

      return;
    }

    setProblem(null);
    setList(found(result, takenCodes));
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

        result = readXlsx(new Uint8Array(data));
      }
    } catch {
      result = { ok: false, problem: "unreadable_file" };
    }

    if (latest.current === mine) take(result);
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

  /** Open a line to work on it, holding it where it is; or put it away, letting it move. */
  function toggle(id: number, place: Place) {
    setList((current) => {
      if (current === null) return current;

      const open = new Set(current.open);
      const places = new Map(current.places);

      if (open.delete(id)) places.delete(id);
      else {
        open.add(id);
        places.set(id, place);
      }

      return { ...current, open, places };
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
    place:
      list?.places.get(line.id) ?? (problems[index].length > 0 ? "marked" : "ready"),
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
  place: Place;
};
