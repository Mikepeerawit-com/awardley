import { strToU8, zipSync } from "fflate";

/**
 * A small .xlsx, made in memory. The tests write the sheet's own XML, because the odd
 * shapes real programs save are the thing under test and a library would tidy them away.
 */

const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

export type SheetXml = { data: string; after?: string; state?: string };

export function workbook(
  sheets: SheetXml[],
  { strings = [], styles, extra = {} }: {
    /** The inside of each `<si>`. */
    strings?: string[];
    /** Number format codes, one cell style each, from style 0. */
    styles?: string[];
    /** Parts to add or replace, by path. */
    extra?: Record<string, string>;
  } = {},
): Uint8Array {
  const parts: Record<string, string> = {
    "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${relationships}"><sheets>${sheets
      .map(
        ({ state }, index) =>
          `<sheet name="S${index}" sheetId="${index + 1}"${state ? ` state="${state}"` : ""} r:id="s${index}"/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_sheet, index) =>
          `<Relationship Id="s${index}" Type="${relationships}/worksheet" Target="worksheets/sheet${index}.xml"/>`,
      )
      .join("")}<Relationship Id="strings" Type="${relationships}/sharedStrings" Target="/xl/sharedStrings.xml"/><Relationship Id="styles" Type="${relationships}/styles" Target="styles.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst xmlns="${main}">${strings.map((text) => `<si>${text}</si>`).join("")}</sst>`,
    "xl/styles.xml": `<styleSheet xmlns="${main}"><numFmts>${(styles ?? [])
      .map((code, index) => `<numFmt numFmtId="${200 + index}" formatCode="${code.replace(/"/g, "&quot;")}"/>`)
      .join("")}</numFmts><cellXfs>${(styles ?? ["General"])
      .map((_code, index) => `<xf numFmtId="${styles ? 200 + index : 0}"/>`)
      .join("")}</cellXfs></styleSheet>`,
  };

  sheets.forEach(({ data, after = "" }, index) => {
    parts[`xl/worksheets/sheet${index}.xml`] =
      `<worksheet xmlns="${main}"><sheetData>${data}</sheetData>${after}</worksheet>`;
  });

  return zipSync(
    Object.fromEntries(
      Object.entries({ ...parts, ...extra }).map(([path, text]) => [path, strToU8(text)]),
    ),
  );
}

/** One row of text and numbers, the way most programs would write it. */
export function row(cells: (string | number)[], attributes = ""): string {
  return `<row ${attributes}>${cells
    .map((cell) =>
      typeof cell === "number"
        ? `<c><v>${cell}</v></c>`
        : `<c t="inlineStr"><is><t>${cell}</t></is></c>`,
    )
    .join("")}</row>`;
}
