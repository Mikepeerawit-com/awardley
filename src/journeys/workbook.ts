import { strFromU8, unzipSync } from "fflate";
import type { Browser } from "playwright";

/**
 * Opens a downloaded .xlsx the way somebody curious would: every part of the zip, and not
 * only the cells a spreadsheet program chooses to show.
 *
 * The XML is parsed by the browser's own `DOMParser` on a blank page, and nothing here comes
 * from the app's reader or writer, so neither can hide its own mistake.
 */

/** A figure as a number and text as text, so that a price written as text is a difference. */
export type CellValue = string | number | null;

export type OpenedSheet = {
  name: string;
  /** `visible`, `hidden` or `veryHidden`. */
  state: string;
  /** From A1, each row cut after its last filled cell. */
  rows: CellValue[][];
  hiddenRowsOrColumns: number;
  formulas: number;
};

export type OpenedWorkbook = {
  sheets: OpenedSheet[];
  /** The path of every part in the file, those inside an embedded file included. */
  paths: string[];
  /**
   * Everything written anywhere in the file: each part as it is stored, its text with the
   * markup taken away, its attributes and comments, and the zip's own names and remarks.
   */
  writings: { where: string; text: string }[];
};

export async function openWorkbook(browser: Browser, bytes: Uint8Array): Promise<OpenedWorkbook> {
  const parts = unpacked(bytes, "");
  const page = await browser.newPage();

  try {
    const { sheets, read } = await page.evaluate((sources) => {
      const parse = (xml: string) => {
        const document = new DOMParser().parseFromString(xml, "application/xml");

        if (document.getElementsByTagName("parsererror").length > 0) {
          throw new Error("A part of the downloaded file is not valid XML.");
        }

        return document;
      };
      const isXml = (path: string) => /\.(xml|rels|vml)$/i.test(path);
      const source = (path: string) => {
        const part = sources.find((candidate) => candidate.path === path);

        if (part === undefined) throw new Error(`The downloaded file has no ${path}.`);

        return parse(part.text);
      };
      const all = (from: Document | Element, name: string) => [
        ...from.getElementsByTagNameNS("*", name),
      ];
      const textOf = (from: Element, name: string) =>
        all(from, name)
          .map((element) => element.textContent ?? "")
          .join("");

      const strings = all(source("xl/sharedStrings.xml"), "si").map((si) => textOf(si, "t"));
      const targets = new Map(
        all(source("xl/_rels/workbook.xml.rels"), "Relationship").map((relation) => [
          relation.getAttribute("Id"),
          relation.getAttribute("Target") ?? "",
        ]),
      );
      const columnOf = (reference: string) =>
        [...reference.replace(/\d+$/, "")].reduce(
          (total, letter) => total * 26 + letter.charCodeAt(0) - 64,
          0,
        ) - 1;

      const sheets = all(source("xl/workbook.xml"), "sheet").map((sheet) => {
        const id = [...sheet.attributes].find((each) => each.name.endsWith(":id"))?.value ?? "";
        const target = targets.get(id) ?? "";
        const document = source(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
        const rows: (string | number | null)[][] = [];

        for (const row of all(document, "row")) {
          const cells: (string | number | null)[] = [];

          for (const cell of all(row, "c")) {
            const kind = cell.getAttribute("t") ?? "n";
            const value = textOf(cell, "v");
            const at = columnOf(cell.getAttribute("r") ?? "");

            while (cells.length < at) cells.push(null);

            if (kind === "s") cells[at] = strings[Number(value)];
            else if (kind === "inlineStr") cells[at] = textOf(cell, "t");
            else if (value === "") cells[at] = null;
            else cells[at] = kind === "n" ? Number(value) : value;
          }

          const at = Number(row.getAttribute("r")) - 1;

          while (rows.length < at) rows.push([]);
          rows[at] = cells;
        }

        return {
          name: sheet.getAttribute("name") ?? "",
          state: sheet.getAttribute("state") ?? "visible",
          rows,
          hiddenRowsOrColumns: [...all(document, "row"), ...all(document, "col")].filter(
            (each) =>
              /^(1|true)$/.test(each.getAttribute("hidden") ?? "") ||
              each.getAttribute("ht") === "0" ||
              each.getAttribute("width") === "0",
          ).length,
          formulas: all(document, "f").length,
        };
      });

      const read = sources.flatMap(({ path, text }) => {
        if (!isXml(path)) return [];

        const document = parse(text);
        const attributes = all(document, "*").flatMap((element) =>
          [...element.attributes].map((attribute) => attribute.value),
        );

        return [
          // Joined with nothing, so a name split over two runs of formatting is whole again.
          { where: `${path} (text)`, text: document.documentElement.textContent ?? "" },
          { where: `${path} (attributes)`, text: attributes.join("\n") },
        ];
      });

      return { sheets, read };
    }, parts);

    return {
      sheets,
      paths: parts.map(({ path }) => path),
      writings: [
        ...parts.map(({ path, text }) => ({ where: path, text })),
        ...read,
        { where: "the zip itself", text: strFromU8(bytes) },
      ],
    };
  } finally {
    await page.close();
  }
}

function unpacked(bytes: Uint8Array, inside: string): { path: string; text: string }[] {
  return Object.entries(unzipSync(bytes)).flatMap(([path, part]) => {
    const isZip = part[0] === 0x50 && part[1] === 0x4b;

    return [
      { path: `${inside}${path}`, text: strFromU8(part) },
      ...(isZip ? unpacked(part, `${inside}${path}/`) : []),
    ];
  });
}

/**
 * Which of `figures` are written in `text`: with or without thousands commas, to all their
 * decimals, to two, or, for a total of 100,000 or more, to the whole unit as the totals bar
 * draws it. Smaller whole numbers are left out: four digits can be a piece of an id.
 *
 * Whole numbers are compared and not pieces of text, so 12.35 is not found in 112.35.
 */
export function figuresIn(text: string, figures: number[]): number[] {
  const written = [
    ...text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?(?!\d)|\d+(?:\.\d+)?/g),
  ].map(([figure]) => Number(figure.replace(/,/g, "")));

  return figures.filter((figure) => {
    const rounded = [Number(figure.toFixed(2)), ...(figure >= 100_000 ? [Math.round(figure)] : [])];

    return written.some((each) => Math.abs(each - figure) < 0.00005 || rounded.includes(each));
  });
}

/** Every place in the file that says one of `words`, in any case, or holds one of `figures`. */
export function findSecrets(
  { writings }: OpenedWorkbook,
  { words, figures }: { words: string[]; figures: number[] },
): string[] {
  return writings.flatMap(({ where, text }) => {
    const lower = text.toLowerCase();

    return [
      ...words.filter((word) => lower.includes(word.toLowerCase())),
      ...figuresIn(text, figures),
    ].map((secret) => `${String(secret)} in ${where}`);
  });
}
