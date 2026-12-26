import {
  charactersIn,
  listLimits,
  parseQuantity,
  plainForms,
  withoutInvisibles,
  type ItemLine,
  type LineFields,
  type ListProblem,
} from "./lines";
import {
  columnNamed,
  isTotal,
  isUnit,
  unitInHeading,
  type Column,
} from "./words";

/**
 * A client's list, read into lines. Plain code and nothing else: no network, no clock, no
 * translated words, and no opinion about whether a line is good enough — that is
 * `checkLines`.
 *
 * **Nothing here fills a gap.** A quantity or a unit that is not plainly written comes
 * back empty, or as written, and the line is marked.
 */

/** One row of a table, with the cells a merge filled in rather than somebody typing. */
export type GridRow = {
  cells: string[];
  /**
   * Cells a merged cell reaches into, by column. `down` carries a value to the rows below
   * it, `across` to the columns beside it.
   */
  merged?: ReadonlyMap<number, "down" | "across">;
};

export type Grid = {
  rows: GridRow[];
  /** Rows with something in them that the file hides. */
  hiddenRows?: number;
};

export type ReadList = {
  lines: ItemLine[];
  /** Rows that were not turned into lines: hidden, totals, repeated headings, stray notes. */
  leftOut: number;
  /** Headings of columns that hold something and that an Item has no field for. */
  unusedColumns: string[];
};

export type ReadResult = ({ ok: true } & ReadList) | { ok: false; problem: ListProblem };

const blank: LineFields = {
  productName: "",
  description: "",
  quantity: "",
  unit: "",
  materialCode: "",
  clientRequestNumber: "",
};

/** Whatever was pasted or typed: rows copied from a spreadsheet, or plain lines. */
export function readText(text: string): ReadResult {
  const clean = withoutInvisibles(text).replace(/\r\n?/g, "\n");

  if (clean.includes("\t")) {
    return readGrid({ rows: splitTabbed(clean).map((cells) => ({ cells })) });
  }

  return finished(plainLines(clean.split("\n")), 0, []);
}

export function readGrid(grid: Grid): ReadResult {
  const rows = grid.rows
    .map((row) => ({ ...row, cells: row.cells.map(cleanCell) }))
    .filter((row) => ownCells(row).some((cell) => cell !== ""));
  const hidden = grid.hiddenRows ?? 0;

  if (rows.length === 0) return { ok: false, problem: "nothing_found" };

  const heading = findHeading(rows);

  if (heading === null) {
    const used = new Set(rows.flatMap((row) => filledColumns(row)));

    // One column is not a table. It is a list of sentences that happens to be in cells.
    if (used.size === 1) {
      const [only] = used;

      return finished(plainLines(rows.map((row) => row.cells[only] ?? "")), hidden, []);
    }

    return finished(withoutHeadings(rows), hidden, []);
  }

  return underHeadings(rows, heading, hidden);
}

// ── Tables with headings ─────────────────────────────────────────────────────────────

type Heading = {
  /** First row of data. */
  dataFrom: number;
  columns: Map<number, Column>;
  labels: Map<number, string>;
};

/** How far down a sheet its headings may start, past a letterhead and a title. */
const headingWithin = 30;

function findHeading(rows: GridRow[]): Heading | null {
  let best: { at: number; score: number } | null = null;

  for (let at = 0; at < Math.min(rows.length, headingWithin); at += 1) {
    const named = namesIn(rows[at]);
    const kinds = new Set([...named.values()].filter((column) => column !== "ignored"));

    // Two fields, one of which says what the thing is. A row of data can contain the
    // word "set"; it does not contain two headings.
    if (
      kinds.size < 2 ||
      !(kinds.has("productName") || kinds.has("description") || kinds.has("materialCode"))
    ) {
      continue;
    }

    if (best === null || kinds.size > best.score) best = { at, score: kinds.size };
  }

  if (best === null) return null;

  // Headings in two rows — two languages, or "Quantity" over "Ordered" and "Unit". The
  // lower row is nearer the figures, so it has the last word.
  let first = best.at;
  let last = best.at;

  if (first > 0 && allHeadings(rows[first - 1])) first -= 1;
  if (last + 1 < rows.length && allHeadings(rows[last + 1])) last += 1;

  const columns = new Map<number, Column>();
  const labels = new Map<number, string>();

  for (let at = first; at <= last; at += 1) {
    for (const [index, column] of namesIn(rows[at])) columns.set(index, column);

    rows[at].cells.forEach((cell, index) => {
      if (cell === "" || labels.get(index)?.includes(cell)) return;

      labels.set(index, [labels.get(index), cell].filter(Boolean).join(" "));
    });
  }

  return { dataFrom: last + 1, columns, labels };
}

function namesIn(row: GridRow): Map<number, Column> {
  const named = new Map<number, Column>();

  row.cells.forEach((cell, index) => {
    const column = columnNamed(cell);

    if (column !== null) named.set(index, column);
  });

  return named;
}

function allHeadings(row: GridRow): boolean {
  // Its own cells: a title merged across the sheet is one cell, however wide it is drawn.
  const filled = ownCells(row).filter((cell) => cell !== "");

  return filled.length > 1 && filled.every((cell) => columnNamed(cell) !== null);
}

function underHeadings(rows: GridRow[], heading: Heading, hidden: number): ReadResult {
  const data = rows.slice(heading.dataFrom);
  const columns = new Map(heading.columns);

  // A column called "Item" or "Item no." is as often 1, 2, 3 as it is the thing itself.
  for (const [index, column] of columns) {
    if (
      (column === "productName" || column === "materialCode") &&
      countsUp(data.map((row) => row.cells[index] ?? ""))
    ) {
      columns.set(index, "ignored");
    }
  }

  const has = (column: Column) => [...columns.values()].includes(column);

  // "Description, Qty, Unit" is a whole list. The description is the name.
  if (!has("productName")) {
    const [index] = [...columns].find(([, column]) => column === "description") ?? [];

    if (index !== undefined) columns.set(index, "productName");
  }

  const of = (column: Column) =>
    [...columns].filter(([, named]) => named === column).map(([index]) => index);

  const statedUnit = of("quantity")
    .map((index) => unitInHeading(heading.labels.get(index) ?? ""))
    .find((unit) => unit !== "");

  const lines: LineFields[] = [];
  let leftOut = hidden;

  for (const row of data) {
    const own = row.cells.map((cell, index) => (row.merged?.has(index) ? "" : cell));

    if (isRepeatedHeading(row, heading) || isTotalsRow(own, of("productName"))) {
      leftOut += 1;
      continue;
    }

    const field = (column: Column) =>
      distinct(
        of(column).map((index) => {
          const merge = row.merged?.get(index);

          // A quantity merged over three rows is one figure for three things, and
          // giving it to each of them would order three times as much.
          if (merge === "across" || (merge === "down" && column === "quantity")) return "";

          return row.cells[index] ?? "";
        }),
      );

    const line: LineFields = {
      productName: field("productName").filter(notAnError).join(" / "),
      description: field("description").filter(notAnError).join(" / "),
      materialCode: field("materialCode").filter(notAnError).join(" / "),
      clientRequestNumber: field("clientRequestNumber").filter(notAnError).join(" / "),
      unit: field("unit").filter(notAnError).join(" / "),
      // Two different quantities for one line stay two, which nothing will read as one.
      quantity: field("quantity").join(" / "),
    };

    const typed = [...columns].some(
      ([index, column]) => column !== "ignored" && (own[index] ?? "") !== "",
    );

    // Something is written on the row, and none of it under a heading an Item has.
    if (!typed) {
      leftOut += 1;
      continue;
    }

    lines.push(withUnitApart(line, statedUnit));
  }

  const unusedColumns = [...heading.labels]
    .filter(([index]) => {
      const column = columns.get(index);

      return (
        (column === undefined || column === "ignored") &&
        data.some((row) => (row.cells[index] ?? "") !== "") &&
        !countsUp(data.map((row) => row.cells[index] ?? ""))
      );
    })
    .map(([, label]) => label);

  return finished(lines, leftOut, distinct(unusedColumns));
}

/** `50 boxes` in the quantity column is a quantity and a unit, unless a unit column disagrees. */
function withUnitApart(line: LineFields, statedUnit?: string): LineFields {
  const split = splitQuantity(line.quantity);

  if (split === null) {
    return line.unit === "" && statedUnit ? { ...line, unit: statedUnit } : line;
  }

  if (line.unit === "" || sameWord(line.unit, split.unit)) {
    return { ...line, quantity: split.quantity, unit: split.unit };
  }

  return line;
}

function splitQuantity(cell: string): { quantity: string; unit: string } | null {
  const plain = plainForms(cell);
  const match = /^(\d[\d,. ]*?)\s*([^\d\s,.].*)$/.exec(plain);

  if (
    !match ||
    parseQuantity(match[1]) === null ||
    !isUnit(match[2], { measures: true })
  ) {
    return null;
  }

  return { quantity: match[1], unit: cell.slice(plain.length - match[2].length).trim() };
}

function isRepeatedHeading(row: GridRow, heading: Heading): boolean {
  const filled = filledColumns(row);

  return (
    filled.length > 1 &&
    filled.every((index) => {
      const label = heading.labels.get(index);

      return label !== undefined && label.includes(row.cells[index]);
    })
  );
}

function isTotalsRow(own: string[], nameColumns: number[]): boolean {
  const first = own.find((cell) => cell !== "") ?? "";

  return (
    isTotal(first) &&
    nameColumns.every((index) => (own[index] ?? "") === "" || isTotal(own[index]))
  );
}

// ── Tables without headings ──────────────────────────────────────────────────────────

/**
 * Columns worked out from what is in them, and only where one answer is possible. Two
 * columns of numbers might be a quantity and a price in either order, so neither is
 * taken; whatever could not be placed goes into the description, where it can be seen.
 */
function withoutHeadings(rows: GridRow[]): LineFields[] {
  const width = Math.max(...rows.map((row) => row.cells.length));
  const cellAt = (row: GridRow, index: number) =>
    row.merged?.get(index) === "across" ? "" : (row.cells[index] ?? "");
  const all = Array.from({ length: width }, (_unused, index) => ({
    index,
    cells: rows.map((row) => cellAt(row, index)),
  })).filter(({ cells }) => cells.some((cell) => cell !== ""));

  const columns = all.filter(({ cells }) => !countsUp(cells));
  const every = (cells: string[], test: (cell: string) => boolean) =>
    cells.filter((cell) => cell !== "").every(test);

  const numeric = columns.filter(({ cells }) =>
    every(
      cells,
      (cell) => (parseQuantity(cell) !== null && !looksLikeCode(cell)) || splitQuantity(cell) !== null,
    ),
  );
  const quantity = numeric.length === 1 ? numeric[0].index : null;
  const units = columns.filter(({ cells }) =>
    every(cells, (cell) => isUnit(cell, { measures: true })),
  );
  const unit = units.length === 1 ? units[0].index : null;

  const others = columns.filter(({ index }) => index !== quantity && index !== unit);
  const name =
    others.find(({ cells }) => {
      const filled = cells.filter((cell) => cell !== "");

      return filled.filter(looksLikeWords).length * 2 > filled.length;
    })?.index ?? null;

  return rows.map((row) =>
    withUnitApart({
      ...blank,
      productName: name === null ? "" : cellAt(row, name),
      quantity:
        quantity === null || row.merged?.get(quantity) === "down"
          ? ""
          : cellAt(row, quantity),
      unit: unit === null ? "" : cellAt(row, unit),
      description: others
        .filter(({ index }) => index !== name)
        .map(({ index }) => cellAt(row, index))
        .filter((cell) => cell !== "")
        .join(" / "),
    }),
  );
}

/** A bare number with a leading zero, or eight digits of it, names something. */
function looksLikeCode(cell: string): boolean {
  return /^(0\d+|\d{8,})$/.test(plainForms(cell));
}

function looksLikeWords(cell: string): boolean {
  if (/[^\x00-\x7F]/.test(plainForms(cell))) return true;

  // `GL-0042` is a code: letters and digits with no space. "Gloves" is a word.
  return /[a-z]{2}/i.test(cell) && !(/\d/.test(cell) && !/\s/.test(cell));
}

// ── Plain lines ──────────────────────────────────────────────────────────────────────

function plainLines(written: string[]): LineFields[] {
  const lines = written.map((line) => line.trim()).filter((line) => line !== "");

  // A column of names copied with its own heading on top.
  if (lines.length > 1 && bareHeading.test(lines[0])) lines.shift();

  return lines.map(readPlainLine);
}

/** A closed list rather than `columnNamed`: "Material handling gloves" contains a heading. */
const bareHeading =
  /^(name|items?|products?|product name|item name|description|goods|material|品名|名称|名稱|产品|產品|产品名称|產品名稱|商品名称|商品名稱|物料名称|รายการ|รายการสินค้า|สินค้า|ชื่อสินค้า)$/i;

/** `1.`, `2)`, `3、` and bullets — and not the `0.` of "0.5 ml". */
const listMarker = /^(?:[-•*·–—●▪]\s*|\(?\d{1,3}(?:[.)](?!\d)|、)\s*)/;

/** Words that turn the number after them into something other than a plain count. */
const notACount = /(?:\bof|\bper|\beach|\babout|\baround|\bapprox\.?|\bapproximately|\bca\.?|\bupto|\bup to|\bmin\.?|\bmax\.?|\bsize|\bno\.?|约|約|大约|大約|每|各|ประมาณ|ละ|[/(~≈±<>+])\s*$/i;

/**
 * "Nitrile gloves M, 50 boxes": a name, then how many.
 *
 * The number has to be beside a word for something that is counted. A size, a strength and
 * a pack size are numbers too, and a line where the count is not plain keeps its whole
 * text as the name with no quantity.
 */
function readPlainLine(written: string): LineFields {
  const text = written.replace(listMarker, "").trim();
  // Same length as `text`, so a position found here cuts the original. A full-width comma
  // separates in a sentence; only the plain one groups digits.
  const plain = plainForms(text.replace(/[，、；：]/g, ";"));

  for (const match of plain.matchAll(/\d(?:[\d,.]*\d)?/g)) {
    const start = match.index;
    const after = plain.slice(start + match[0].length);
    const before = plain.slice(0, start);

    if (!isUnit(after, { measures: false })) continue;
    if (!mayBeCount(before)) continue;

    return {
      ...blank,
      productName: nameBefore(text.slice(0, start)),
      // Kept as written even when it cannot be read, "1,5 boxes" being the case: the
      // line is marked, and the figure is there to correct.
      quantity: match[0],
      unit: text.slice(start + match[0].length).trim(),
    };
  }

  // "Nitrile gloves M, 50": plainly the count, and no unit. Marked for the unit.
  const bare = /[,;|:]\s*(\d(?:[\d,.]*\d)?)$|\s[x×*]\s*(\d(?:[\d,.]*\d)?)$/i.exec(plain);

  if (bare) {
    const quantity = bare[1] ?? bare[2];

    return {
      ...blank,
      productName: nameBefore(text.slice(0, plain.length - quantity.length)),
      quantity,
    };
  }

  return countFirst(text, plain) ?? { ...blank, productName: text };
}

/** Whether what stands before a number leaves it free to be how many. */
function mayBeCount(before: string): boolean {
  const tail = before.trimEnd();

  if (tail === "") return false;
  // A number of its own, then a dash or a times sign: a range or a dimension. The digits
  // of "N95 - " belong to the name and say nothing about what follows.
  if (/(?:^|[^\w.])\d[\d,.]*\s*(?:[-–—~x×*]|to|至|到)$/i.test(tail)) return false;
  if (notACount.test(tail)) return false;

  // Touching a Latin letter, a digit's own dash or a dot, the number is part of a name:
  // N95, GL-50. Touching a Chinese or Thai character it is not — neither writes spaces.
  return tail !== before || !/[a-z0-9.#_-]$/i.test(tail) || /\s[x×*]$/i.test(tail);
}

function nameBefore(text: string): string {
  return text
    .trim()
    .replace(/\s[xX]$/, "")
    .replace(/[\s,;:|×*=，、；：–—-]+$/u, "");
}

/** "50 boxes of nitrile gloves", "50盒 丁腈手套". */
function countFirst(text: string, plain: string): LineFields | null {
  const match = /^(\d(?:[\d,.]*\d)?)\s*([^\s\d,;:/()]+)(?:\s+of\s+|[\s,;:]+)(?=[^\s\d])/i.exec(plain);

  if (!match || !isUnit(match[2], { measures: false })) return null;

  const unitAt = plain.indexOf(match[2], match[1].length);

  return {
    ...blank,
    productName: text.slice(match[0].length).trim(),
    quantity: match[1],
    unit: text.slice(unitAt, unitAt + match[2].length),
  };
}

// ── Shared ───────────────────────────────────────────────────────────────────────────

function finished(
  lines: LineFields[],
  leftOut: number,
  unusedColumns: string[],
): ReadResult {
  if (lines.length === 0) return { ok: false, problem: "nothing_found" };
  if (lines.length > listLimits.lines) return { ok: false, problem: "too_many_lines" };
  if (charactersIn(lines) > listLimits.characters) {
    return { ok: false, problem: "list_too_long" };
  }

  return {
    ok: true,
    lines: lines.map((line, id) => ({ id, ...line })),
    leftOut,
    unusedColumns,
  };
}

/**
 * Tab-separated text as a spreadsheet writes it to the clipboard: a cell holding a tab, a
 * line break or a quote is wrapped in quotes, with its own quotes doubled.
 */
function splitTabbed(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let at = 0;

  while (at < text.length) {
    if (cell === "" && text[at] === '"') {
      const end = closingQuote(text, at);

      // A cell that merely starts with a quote mark — 2" tape is written `"2"" tape"`,
      // but a hand-typed `"M" gloves` is not quoted and is taken as it stands.
      if (end !== -1) {
        cell = text.slice(at + 1, end).replace(/""/g, '"');
        at = end + 1;
        if (at < text.length && text[at] === "\t") {
          rows[rows.length - 1].push(cell);
          cell = "";
          at += 1;
          // A tab at the very end still opens one more, empty, cell — which is nothing.
          continue;
        }
        if (at < text.length) {
          rows[rows.length - 1].push(cell);
          rows.push([]);
          cell = "";
          at += 1;
        }
        continue;
      }
    }

    const char = text[at];

    if (char === "\t") {
      rows[rows.length - 1].push(cell);
      cell = "";
    } else if (char === "\n") {
      rows[rows.length - 1].push(cell);
      rows.push([]);
      cell = "";
    } else {
      cell += char;
    }

    at += 1;
  }

  rows[rows.length - 1].push(cell);

  return rows;
}

/** Where a quoted cell ends, or -1 if this one was never quoted. */
function closingQuote(text: string, open: number): number {
  let at = open + 1;

  while (at < text.length) {
    if (text[at] !== '"') at += 1;
    else if (text[at + 1] === '"') at += 2;
    else {
      const next = text[at + 1];

      return next === undefined || next === "\t" || next === "\n" ? at : -1;
    }
  }

  return -1;
}

/** One line, one space between words, nothing invisible. */
function cleanCell(cell: string): string {
  return withoutInvisibles(cell).replace(/[\s\u00A0]+/g, " ").trim();
}

function ownCells(row: GridRow): string[] {
  return row.cells.filter((_cell, index) => !row.merged?.has(index));
}

function filledColumns(row: GridRow): number[] {
  return row.cells.flatMap((cell, index) => (cell === "" ? [] : [index]));
}

/** 1, 2, 3… down the column: the client's own numbering of their rows. */
function countsUp(cells: string[]): boolean {
  const filled = cells.filter((cell) => cell !== "");

  return (
    filled.length > 1 &&
    filled.every((cell, index) => plainForms(cell).replace(/\.$/, "") === String(index + 1))
  );
}

function notAnError(cell: string): boolean {
  return !/^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NULL!|NUM!)$/i.test(cell);
}

function sameWord(a: string, b: string): boolean {
  const key = (text: string) => plainForms(text).trim().toLowerCase().replace(/\.$/, "");

  return key(a) === key(b);
}

function distinct(values: string[]): string[] {
  return [...new Set(values.filter((value) => value !== ""))];
}
