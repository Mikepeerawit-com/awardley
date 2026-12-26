import { unzipSync, strFromU8 } from "fflate";

import { listLimits, type ListProblem } from "./lines";
import { readGrid, type Grid, type GridRow, type ReadResult } from "./read";

/**
 * An .xlsx file, read in the browser. **The file goes nowhere**: what is saved is the
 * lines somebody confirmed, and the workbook is dropped when this returns.
 *
 * An .xlsx is a zip of XML. fflate opens the zip, the browser's own parser reads the XML,
 * and this file knows the few parts of the format a list of goods uses.
 *
 * Imported only when a file is picked, so nobody who pastes a list downloads any of it.
 */

/**
 * How much the parts we open may come to, unpacked. A 5 MB zip can hold gigabytes of
 * nothing, and the phone that opens it is the one that falls over.
 */
const unpackedLimit = 40 * 1024 * 1024;

/** A sheet is 16,384 columns wide on paper. No list of goods is. */
const columnLimit = 200;

/** Past this many filled rows it is over the line limit however many are headings. */
const rowLimit = listLimits.lines * 4;

class Refused extends Error {
  constructor(readonly problem: ListProblem) {
    super(problem);
  }
}

export function readXlsx(data: Uint8Array): ReadResult {
  try {
    return readGrid(firstSheetWithContent(data));
  } catch (error) {
    // Whatever a broken file throws, the answer is the same sentence and the same screen.
    return {
      ok: false,
      problem: error instanceof Refused ? error.problem : "unreadable_file",
    };
  }
}

function firstSheetWithContent(data: Uint8Array): Grid {
  // The container of the old .xls — and of an .xlsx locked with a password, which is why
  // the sentence for this one mentions both.
  if (startsWith(data, [0xd0, 0xcf, 0x11, 0xe0])) throw new Refused("old_file");
  if (!startsWith(data, [0x50, 0x4b])) throw new Refused("unreadable_file");

  const open = opener(data);
  const workbookPath = target(open("_rels/.rels"), "", (type) =>
    type.endsWith("/officeDocument"),
  )[0]?.path;

  if (workbookPath === undefined) throw new Refused("unreadable_file");

  const workbook = open(workbookPath);

  if (workbook === null) throw new Refused("unreadable_file");

  const folder = workbookPath.slice(0, workbookPath.lastIndexOf("/") + 1);
  const relations = target(
    open(`${folder}_rels/${workbookPath.slice(folder.length)}.rels`),
    folder,
    () => true,
  );
  const part = (kind: string) =>
    relations.find(({ type }) => type.endsWith(`/${kind}`))?.path ?? null;
  const strings = sharedStrings(openIf(open, part("sharedStrings")));
  const formats = numberFormats(openIf(open, part("styles")));
  const from1904 = isOn(elements(workbook, "workbookPr")[0]?.getAttribute("date1904"));

  for (const sheet of elements(workbook, "sheet")) {
    // `hidden` and `veryHidden`. The client did not mean us to see it, so it is not theirs.
    if ((sheet.getAttribute("state") ?? "visible") !== "visible") continue;

    const id = [...sheet.attributes].find(
      (attribute) => attribute.localName === "id" && attribute.name !== "id",
    )?.value;
    const relation = relations.find((candidate) => candidate.id === id);

    // A chart can have a tab of its own.
    if (!relation?.type.endsWith("/worksheet")) continue;

    const xml = open(relation.path);

    if (xml === null) continue;

    const grid = sheetGrid(xml, { strings, formats, from1904 });

    if (grid.rows.length > 0) return grid;
  }

  throw new Refused("nothing_found");
}

// ── The zip ──────────────────────────────────────────────────────────────────────────

type Open = (path: string) => Document | null;

/** Opens one part at a time, and keeps count of what they came to. */
function opener(data: Uint8Array): Open {
  let unpacked = 0;

  return (path) => {
    const wanted = path.toLowerCase();
    const files = unzipSync(data, {
      filter: (file) => {
        if (file.name.replace(/^\//, "").toLowerCase() !== wanted) return false;

        // The size the zip states, and it is a ceiling and not only a claim: fflate
        // unpacks into a buffer of exactly this many bytes.
        unpacked += file.originalSize;

        if (unpacked > unpackedLimit) throw new Refused("file_too_big");

        return true;
      },
    });
    const [bytes] = Object.values(files);

    return bytes === undefined ? null : parseXml(bytes);
  };
}

function openIf(open: Open, path: string | null): Document | null {
  return path === null ? null : open(path);
}

function parseXml(bytes: Uint8Array): Document {
  const text = decode(bytes);

  // No workbook declares a document type; what does is trying to expand entities.
  if (/<!DOCTYPE/i.test(text)) throw new Refused("unreadable_file");

  const document = new DOMParser().parseFromString(text, "application/xml");

  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new Refused("unreadable_file");
  }

  return document;
}

function decode(bytes: Uint8Array): string {
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(bytes);
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(bytes);

  return strFromU8(bytes).replace(/^\uFEFF/, "");
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

// ── The workbook ─────────────────────────────────────────────────────────────────────

/** By local name, because some programs write `<x:row>` where Excel writes `<row>`. */
function elements(parent: Document | Element | null, name: string): Element[] {
  return parent === null ? [] : [...parent.getElementsByTagNameNS("*", name)];
}

type Relation = { id: string; type: string; path: string };

function target(
  relations: Document | null,
  folder: string,
  wanted: (type: string) => boolean,
): Relation[] {
  return elements(relations, "Relationship")
    .map((relation) => ({
      id: relation.getAttribute("Id") ?? "",
      type: relation.getAttribute("Type") ?? "",
      path: resolved(relation.getAttribute("Target") ?? "", folder),
    }))
    .filter(({ type }) => wanted(type));
}

function resolved(path: string, folder: string): string {
  const parts: string[] = [];

  for (const step of (path.startsWith("/") ? path : folder + path).split("/")) {
    if (step === "..") parts.pop();
    else if (step !== "" && step !== ".") parts.push(step);
  }

  return parts.join("/");
}

function sharedStrings(document: Document | null): string[] {
  return elements(document, "si").map(richText);
}

/** The words of a cell, whatever they are painted in — and not the reading printed above them. */
function richText(parent: Element): string {
  return elements(parent, "t")
    .filter((text) => (text.parentNode as Element | null)?.localName !== "rPh")
    .map((text) => text.textContent ?? "")
    .join("")
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_all, code: string) =>
      String.fromCharCode(parseInt(code, 16)),
    );
}

/** The number format behind each cell style, in the order cells refer to them. */
function numberFormats(document: Document | null): string[] {
  const custom = new Map(
    elements(document, "numFmt").map((format) => [
      format.getAttribute("numFmtId"),
      format.getAttribute("formatCode") ?? "",
    ]),
  );

  return elements(elements(document, "cellXfs")[0] ?? null, "xf").map((style) => {
    const id = style.getAttribute("numFmtId") ?? "0";

    return custom.get(id) ?? builtInFormat(Number(id));
  });
}

function builtInFormat(id: number): string {
  // Only the kinds that change what a number means. The rest are how it is drawn.
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 58)) {
    return "yyyy-mm-dd";
  }

  return id === 9 || id === 10 ? "0%" : "General";
}

// ── The sheet ────────────────────────────────────────────────────────────────────────

type Book = { strings: string[]; formats: string[]; from1904: boolean };

type SheetRow = {
  cells: Map<number, string>;
  merged: Map<number, "down" | "across">;
  hidden: boolean;
};

function sheetGrid(document: Document, book: Book): Grid {
  const rows = new Map<number, SheetRow>();
  let previousRow = 0;

  for (const element of elements(document, "row")) {
    // Both positions are optional. Left out, a row or a cell follows the one before it.
    const at = Number(element.getAttribute("r") ?? previousRow + 1);
    const cells = new Map<number, string>();
    let previousColumn = -1;

    previousRow = at;

    for (const cell of elements(element, "c")) {
      const column = columnOf(cell.getAttribute("r")) ?? previousColumn + 1;

      previousColumn = column;

      if (column >= columnLimit) break;

      const text = cellText(cell, book);

      if (text.trim() !== "") cells.set(column, text);
    }

    // Sheets carry thousands of rows that were only ever coloured in.
    if (cells.size === 0) continue;

    rows.set(at, { cells, merged: new Map(), hidden: isOn(element.getAttribute("hidden")) });

    if (rows.size > rowLimit) throw new Refused("too_many_lines");
  }

  // Before the hidden rows go: a value merged down from a hidden row is still the value.
  for (const merge of elements(document, "mergeCell")) {
    spread(merge.getAttribute("ref") ?? "", rows);
  }

  const inOrder = [...rows].sort(([a], [b]) => a - b).map(([, row]) => row);
  const visible = inOrder.filter((row) => !row.hidden);

  return {
    rows: visible.map(asGridRow),
    hiddenRows: inOrder.length - visible.length,
  };
}

function spread(reference: string, rows: Map<number, SheetRow>): void {
  const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(reference);

  if (!match) return;

  const [left, top] = [columnNumber(match[1]), Number(match[2])];
  const [right, bottom] = [
    Math.min(columnNumber(match[3]), columnLimit - 1),
    Number(match[4]),
  ];
  const value = rows.get(top)?.cells.get(left);

  if (value === undefined) return;

  // Over the rows that exist rather than the rows the merge claims, which can be a
  // million of them.
  for (const [at, row] of rows) {
    if (at < top || at > bottom) continue;

    for (let column = left; column <= right; column += 1) {
      if (at === top && column === left) continue;

      row.cells.set(column, value);
      row.merged.set(column, column === left ? "down" : "across");
    }
  }
}

function asGridRow({ cells, merged }: SheetRow): GridRow {
  const width = Math.max(...cells.keys()) + 1;

  return {
    cells: Array.from({ length: width }, (_unused, column) => cells.get(column) ?? ""),
    merged,
  };
}

function cellText(cell: Element, book: Book): string {
  const type = cell.getAttribute("t") ?? "n";

  if (type === "inlineStr") return richText(cell);

  // A formula keeps the answer it last gave beside it. One that kept none is an empty
  // cell: working it out here would be a figure nobody at the client's end has seen.
  const value = elements(cell, "v")[0]?.textContent ?? "";

  if (value === "") return "";
  if (type === "s") return book.strings[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  if (type !== "n") return value;

  return numberText(value, book.formats[Number(cell.getAttribute("s") ?? 0)] ?? "General", book);
}

/**
 * A number as the reader needs it: the figure itself, without the rounding a cell is
 * drawn with — except where the format changes what the figure *is*.
 */
function numberText(value: string, format: string, book: Book): string {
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
  if (/[ymdhs]/i.test(code) && !/general/i.test(code)) return dateText(number, book.from1904);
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

function columnOf(reference: string | null): number | null {
  const letters = /^[A-Z]+/.exec(reference ?? "")?.[0];

  return letters === undefined ? null : columnNumber(letters);
}

function columnNumber(letters: string): number {
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function isOn(value: string | null | undefined): boolean {
  return value === "1" || value === "true";
}
