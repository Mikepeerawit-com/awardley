import { listLimits, type ListProblem } from "./lines";
import type { Grid, GridRow } from "./read";

/** What a sheet is made of once its cells are text, whichever kind of file it came in. */

/** A sheet is 16,384 columns wide on paper. No list of goods is. */
export const columnLimit = 200;

/** Past this many filled rows it is over the line limit however many are headings. */
export const rowLimit = listLimits.lines * 4;

export class Refused extends Error {
  constructor(readonly problem: ListProblem) {
    super(problem);
  }
}

export type GridResult = { ok: true; grid: Grid } | { ok: false; problem: ListProblem };

/** Whatever a broken file throws, the answer is the same sentence and the same screen. */
export function orRefused(read: () => Grid): GridResult {
  try {
    return { ok: true, grid: read() };
  } catch (error) {
    return {
      ok: false,
      problem: error instanceof Refused ? error.problem : "unreadable_file",
    };
  }
}

export function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

export type SheetRow = {
  cells: Map<number, string>;
  merged: Map<number, "down" | "across">;
  unsolved: Set<number>;
  hidden: boolean;
};

/** Cells made one. Rows are counted from 1, as the sheet does, and columns from 0. */
export type Area = { left: number; top: number; right: number; bottom: number };

/** The rows that can be seen, by where they stand, with what was merged into their cells. */
export function gridOf(rows: Map<number, SheetRow>, merged: Area[]): Grid {
  // Before the hidden rows go: a value merged down from a hidden row is still the value.
  for (const area of merged) spread(area, rows);

  const inOrder = [...rows].sort(([a], [b]) => a - b);
  const visible = inOrder.filter(([, row]) => !row.hidden);

  return {
    rows: visible.map(asGridRow),
    hiddenRows: inOrder.length - visible.length,
  };
}

function spread({ left, top, right, bottom }: Area, rows: Map<number, SheetRow>): void {
  const first = rows.get(top);
  const value = first?.cells.get(left);

  if (value === undefined && !first?.unsolved.has(left)) return;

  // Over the rows that exist rather than the rows the merge claims, which can be a
  // million of them.
  for (const [at, row] of rows) {
    if (at < top || at > bottom) continue;

    for (let column = left; column <= Math.min(right, columnLimit - 1); column += 1) {
      if (at === top && column === left) continue;
      if (value === undefined) {
        row.unsolved.add(column);
        continue;
      }

      row.cells.set(column, value);
      row.merged.set(column, column === left ? "down" : "across");
    }
  }
}

function asGridRow([at, { cells, merged, unsolved }]: [number, SheetRow]): GridRow {
  const width = Math.max(-1, ...cells.keys()) + 1;

  return {
    at,
    cells: Array.from({ length: width }, (_unused, column) => cells.get(column) ?? ""),
    merged,
    unsolved,
  };
}

/**
 * A number as the reader needs it: the figure itself, without the rounding a cell is
 * drawn with — except where the format changes what the figure *is*.
 */
export function numberText(value: string, format: string, from1904: boolean): string {
  const number = Number(value);

  if (!Number.isFinite(number)) return value;

  // Colours, literal words and locale tags, none of which say what kind of number it is.
  const code = format.replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, "").split(";")[0];

  // 000042 is a code, and its zeros are part of it.
  if (/^0{2,}$/.test(code) && Number.isInteger(number) && number >= 0) {
    return String(number).padStart(code.length, "0");
  }

  // A size typed as 10-12 becomes a date in Excel. As a date it is plainly wrong on
  // screen; as 46001 it would read as a quantity.
  if (/[ymdhs]/i.test(code) && !/general/i.test(code)) return dateText(number, from1904);
  if (code.includes("%")) return `${plainNumber(number * 100)}%`;

  return plainNumber(number);
}

/** Fifteen figures, as Excel shows: 0.1 + 0.2 is stored as 0.30000000000000004. */
function plainNumber(number: number): string {
  return Number(number.toPrecision(15)).toLocaleString("en-US", {
    useGrouping: false,
    maximumFractionDigits: 15,
  });
}

function dateText(serial: number, from1904: boolean): string {
  const days = Math.floor(serial) + (from1904 ? 1462 : 0);
  const date = new Date(Date.UTC(1899, 11, 30) + days * 24 * 60 * 60 * 1000);

  return Number.isNaN(date.getTime()) ? String(serial) : date.toISOString().slice(0, 10);
}
