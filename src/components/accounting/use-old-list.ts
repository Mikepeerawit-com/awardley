"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { importInvoicesAction, usedNumbersAction } from "@/app/actions/accounting";
import { useShownOrg } from "@/components/shown-org";
import type { ImportView } from "@/lib/accounting/load";
import {
  checkedList,
  fixesWithout,
  neededColumns,
  oldColumns,
  oldSheet,
  toRemember,
  type Fix,
  type Matched,
  type OldColumn,
  type OldRow,
  type OldSheet,
  type UsedNumber,
} from "@/lib/accounting/old-list";
import type { AccountingProblem, AskedImport } from "@/lib/accounting/save";
import { listLimits, type ListProblem } from "@/lib/item-list/lines";
import { isOldWorkbook, oldWorkbookGrid } from "@/lib/item-list/old-workbook";
import type { GridResult } from "@/lib/item-list/sheet";

/** What is picked, and everything a person said of it. It is in the browser until it goes in. */
type Picked = {
  /** This page's own mark of the import, so that the same one sent twice goes in once. */
  request: string;
  /** Which of the files that came to the page it is. What was asked about one is not said of the next. */
  file: number;
  name: string;
  sheet: OldSheet;
  matched: Matched;
  prefix: string | null;
  withVat: boolean;
  fixes: Record<number, Fix>;
  /** The rows that went in already, by their place in the file. */
  saved: OldRow[];
  /** The total that was agreed with although the rows come to another. */
  accepted: string | null;
};

/** What is sent to be saved, and the rows of the page that it is made of. */
type Sent = { asked: AskedImport; rows: OldRow[] };

/** An old sales list between being picked and being saved. The file itself goes nowhere. */
export function useOldList(view: ImportView) {
  const shownOrgId = useShownOrg();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<ListProblem | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [used, setUsed] = useState<{ of: string; numbers: UsedNumber[] }>({ of: "", numbers: [] });
  const [added, setAdded] = useState<number | null>(null);
  const [refused, setRefused] = useState<AccountingProblem | "unanswered" | null>(null);
  const [unanswered, setUnanswered] = useState<Sent | null>(null);
  const [isImporting, startImporting] = useTransition();
  // Only the latest reading may answer: a big file picked first can finish last.
  const latest = useRef(0);
  /** Counts the files that came to the page, so that an answer stays with the one it is about. */
  const shown = useRef(0);

  const list = useMemo(
    () =>
      picked &&
      checkedList(picked.sheet, {
        ...picked,
        clients: view.clients,
        used: used.numbers,
        today: view.today,
      }),
    [picked, used, view],
  );
  const numbers = JSON.stringify([...new Set(list?.rows.map(({ number }) => number))]);

  useEffect(() => {
    let isLast = true;
    const answer = (found?: UsedNumber[]) => {
      if (isLast) setUsed((now) => ({ of: numbers, numbers: found ?? now.numbers }));
    };

    // Without an answer the import still looks for itself, and says so.
    if (numbers !== "[]") usedNumbersAction(JSON.parse(numbers)).then(answer, () => answer());

    return () => {
      isLast = false;
    };
  }, [numbers]);

  // While nobody knows what went in, nothing is changed and the same is asked again. A refusal says
  // nothing of the time before it.
  const isHeld = isImporting || unanswered !== null;

  async function pick(file: File) {
    if (isHeld) return;

    latest.current += 1;

    const mine = latest.current;

    setProblem(null);
    setIsReading(true);

    const read = await gridIn(file).catch(
      (): GridResult => ({ ok: false, problem: "unreadable_file" }),
    );

    if (latest.current !== mine) return;

    setIsReading(false);

    if (!read.ok) {
      setProblem(read.problem);

      return;
    }

    const sheet = oldSheet(read.grid, view.remembered);

    if (sheet.rows.length === 0 || sheet.rows.length > listLimits.lines) {
      setProblem(sheet.rows.length === 0 ? "nothing_found" : "too_many_lines");

      return;
    }

    shown.current += 1;
    setRefused(null);
    setUnanswered(null);
    setAdded(null);
    setPicked({
      request: crypto.randomUUID(),
      file: shown.current,
      name: file.name,
      sheet,
      matched: sheet.matched,
      prefix: null,
      withVat: true,
      fixes: {},
      saved: [],
      accepted: null,
    });
  }

  const set = (fields: Partial<Picked>) => {
    setRefused(null);
    setPicked((now) => now && { ...now, ...fields });
  };
  const ready = list?.rows.filter(({ state }) => state === "ready") ?? [];

  return {
    picked,
    list,
    ready,
    problem,
    isReading,
    pick,
    set,
    /** The columns that are still to be found before a row can be read. */
    missing: picked ? neededColumns.filter((column) => picked.matched[column] === null) : [],
    isChecking: list !== null && numbers !== "[]" && used.of !== numbers,
    match(column: OldColumn, at: number | null) {
      if (!picked) return;

      // One column of the file is one thing. Taken for this, it is no longer the other.
      const other = oldColumns.find((each) => at !== null && picked.matched[each] === at);
      const changed = [column, ...(other ? [other] : [])];

      set({
        matched: { ...picked.matched, ...(other && { [other]: null }), [column]: at },
        // What a person said was of what stood there, and is asked again.
        fixes: fixesWithout(picked.fixes, changed),
        prefix: changed.includes("number") ? null : picked.prefix,
      });
    },
    fix(rows: number[], fix: Fix) {
      if (!picked) return;

      set({
        fixes: {
          ...picked.fixes,
          ...Object.fromEntries(rows.map((at) => [at, { ...picked.fixes[at], ...fix }])),
        },
      });
    },
    /** How many went in last. */
    added,
    refused,
    isImporting,
    isHeld,
    bringIn() {
      if (!picked || !list || isReading) return;

      const its = shown.current;
      const sent = unanswered ?? {
        rows: ready,
        asked: {
          request: picked.request,
          fileName: picked.name,
          waiting: list.rows.filter(({ state }) => state === "waiting").length,
          withVat: picked.withVat,
          columns: toRemember(picked.sheet, picked.matched),
          prefix: picked.prefix ?? "",
          rows: ready.map((row) => ({
            at: row.at,
            clientId: row.clientId!,
            number: row.number,
            poNumber: row.said.poNumber,
            invoicedOn: row.invoicedOn!,
            dueOn: row.dueOn,
            total: row.total!,
            paid: row.paid,
            paidOn: row.paidOn,
          })),
        },
      };

      setRefused(null);
      startImporting(async () => {
        const answer = await importInvoicesAction({ shownOrgId, asked: sent.asked }).catch(() => ({
          error: "unanswered" as const,
        }));

        // About a list that is not on the page any more.
        if (shown.current !== its) return;

        if ("error" in answer) {
          setRefused(answer.error);
          if (answer.error === "unanswered") setUnanswered(sent);

          return;
        }

        const numbers = sent.rows.map(({ number }) => number.toLowerCase());
        const isIn = (row: OldRow) =>
          answer.used.some(
            (one) => one.number === row.number.toLowerCase() && one.clientId === row.clientId,
          );

        setUnanswered(null);
        setAdded((before) => (before ?? 0) + answer.added);
        // What was passed over says by this why, and what went in is known.
        setUsed((now) => ({
          ...now,
          numbers: [...now.numbers.filter(({ number }) => !numbers.includes(number)), ...answer.used],
        }));
        // What waited can go in later, as an import of its own.
        set({ request: crypto.randomUUID(), saved: [...picked.saved, ...sent.rows.filter(isIn)] });
      });
    },
  };
}

export type OldListOnPage = ReturnType<typeof useOldList>;

async function gridIn(file: File): Promise<GridResult> {
  if (file.size > listLimits.fileBytes) return { ok: false, problem: "file_too_big" };

  const data = new Uint8Array(await file.arrayBuffer());

  // By what is in it. Only an old one has the library loaded for it.
  return isOldWorkbook(data)
    ? oldWorkbookGrid(data)
    : (await import("@/lib/item-list/read-xlsx")).xlsxGrid(data);
}
