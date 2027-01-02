import { strToU8, zipSync } from "fflate";

/**
 * An .xlsx file, of one sheet or more.
 *
 * Written here rather than by a library so that every part of the file is one this module
 * names: no properties with an author in them, no comments, nothing hidden. There is no
 * formula either. The totals are figures, which a phone's preview can also show.
 */
export function writeWorkbook(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const strings = new SharedStrings();
  const paths = sheets.map((_sheet, index) => `worksheets/sheet${index + 1}.xml`);
  const parts: Record<string, string> = {
    "[Content_Types].xml": `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}.sheet.main+xml"/>${paths
      .map((path) => `<Override PartName="/xl/${path}" ContentType="${kind}.worksheet+xml"/>`)
      .join("")}<Override PartName="/xl/sharedStrings.xml" ContentType="${kind}.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="${kind}.styles+xml"/></Types>`,
    "_rels/.rels": relationships([["officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets
      .map(
        ({ name }, index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships([
      ...paths.map((path): [string, string] => ["worksheet", path]),
      ["sharedStrings", "sharedStrings.xml"],
      ["styles", "styles.xml"],
    ]),
    ...Object.fromEntries(sheets.map((sheet, index) => [`xl/${paths[index]}`, worksheet(sheet, strings)])),
    "xl/styles.xml": styles,
  };

  // After the worksheets, which are what fills it.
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
export const look = { plain: 0, text: 1, heading: 2, label: 3, whole: 4, decimal: 5, price: 6, money: 7, total: 8, position: 9, figureHeading: 10, day: 11 };

const styles = `<styleSheet xmlns="${main}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.0##"/><numFmt numFmtId="165" formatCode="#,##0.00##"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="12">${[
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
  xf(166, 0, 0, '<alignment horizontal="left" vertical="top"/>'),
].join("")}</cellXfs></styleSheet>`;

function xf(format: number, font: number, fill: number, alignment = ""): string {
  return `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1">${alignment}</xf>`;
}

// ── A sheet ─────────────────────────────────────────────────────────────────────────

/** Text, a number as its exact digits, or nothing at all. */
export type Cell = { text: string; look: number } | { figure: string; look: number } | null;

export type Sheet = {
  name: string;
  /** Of its columns, in characters. */
  widths: number[];
  rows: Cell[][];
};

function worksheet({ widths, rows }: Sheet, strings: SharedStrings): string {
  return `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>${widths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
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

export function text(value: string | null): Cell {
  return value === null || value === "" ? null : { text: value, look: look.text };
}

/** Plain digits, without the zeros the column adds and never as `1e-7`. */
export function digits(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(/\.?0+$/, "");
}

/** A `yyyy-mm-dd` as the day that Excel counts, so that it can be sorted and is read as one. */
export function day(date: string): Cell {
  const count = (Date.parse(`${date}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;

  return { figure: String(count), look: look.day };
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
