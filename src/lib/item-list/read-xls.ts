import { CFB, read, type CellObject } from "xlsx";

import type { Grid } from "./read";
import { columnLimit, gridOf, numberText, orRefused, Refused, rowLimit, type GridResult, type SheetRow } from "./sheet";

/**
 * The .xls that Excel wrote before 2007, as the same rows of text as an .xlsx. SheetJS opens it,
 * and only what the cells show is taken: no macro, no formula, no link (ADR-0051).
 *
 * It is imported by `xls-worker.ts` and by nothing else the app draws, so the library is loaded
 * when such a file is picked.
 */
export function xlsGrid(data: Uint8Array): GridResult {
  return orRefused(() => firstSheetWithContent(data));
}

function firstSheetWithContent(data: Uint8Array): Grid {
  const file = CFB.read(data, { type: "array" });

  // The same container holds an .xlsx that is locked with a password.
  if (CFB.find(file, "EncryptedPackage")) throw new Refused("locked_file");

  const stream = CFB.find(file, "Workbook") ?? CFB.find(file, "Book");

  // One that was cut short would come back as fewer rows, and nobody would know.
  if (!stream || stream.content.length < stream.size) throw new Refused("unreadable_file");

  const { SheetNames, Sheets, Workbook } = opened(data);

  for (const [index, name] of SheetNames.entries()) {
    // The client did not mean us to see it, so it is not theirs.
    if (Workbook?.Sheets?.[index]?.Hidden) continue;

    const sheet = Sheets[name];
    const cells: (CellObject | undefined)[][] = sheet["!data"] ?? [];
    const rows = new Map<number, SheetRow>();

    cells.forEach((row, index) => {
      const filled = new Map<number, string>();

      row?.slice(0, columnLimit).forEach((cell, column) => {
        const text = cell ? cellText(cell, Workbook?.WBProps?.date1904 ?? false) : "";

        if (text.trim() !== "") filled.set(column, text);
      });

      if (filled.size === 0) return;

      rows.set(index + 1, {
        cells: filled,
        merged: new Map(),
        // This kind of file has an answer with every formula.
        unsolved: new Set(),
        hidden: sheet["!rows"]?.[index]?.hidden ?? false,
      });

      if (rows.size > rowLimit) throw new Refused("too_many_lines");
    });

    if (rows.size === 0) continue;

    return gridOf(
      rows,
      (sheet["!merges"] ?? []).map(({ s, e }) => ({
        left: s.c,
        top: s.r + 1,
        right: e.c,
        bottom: e.r + 1,
      })),
    );
  }

  throw new Refused("nothing_found");
}

function opened(data: Uint8Array) {
  try {
    return read(data, {
      type: "array",
      dense: true,
      cellNF: true,
      cellFormula: false,
      cellHTML: false,
      cellText: false,
      bookVBA: false,
    });
  } catch (error) {
    throw new Refused(
      error instanceof Error && /password/i.test(error.message) ? "locked_file" : "unreadable_file",
    );
  }
}

/** A formula is the answer it last gave, as in an .xlsx. */
function cellText({ t, v, z }: CellObject, from1904: boolean): string {
  if (v === undefined || t === "z") return "";
  if (t === "e") return "#ERROR";
  if (t === "b") return v ? "TRUE" : "FALSE";
  if (t !== "n") return String(v);

  return numberText(String(v), z === undefined ? "General" : String(z), from1904);
}
