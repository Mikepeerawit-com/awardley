import { unzipSync, strFromU8 } from "fflate";

import { readGrid, type Grid, type ReadResult } from "./read";
import {
  columnLimit,
  gridOf,
  numberText,
  orRefused,
  Refused,
  rowLimit,
  startsWith,
  type Area,
  type GridResult,
  type SheetRow,
} from "./sheet";

/**
 * An .xlsx file, read in the browser. **The file goes nowhere**: what is saved is the
 * lines somebody confirmed. Imported only when a file is picked, so nobody who pastes a
 * list downloads any of it.
 */

/**
 * How much the parts we open may come to, unpacked. A 5 MB zip can hold gigabytes of
 * nothing, and the phone that opens it is the one that falls over.
 */
const unpackedLimit = 40 * 1024 * 1024;

export function readXlsx(data: Uint8Array): ReadResult {
  const sheet = orRefused(() => firstSheetWithContent(data));

  return sheet.ok ? readGrid(sheet.grid) : sheet;
}

/**
 * Its first sheet with something on it, as rows of text. With the rows that have nothing but formulas
 * without an answer, which a list of Items leaves out like any empty row.
 */
export function xlsxGrid(data: Uint8Array): GridResult {
  return orRefused(() => firstSheetWithContent(data, true));
}

function firstSheetWithContent(data: Uint8Array, isWithUnsolved = false): Grid {
  if (!startsWith(data, [0x50, 0x4b])) throw new Refused("unreadable_file");

  const open = opener(data);
  const workbookPath = relationsIn(open("_rels/.rels"), "").find(({ type }) =>
    type.endsWith("/officeDocument"),
  )?.path;

  if (workbookPath === undefined) throw new Refused("unreadable_file");

  const workbook = open(workbookPath);

  if (workbook === null) throw new Refused("unreadable_file");

  const folder = workbookPath.slice(0, workbookPath.lastIndexOf("/") + 1);
  const relations = relationsIn(
    open(`${folder}_rels/${workbookPath.slice(folder.length)}.rels`),
    folder,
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

    const grid = sheetGrid(xml, { strings, formats, from1904 }, isWithUnsolved);

    if (grid.rows.some(({ cells }) => cells.length > 0)) return grid;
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

// ── The workbook ─────────────────────────────────────────────────────────────────────

/** By local name, because some programs write `<x:row>` where Excel writes `<row>`. */
function elements(parent: Document | Element | null, name: string): Element[] {
  return parent === null ? [] : [...parent.getElementsByTagNameNS("*", name)];
}

type Relation = { id: string; type: string; path: string };

function relationsIn(document: Document | null, folder: string): Relation[] {
  return elements(document, "Relationship").map((relation) => ({
    id: relation.getAttribute("Id") ?? "",
    type: relation.getAttribute("Type") ?? "",
    path: resolved(relation.getAttribute("Target") ?? "", folder),
  }));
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

function sheetGrid(document: Document, book: Book, isWithUnsolved: boolean): Grid {
  const rows = new Map<number, SheetRow>();
  let previousRow = 0;

  for (const element of elements(document, "row")) {
    // Both positions are optional. Left out, a row or a cell follows the one before it.
    const at = Number(element.getAttribute("r") ?? previousRow + 1);
    const cells = new Map<number, string>();
    const unsolved = new Set<number>();
    let previousColumn = -1;

    previousRow = at;

    for (const cell of elements(element, "c")) {
      const column = columnOf(cell.getAttribute("r")) ?? previousColumn + 1;

      previousColumn = column;

      if (column >= columnLimit) break;

      const text = cellText(cell, book);

      if (text.trim() !== "") cells.set(column, text);
      else if (isUnsolved(cell)) unsolved.add(column);
    }

    // Sheets carry thousands of rows that were only ever coloured in.
    if (cells.size === 0 && !(isWithUnsolved && unsolved.size > 0)) continue;

    rows.set(at, {
      cells,
      merged: new Map(),
      unsolved,
      hidden: isOn(element.getAttribute("hidden")),
    });

    if (rows.size > rowLimit) throw new Refused("too_many_lines");
  }

  return gridOf(
    rows,
    elements(document, "mergeCell").flatMap((merge) => areaOf(merge.getAttribute("ref") ?? "")),
  );
}

function areaOf(reference: string): Area[] {
  const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(reference);

  return match === null
    ? []
    : [
        {
          left: columnNumber(match[1]),
          top: Number(match[2]),
          right: columnNumber(match[3]),
          bottom: Number(match[4]),
        },
      ];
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

  return numberText(
    value,
    book.formats[Number(cell.getAttribute("s") ?? 0)] ?? "General",
    book.from1904,
  );
}

/** A formula that kept no answer. One that came to an empty text says that it is text. */
function isUnsolved(cell: Element): boolean {
  const value = elements(cell, "v")[0];

  return (
    elements(cell, "f").length > 0 &&
    (value === undefined || (value.textContent === "" && cell.getAttribute("t") !== "str"))
  );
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
