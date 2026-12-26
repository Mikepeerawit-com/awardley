"use client";

import { useMemo, useRef, useState } from "react";

import {
  checkLines,
  listLimits,
  type ItemLine,
  type LineFields,
  type LineProblem,
  type ListProblem,
} from "@/lib/item-list/lines";
import { readText, type ReadList, type ReadResult } from "@/lib/item-list/read";

/**
 * A client's list between arriving and being confirmed.
 *
 * All of it is state here and none of it is in a form's inputs, which is what keeps it
 * through a refused save: there is nothing for a form reset to empty.
 */
export type ItemList = ReturnType<typeof useItemList>;

/** Which half of the list a line is drawn in. */
type Place = "marked" | "ready";

/** Past this many, opening every marked line is a wall of inputs and not a help. */
const openAtOnce = 5;

const none: string[] = [];

type Found = ReadList & {
  /**
   * Where a line stays while somebody is working on it, whatever its problems do. A line
   * that jumped to the other half at the keystroke that fixed it would take the cursor
   * with it.
   */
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
    unusedColumns: list?.unusedColumns ?? [],
    markedCount: problems.filter((each) => each.length > 0).length,
    read,
    readFile,
    change,
    remove,
    toggle,
    clear,
    markTaken: setRefusedCodes,
    openBox: () => setShowBox(true),
    closeBox: () => setShowBox(false),
  };
}

export type Entry = {
  line: ItemLine;
  problems: LineProblem[];
  open: boolean;
  place: Place;
};
