import { strToU8, zipSync } from "fflate";

import type { PriceSheet, PriceSheetLine } from "./price-sheet";
import type { PriceSheetWords } from "./words";

/**
 * A {@link PriceSheet} as an .xlsx file.
 *
 * Written here rather than by a library so that every part of the file is one this module
 * names: no properties with an author in them, no comments, nothing hidden. There is no
 * formula either. The totals are figures, which a phone's preview can also show.
 */
export function writePriceSheet(sheet: PriceSheet, words: PriceSheetWords): Uint8Array {
  const strings = new SharedStrings();
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${kind}.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${kind}.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="${kind}.styles+xml"/></Types>`,
    "_rels/.rels": relationships([["officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${xmlText(words.sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships([
      ["worksheet", "worksheets/sheet1.xml"],
      ["sharedStrings", "sharedStrings.xml"],
      ["styles", "styles.xml"],
    ]),
    "xl/worksheets/sheet1.xml": worksheet(sheet, words, strings),
    "xl/styles.xml": styles,
  };

  // After the worksheet, which is what fills it.
  parts["xl/sharedStrings.xml"] = strings.xml();

  return zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([path, xml]) => [
        path,
        strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`),
      ]),
    ),
    // The same sheet is the same file. A zip has no "no date".
    { mtime: new Date(2000, 0, 1) },
  );
}

const ns = "http://schemas.openxmlformats.org";
const main = `${ns}/spreadsheetml/2006/main`;
const rel = `${ns}/officeDocument/2006/relationships`;
const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml";

function relationships(targets: [type: string, target: string][]): string {
  return `<Relationships xmlns="${ns}/package/2006/relationships">${targets
    .map(([type, target], index) => `<Relationship Id="rId${index + 1}" Type="${rel}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;
}

// ── How a cell looks ────────────────────────────────────────────────────────────────

/**
 * The cell styles, in the order `cellXfs` lists them.
 *
 * `text` is Excel's own Text format (49, `@`). A string cell holding `=1+1` is already
 * text; without the format it would turn into a formula the first time somebody opened
 * the cell to edit it.
 */
const look = { plain: 0, text: 1, heading: 2, label: 3, whole: 4, decimal: 5, price: 6, money: 7, total: 8, position: 9, figureHeading: 10 };

const styles = `<styleSheet xmlns="${main}"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.0##"/><numFmt numFmtId="165" formatCode="#,##0.00##"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="11">${[
  xf(0, 0, 0),
  xf(49, 0, 0, '<alignment vertical="top" wrapText="1"/>'),
  xf(49, 1, 2, '<alignment vertical="top" wrapText="1"/>'),
  xf(49, 1, 0, '<alignment vertical="top"/>'),
  xf(3, 0, 0, '<alignment vertical="top"/>'),
  xf(164, 0, 0, '<alignment vertical="top"/>'),
  xf(165, 0, 0, '<alignment vertical="top"/>'),
  xf(4, 0, 0, '<alignment vertical="top"/>'),
  xf(4, 1, 0, '<alignment vertical="top"/>'),
  xf(3, 0, 0, '<alignment horizontal="left" vertical="top"/>'),
  xf(49, 1, 2, '<alignment horizontal="right" vertical="top" wrapText="1"/>'),
].join("")}</cellXfs></styleSheet>`;

function xf(format: number, font: number, fill: number, alignment = ""): string {
  return `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1">${alignment}</xf>`;
}

// ── The sheet ───────────────────────────────────────────────────────────────────────

/** Text, a number as its exact digits, or nothing at all. */
type Cell = { text: string; look: number } | { figure: string; look: number } | null;

type Column = {
  heading: string;
  width: number;
  /** Its heading stands over the figures, on the right. */
  figures?: true;
  cell: (line: PriceSheetLine) => Cell;
  /** What stands under this column on the last row. */
  total?: Cell;
};

function columns({ lines, totals }: PriceSheet, words: PriceSheetWords): Column[] {
  const offered: Column = {
    heading: words.offeredInstead,
    width: 28,
    cell: (line) => text(line.offeredInstead),
  };

  return [
    { heading: words.number, width: 14, cell: (line) => ({ figure: String(line.number), look: look.position }) },
    { heading: words.name, width: 32, cell: (line) => text(line.name) },
    { heading: words.specification, width: 36, cell: (line) => text(line.specification) },
    ...(lines.some((line) => line.offeredInstead !== null) ? [offered] : []),
    { heading: words.materialCode, width: 16, cell: (line) => text(line.materialCode) },
    { heading: words.clientRequestNumber, width: 16, cell: (line) => text(line.clientRequestNumber) },
    { heading: words.quantity, width: 11, figures: true, cell: (line) => quantity(line.quantity) },
    { heading: words.unit, width: 12, cell: (line) => text(line.unit) },
    {
      heading: words.unitPrice,
      width: 15,
      figures: true,
      cell: ({ unitPrice }) =>
        unitPrice === null ? null : { figure: digits(unitPrice, 4), look: look.price },
      total: { text: words.total, look: look.label },
    },
    ...(["net", "vat", "gross"] as const).map((part) => ({
      heading: words[part],
      width: 17,
      figures: true as const,
      cell: ({ amounts }: PriceSheetLine): Cell =>
        amounts === null ? null : { figure: amounts[part], look: look.money },
      total: { figure: totals[part], look: look.total },
    })),
  ];
}

function worksheet(sheet: PriceSheet, words: PriceSheetWords, strings: SharedStrings): string {
  const all = columns(sheet, words);
  const label = (name: string, value: string): Cell[] => [{ text: name, look: look.label }, text(value)];
  const rows: Cell[][] = [
    label(words.client, sheet.clientName),
    label(words.reference, sheet.reference),
    label(words.date, sheet.date),
    label(words.currency, sheet.currency),
    [],
    all.map(({ heading, figures }) => ({
      text: heading,
      look: figures ? look.figureHeading : look.heading,
    })),
    ...sheet.lines.map((line) => all.map(({ cell }) => cell(line))),
    all.map(({ total }) => total ?? null),
  ];

  return `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>${all
    .map(({ width }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("")}</cols><sheetData>${rows
    .map((cells, index) => row(cells, index + 1, strings))
    .join("")}</sheetData><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

function row(cells: Cell[], at: number, strings: SharedStrings): string {
  const written = cells.map((cell, index) => {
    if (cell === null) return "";

    // Twelve columns at the most, so one letter always names one.
    const place = `r="${String.fromCharCode(65 + index)}${at}" s="${cell.look}"`;

    return "text" in cell
      ? `<c ${place} t="s"><v>${strings.indexOf(cell.text)}</v></c>`
      : `<c ${place}><v>${cell.figure}</v></c>`;
  });

  return `<row r="${at}">${written.join("")}</row>`;
}

function text(value: string | null): Cell {
  return value === null || value === "" ? null : { text: value, look: look.text };
}

function quantity(value: number): Cell {
  return { figure: digits(value, 3), look: Number.isInteger(value) ? look.whole : look.decimal };
}

/** Plain digits, without the zeros the column adds and never as `1e-7`. */
function digits(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(/\.?0+$/, "");
}

// ── Text ────────────────────────────────────────────────────────────────────────────

class SharedStrings {
  private readonly places = new Map<string, number>();

  indexOf(value: string): number {
    const place = this.places.get(value) ?? this.places.size;

    this.places.set(value, place);

    return place;
  }

  xml(): string {
    return `<sst xmlns="${main}">${[...this.places.keys()]
      .map((value) => `<si><t xml:space="preserve">${xmlText(value)}</t></si>`)
      .join("")}</sst>`;
  }
}

/** Past this Excel calls the whole file damaged. */
const cellLimit = 32_767;

/** Text as it was typed, less the characters an XML file may not hold. */
function xmlText(value: string): string {
  return value
    .slice(0, cellLimit)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|\p{Surrogate}/gu, "")
    // Excel reads `_x0041_` in a cell as an A.
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
