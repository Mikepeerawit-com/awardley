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
import { amountInWords, goesOnCounting, namesAnotherAmount } from "./second-amount";
import {
  columnNamed,
  isBareUnit,
  isHeading,
  isTotal,
  isUnit,
  mayNumberRows,
  numbersRows,
  unitInHeading,
  type Column,
} from "./words";

/**
 * A client's list, read into lines, by plain code alone. **Nothing here fills a gap.** A
 * quantity or a unit that is not plainly written comes back empty, or as written, and
 * `checkLines` marks the line.
 */

/** One row of a table, with the cells a merge filled in rather than somebody typing. */
export type GridRow = {
  /** Which row of its sheet it is, counted from 1. */
  at?: number;
  cells: string[];
  /** Cells a merged cell reaches into, by column: from above, or from beside. */
  merged?: ReadonlyMap<number, "down" | "across">;
  /** Empty cells, by column, that have a formula and not what it came to. */
  unsolved?: ReadonlySet<number>;
};

export type Grid = {
  rows: GridRow[];
  /** Rows with something in them that the file hides. */
  hiddenRows?: number;
};

export type ReadList = {
  lines: ItemLine[];
  /** Rows left out that need nobody: hidden, plain totals, repeated headings. */
  leftOut: number;
  /** What every other row left out says, in full. One of them may be an Item. */
  unreadRows: string[];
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
  /** First row of the headings themselves. */
  from: number;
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

  return { from: first, dataFrom: last + 1, columns, labels };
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
  // Asked for a column again and again, and answered from all of its cells: once is enough.
  const counting = new Map<number, boolean>();
  const isCount = (index: number) => {
    const known = counting.get(index) ?? countsUp(data.map((row) => row.cells[index] ?? ""));

    counting.set(index, known);

    return known;
  };

  // A column called "Item" or "Item no." is as often 1, 2, 3 as it is the thing itself. One
  // called "Material code" is not: a client whose codes are 1, 2, 3 means them.
  for (const index of columns.keys()) {
    if (mayNumberRows(heading.labels.get(index) ?? "") && isCount(index)) {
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

  const lines: LineFields[] = [];
  const unreadRows: string[] = [];
  const isRowNumbers = (index: number) => {
    const label = heading.labels.get(index);

    // With no heading over it, only 1, 2, 3 from the top down says that it is a count.
    return label === undefined ? isCount(index) : numbersRows(label);
  };
  let leftOut = hidden;

  for (const row of data) {
    const own = row.cells.map((cell, index) => (row.merged?.has(index) ? "" : cell));

    if (isRepeatedHeading(row, heading) || isTotalsRow(own, of("productName"))) {
      if (isPlainHeading(row, heading) || isPlainTotal(own, columns)) leftOut += 1;
      else unreadRows.push(wordsOf(own));
      continue;
    }

    const cellAt = (index: number, column: Column) => {
      const merge = row.merged?.get(index);

      // A quantity merged over three rows is one figure for three things, and giving it
      // to each of them would order three times as much.
      if (merge === "across" || (merge === "down" && column === "quantity")) return "";

      return row.cells[index] ?? "";
    };
    const field = (column: Column) => distinct(of(column).map((index) => cellAt(index, column)));

    const line: LineFields = {
      productName: field("productName").filter(notAnError).join(" / "),
      description: field("description").filter(notAnError).join(" / "),
      materialCode: field("materialCode").filter(notAnError).join(" / "),
      clientRequestNumber: field("clientRequestNumber").filter(notAnError).join(" / "),
      ...amount(
        of("quantity").map((index) => ({
          cell: cellAt(index, "quantity"),
          stated: unitInHeading(heading.labels.get(index) ?? ""),
        })),
        field("unit").filter(notAnError),
      ),
    };

    const typed = [...columns].some(
      ([index, column]) => column !== "ignored" && (own[index] ?? "") !== "",
    );

    // Something is written on the row, and none of it under a heading an Item has.
    if (!typed) {
      // A form numbered down to 50 and filled in down to 12 has 38 empty rows.
      if (!isOnlyNumbered(own, columns, isRowNumbers)) unreadRows.push(wordsOf(own));
      continue;
    }

    lines.push(line);
  }

  const unused = [...heading.labels]
    .filter(([index]) => {
      const column = columns.get(index);

      return (
        (column === undefined || column === "ignored") &&
        data.some((row) => (row.cells[index] ?? "") !== "") &&
        !isCount(index)
      );
    });
  const unusedColumns = unused.map(([, label]) => label);

  // What a row of headings says beyond its headings, unless it is said as an unused column.
  const said = new Set(unused.map(([index]) => index));
  const extra = rows.slice(heading.from, heading.dataFrom).map((row) =>
    wordsOf(
      row.cells.filter(
        (cell, index) => !row.merged?.has(index) && !said.has(index) && !isHeading(cell),
      ),
    ),
  );

  unreadRows.push(...extra.filter((words) => words !== ""));

  // Mostly a letterhead, so after the rows from the table itself. But an Item can be
  // written up there too, and so can a whole smaller table.
  unreadRows.push(...rows.slice(0, heading.from).map((row) => wordsOf(ownCells(row))));

  return finished(lines, leftOut, distinct(unusedColumns), unreadRows);
}

/**
 * How many, and of what. A unit can stand in the quantity's cell, in its own heading or in a
 * unit column. Where two of them disagree, or two columns hold different amounts, all of it
 * goes into the quantity, which nothing will read as a number.
 */
function amount(
  cells: { cell: string; stated: string }[],
  unitCells: string[],
): Pick<LineFields, "quantity" | "unit"> {
  const filled = cells.filter(({ cell }) => cell !== "");
  const written = distinct(
    filled.map(({ cell, stated }) => (splitQuantity(cell) ? cell : `${cell} ${stated}`.trim())),
  );
  const units = distinct([
    ...filled.flatMap(({ cell, stated }) => [splitQuantity(cell)?.unit ?? "", stated]),
    ...unitCells,
  ]);
  const cell = filled[0]?.cell ?? "";
  const quantity = splitQuantity(cell)?.quantity ?? cell;

  if (written.length > 1) return { quantity: written.join(" / "), unit: unitCells.join(" / ") };
  if (units.every((unit) => sameWord(unit, units[0]))) return { quantity, unit: units[0] ?? "" };

  return { quantity: `${quantity} (${units.join(" / ")})`.trim(), unit: unitCells.join(" / ") };
}

/** An amount and its unit, or null: for no unit, and for a second amount in the unit's place. */
function splitQuantity(cell: string): { quantity: string; unit: string } | null {
  const parts = quantityThenUnit(cell);

  return parts === null || namesAnotherAmount(parts.quantity, parts.unit) ? null : parts;
}

function quantityThenUnit(cell: string): { quantity: string; unit: string } | null {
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

/** Nothing but headings, and not goods that happen to share a word with one. */
function isPlainHeading(row: GridRow, heading: Heading): boolean {
  return filledColumns(row).every(
    (index) => isHeading(row.cells[index]) || heading.labels.get(index) === row.cells[index],
  );
}

/**
 * A total and its figures, with nothing else written beside them. "4 syringes" is a figure
 * under Quantity and a request under Remark, and a bare number may be a code.
 */
function isPlainTotal(own: string[], columns: Map<number, Column>): boolean {
  return own.every((cell, index) => {
    const column = columns.get(index);

    if (cell === "" || isTotal(cell)) return true;
    if (column === "materialCode" || column === "clientRequestNumber") return false;
    if (column === "quantity" && isBareUnit(splitQuantity(cell)?.unit ?? "")) return true;
    if (column === "unit" && isBareUnit(cell)) return true;

    return !/\p{L}/u.test(cell) && !looksLikeCode(cell);
  });
}

/** A row number alone, left of every field. Any other figure, such as a lot's, may mean something. */
function isOnlyNumbered(
  own: string[],
  columns: Map<number, Column>,
  isRowNumbers: (index: number) => boolean,
): boolean {
  const fields = [...columns].flatMap(([index, column]) => (column === "ignored" ? [] : [index]));
  const filled = own.flatMap((cell, index) => (cell === "" ? [] : [index]));

  return (
    filled.length === 1 &&
    filled[0] < Math.min(...fields) &&
    /^\d{1,3}\.?$/.test(plainForms(own[filled[0]])) &&
    isRowNumbers(filled[0])
  );
}

function wordsOf(cells: string[]): string {
  return cells.filter((cell) => cell !== "").join(" · ");
}

// ── Tables without headings ──────────────────────────────────────────────────────────

/**
 * Columns worked out from what is in them, and only where one answer is possible. What
 * could not be placed goes into the description, where it can be seen.
 */
function withoutHeadings(rows: GridRow[]): LineFields[] {
  const width = Math.max(...rows.map((row) => row.cells.length));
  const cellAt = (row: GridRow, index: number) =>
    row.merged?.get(index) === "across" ? "" : (row.cells[index] ?? "");
  const all = Array.from({ length: width }, (_unused, index) => ({
    index,
    cells: rows.map((row) => cellAt(row, index)),
  })).filter(({ cells }) => cells.some((cell) => cell !== ""));

  const every = (cells: string[], test: (cell: string) => boolean) =>
    cells.filter((cell) => cell !== "").every(test);
  const isUnits = (column?: { cells: string[] }) =>
    column !== undefined && every(column.cells, (cell) => isUnit(cell, { measures: true }));

  // The client's own numbering: 1, 2, 3 down the first column. Anywhere else, or right
  // beside a unit, the same figures may well be how many.
  const numbering =
    all.length > 0 && countsUp(all[0].cells) && !isUnits(all[1]) ? all[0].index : null;
  const columns = all.filter(({ index }) => index !== numbering);

  const mostly = (cells: string[], test: (cell: string) => boolean) => {
    const filled = cells.filter((cell) => cell !== "");

    return filled.filter(test).length * 2 > filled.length;
  };
  const units = columns.filter(isUnits);
  const unit = units.length === 1 ? units[0].index : null;

  const named = (isAmount: (cell: string) => boolean) =>
    columns.find(
      ({ index, cells }) =>
        index !== unit && mostly(cells, (cell) => looksLikeWords(cell) && !isAmount(cell)),
    );
  // "3 ply masks" is a name only where no other column could be.
  const name =
    (named((cell) => isFigure(cell) || startsWithNumber(cell)) ?? named(isFigure))?.index ?? null;

  const figures = columns.filter(
    ({ index, cells }) =>
      cells.some(isFigure) || (index !== name && mostly(cells, startsWithNumber)),
  );
  const quantity =
    figures.length === 1 && every(figures[0].cells, isFigure) ? figures[0].index : null;

  // With no quantity to be found, even the numbering is shown: it may have been that.
  const others = (quantity === null ? all : columns).filter(
    ({ index }) => index !== quantity && index !== unit,
  );

  return rows.map((row) => {
    const cell =
      quantity === null || row.merged?.get(quantity) === "down" ? "" : cellAt(row, quantity);

    return {
      ...blank,
      productName: name === null ? "" : cellAt(row, name),
      ...amount([{ cell, stated: "" }], unit === null ? [] : distinct([cellAt(row, unit)])),
      description: others
        .filter(({ index }) => index !== name)
        .map(({ index }) => cellAt(row, index))
        .filter((other) => other !== "")
        .join(" / "),
    };
  });
}

/** What may stand before a number and leave it an amount: `约100`, `-5`, `at least 20`. */
const amountLead =
  /^(?:[^\p{L}\p{Nd}]|x(?=\s*\d)|\b(?:at|up|to|no (?=less|more|fewer)|not|more|less|fewer|than|least|most|about|around|approx|approximately|ca|between|from|over|under|min|max|minimum|maximum|minus|qty|quantity)\b|大?[约約]|至少|最多|不少于|不超过|少于|多于|介于|上限|下限|[数數]量|负|負|ประมาณ|อย่างน้อย|ไม่เกิน|ระหว่าง|จำนวน|ลบ)+/iu;

/** `10-20`, `10 to 20 bunches`, `10盒至20盒`: two numbers for one amount, whatever follows. */
const range =
  /^\d[\d,. ]*(?:[^\s\d,;:/()-]+\s*)??\s*(?:[-~/&+、]|to|or|and|through|至|到|或|和|ถึง|หรือ|และ)\s*\d/i;

/** A cell that may be how many, whether or not it can be read as a number. */
function isFigure(cell: string): boolean {
  if (looksLikeCode(cell)) return false;

  const plain = plainForms(cell);
  const words = plain.replace(amountInWords, "").trim();

  if (words !== plain && (words === "" || isUnit(words, { measures: true }))) return true;

  const lead = amountLead.exec(plain)?.[0] ?? "";
  const figure = plain.slice(lead.length);

  return (
    (/\p{L}/u.test(lead) && /^\d/.test(figure)) ||
    quantityThenUnit(figure) !== null ||
    range.test(figure) ||
    /^\d[\d.,\s~+/)-]*(?:or (?:more|less|so)|max|min|k|以上|以下|以内|左右)?$/i.test(figure)
  );
}

/**
 * `10 till 20`, `5万`, `10 per month`: whatever the words are, a column of these may be how
 * many. A size (`10x10 cm`, `2XL`) and a code (`4512A`) are not.
 */
function startsWithNumber(cell: string): boolean {
  const plain = plainForms(cell);
  const figure = plain.slice(amountLead.exec(plain)?.[0].length ?? 0);
  const lastWord = figure.split(/[\s\d]+/).at(-1) ?? "";

  if (!/^\d/.test(figure) || looksLikeCode(cell) || /^\d[\da-z.-]*[a-z][\da-z.-]*$/i.test(figure)) {
    return false;
  }

  return !/^\d[\d.]*\s*(?:[a-z]+\s*)?[x×*]\s*\d/i.test(figure) || isUnit(lastWord, { measures: false });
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

/** `1.`, `2)`, `3、` and bullets — and not the `0.` of "0.5 ml", or the minus of "-5 boxes". */
const listMarker = /^(?:[•*·●▪]\s*|-(?!\d)\s*|\(?\d{1,3}(?:[.)](?!\d)|、)\s*)/;

/** Words that turn the number after them into something other than a plain count. */
const notACount = /(?:\b(?:of|per|each|about|around|approx\.?|approximately|ca\.?|up ?to|or|than|least|most|over|under|min\.?|max\.?|size|no\.?|minus|negative)|负|負|ลบ|约|約|大约|大約|每|各|或|至少|最多|少于|多于|ประมาณ|ละ|หรือ|อย่างน้อย|[/(~≈±<>+]|[,;:]\s*-)\s*$/i;

/**
 * Another number right before this one: a range, a dimension, "1 200" or "10 and 20". The
 * digits of "N95 - " belong to the name and say nothing about what follows.
 */
const numberBefore =
  /(?:^|[^\w.])\d(?:[\d,.]*\d)?\s*(?:[-–—~x×*&'’]|to|and|plus|then|至|到|和|ถึง|และ)?$|(?:^|[,;:])\s*\d(?:[\d,.]*\d)?\s*[,;:]$/i;

/** Whether the text already says how many, "10 boxes" — and not how they come, "10 pcs/box". */
function saysHowMany(text: string): boolean {
  const word = "[^\\s\\d,;:/()]";
  const counts = new RegExp(
    `(?:^|[^\\w.])\\d[\\d,.]*\\s*(${word}+)(?!${word})(?!\\s*(?:/|per\\b))`,
    "gi",
  );

  return [...text.matchAll(counts)].some(([, unit]) => isUnit(unit, { measures: false }));
}

/** "1.200" is twelve hundred to half the world, and little over one to the rest. */
const mayBeThousands = /^[1-9]\d{0,2}\.\d{3}$/;

/**
 * "Nitrile gloves M, 50 boxes": a name, then how many. A size, a strength and a pack size
 * are numbers too, so a line whose count is not plain keeps its whole text as the name.
 */
function readPlainLine(written: string): LineFields {
  const text = written.slice(listMarker.exec(plainForms(written))?.[0].length ?? 0).trim();
  // Same length as `text`, so a position found here cuts the original. A full-width comma
  // separates in a sentence; only the plain one groups digits.
  const plain = plainForms(text.replace(/[，、；：]/g, ";"));

  for (const match of plain.matchAll(/\d(?:[\d,.]*\d)?/g)) {
    const start = match.index;
    const after = plain.slice(start + match[0].length);
    const before = plain.slice(0, start);

    if (!isUnit(after, { measures: false })) continue;
    if (!mayBeCount(before) || mayBeThousands.test(match[0])) continue;
    // Two amounts to order: the line is marked, and neither of them is looked for further on.
    if (namesAnotherAmount(match[0], after.trim())) return { ...blank, productName: text };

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

  const quantity = bare?.[1] ?? bare?.[2] ?? "";

  if (quantity !== "" && mayBeCount(plain.slice(0, -quantity.length))) {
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

  if (tail === "" || numberBefore.test(tail) || notACount.test(tail)) return false;
  if (saysHowMany(tail)) return false;

  // Touching a Latin letter, a digit's own dash or a dot, the number is part of a name:
  // N95, GL-50. Touching a Chinese or Thai character it is not — neither writes spaces.
  return tail !== before || !/[a-z0-9.#_-]$/i.test(tail) || /\s[x×*]$/i.test(tail);
}

function nameBefore(text: string): string {
  return text
    .trim()
    .replace(/\s[xX]$/, "")
    .replace(/[\s,;:|×*=，、；：\u2010-\u2015\u2212-]+$/u, "");
}

/** "50 boxes of nitrile gloves", "50盒 丁腈手套". */
function countFirst(text: string, plain: string): LineFields | null {
  const match = /^(\d(?:[\d,.]*\d)?)\s*([^\s\d,;:/()]+)(?:\s+of\s+|[\s,;:]+)(?=[^\s\d])/i.exec(plain);

  if (!match || !isUnit(match[2], { measures: false })) return null;
  if (mayBeThousands.test(match[1]) || saysHowMany(plain.slice(match[0].length))) return null;

  const unitAt = plain.indexOf(match[2], match[1].length);

  if (namesAnotherAmount(match[1], plain.slice(unitAt))) return null;
  if (goesOnCounting(plain.slice(unitAt + match[2].length))) return null;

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
  unreadRows: string[] = [],
): ReadResult {
  // No Item was read, but what was not read may hold one, so it is shown all the same.
  if (lines.length === 0 && unreadRows.length === 0) return { ok: false, problem: "nothing_found" };
  if (lines.length > listLimits.lines) return { ok: false, problem: "too_many_lines" };
  if (charactersIn(lines) > listLimits.characters) {
    return { ok: false, problem: "list_too_long" };
  }

  return {
    ok: true,
    lines: lines.map((line, id) => ({ id, ...line })),
    leftOut,
    unreadRows,
    unusedColumns,
  };
}

/**
 * Tab-separated text as a spreadsheet writes it to the clipboard: a cell holding a tab, a
 * line break or a quote is wrapped in quotes, with its own quotes doubled.
 */
function splitTabbed(text: string): string[][] {
  // The quotes count only when they close at the end of the cell: a hand-typed
  // `"M" gloves` is not a quoted cell and is taken as it stands.
  const cell = /"([^"]*(?:""[^"]*)*)"(?=[\t\n]|$)|[^\t\n]*/y;
  const rows: string[][] = [[]];

  for (let at = 0; ; at += 1) {
    cell.lastIndex = at;

    const [written, quoted] = cell.exec(text) ?? [""];

    rows[rows.length - 1].push(quoted === undefined ? written : quoted.replace(/""/g, '"'));
    at += written.length;

    if (at >= text.length) return rows;
    if (text[at] === "\n") rows.push([]);
  }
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
  const key = (text: string) =>
    plainForms(text).trim().toLowerCase().replace(/\.$/, "").replace(/(?<=x|ch|sh)es$|s$/, "");

  return key(a) === key(b);
}

function distinct(values: string[]): string[] {
  return [...new Set(values.filter((value) => value !== ""))];
}
