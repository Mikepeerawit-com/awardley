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
  mayHoldCodes,
  mayNumberRows,
  saysDescription,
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
  cells: string[];
  /** Cells a merged cell reaches into, by column: from above, or from beside. */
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

  // A column called "Item" or "Item no." is as often 1, 2, 3 as it is the thing itself. One
  // called "Material code" is not: a client whose codes are 1, 2, 3 means them.
  for (const index of columns.keys()) {
    if (
      mayNumberRows(heading.labels.get(index) ?? "") &&
      countsUp(data.map((row) => row.cells[index] ?? ""))
    ) {
      columns.set(index, "ignored");
    }
  }

  const of = (column: Column) =>
    [...columns].filter(([, named]) => named === column).map(([index]) => index);
  const described = of("description").find(
    (index) =>
      saysDescription(heading.labels.get(index) ?? "") &&
      data.some((row) => (row.cells[index] ?? "") !== "" && !isRepeatedHeading(row, heading)),
  );

  // "Material, Material description": the first is the client's code, and the second is what
  // the thing is called. Unless it only numbers the rows, with gaps where some were taken out.
  if (described !== undefined) {
    const items = data.filter(
      (row) =>
        filledColumns(row).length > 1 &&
        !isRepeatedHeading(row, heading) &&
        !isTotalsRow(withoutMerged(row), of("productName")),
    );

    const label = (index: number) => heading.labels.get(index) ?? "";
    const cellsIn = (index: number) =>
      items
        .map((row) => withoutMerged(row)[index] ?? "")
        .filter((cell) => cell !== "" && notAnError(cell));
    const numbersRows = (index: number) =>
      mayNumberRows(label(index)) && numbersWithGaps(cellsIn(index));

    const bare = of("productName").filter(
      (index) =>
        mayHoldCodes(label(index)) && cellsIn(index).length > 0 && cellsIn(index).every(isBareCode),
    );
    // "Material" before "Item", which is the likelier of the two to be a name such as N95.
    const candidates = bare
      .filter((index) => !numbersRows(index))
      .sort((a, b) => Number(mayNumberRows(label(a))) - Number(mayNumberRows(label(b))));

    for (const index of bare.filter(numbersRows)) columns.set(index, "ignored");

    // "Item no. 10, 20" beside a material's own code is a numbering, and not half of the code.
    if (candidates.length > 0) {
      for (const index of of("materialCode").filter(numbersRows)) columns.set(index, "ignored");
    }

    let hasCode = of("materialCode").some((index) => cellsIn(index).length > 0);

    // One column gives the code. Two joined would match no code already on the Tender.
    for (const index of candidates) {
      if (!hasCode) columns.set(index, "materialCode");
      // A bare number is still no name. It is kept in view.
      else if (cellsIn(index).every((cell) => /^\d+$/.test(plainForms(cell)))) {
        columns.set(index, "description");
      }

      hasCode = true;
    }
  }

  // "Description, Qty, Unit" is a whole list. The description is the name.
  if (of("productName").length === 0) {
    const index = described ?? of("description")[0];

    if (index !== undefined) columns.set(index, "productName");
  }

  const lines: LineFields[] = [];
  let leftOut = hidden;

  for (const row of data) {
    const own = withoutMerged(row);

    if (isRepeatedHeading(row, heading) || isTotalsRow(own, of("productName"))) {
      leftOut += 1;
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
      leftOut += 1;
      continue;
    }

    lines.push(line);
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

function splitQuantity(cell: string): { quantity: string; unit: string } | null {
  const plain = plainForms(cell);
  const match = /^(\d[\d,. ]*?)\s*([^\d\s,.].*)$/.exec(plain);

  if (
    !match ||
    parseQuantity(match[1]) === null ||
    isPackSize(match[2]) ||
    !isUnit(match[2], { measures: true })
  ) {
    return null;
  }

  return { quantity: match[1], unit: cell.slice(plain.length - match[2].length).trim() };
}

/** `双/盒`, `pcs / box`: how they come, and not how many are wanted. */
function isPackSize(unit: string): boolean {
  return /^\s*[^\s\d,;:()/]+\s*\//.test(plainForms(unit));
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
  const isLetters = ({ cells }: { cells: string[] }) =>
    every(cells, (cell) => /^[ml]$/i.test(plainForms(cell)));
  const hasPlainUnits = all.some((column) => isUnits(column) && !isLetters(column));

  // M and L are sizes, though each is also a metre or a litre: beside a column of units, or
  // where both appear as capitals. Otherwise `5 m` and `2 L` are read as they are written, and
  // away from a figure a small letter alone is still a unit.
  const isSizes = (column: { cells: string[] }) => {
    if (!isLetters(column)) return false;
    if (hasPlainUnits) return true;

    const written = new Set(column.cells.map(plainForms).filter((cell) => cell !== ""));
    const before = all[all.findIndex(({ cells }) => cells === column.cells) - 1];

    if (written.size === 2 && written.has("M") && written.has("L")) return true;
    if (before !== undefined && every(before.cells, isFigure)) return false;

    return written.size > 1 || !/^[ml]$/.test([...written][0]);
  };

  // The client's own numbering: 1, 2, 3 down the first column. Anywhere else, or right
  // beside a unit, the same figures may well be how many — and M or L may be one, unless the
  // units have a column of their own.
  const besideUnits = isUnits(all[1]) && !(hasPlainUnits && isLetters(all[1]));
  const numbering =
    all.length > 0 && countsUp(all[0].cells) && !besideUnits ? all[0].index : null;
  const columns = all.filter(({ index }) => index !== numbering);

  const mostly = (cells: string[], test: (cell: string) => boolean) => {
    const filled = cells.filter((cell) => cell !== "");

    return filled.filter(test).length * 2 > filled.length;
  };
  const units = columns.filter((column) => isUnits(column) && !isSizes(column));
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

/** An amount with no figure in it: `ten boxes`, `十盒`, `TBC`. */
const amountInWords =
  /^(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|dozen|several|few|some|a|to|or|and|tb[acd])\b[\s-]*|[一二两兩三四五六七八九十百千几幾至到或]+|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่|ร้อย|พัน|ถึง|หรือ)+|若干|待定|\?+)+/i;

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
    splitQuantity(figure) !== null ||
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

    if (!isUnit(after, { measures: false }) || isPackSize(after)) continue;
    // "1.200" is twelve hundred to half the world, and little over one to the rest.
    if (!mayBeCount(before) || /^[1-9]\d{0,2}\.\d{3}$/.test(match[0])) continue;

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
  const match = /^(\d(?:[\d,.]*\d)?)\s*([^\s\d,;:/()]+)(?:\s+of\s+|[\s,;:]+)(?=[^\s\d/])/i.exec(plain);

  if (!match || !isUnit(match[2], { measures: false })) return null;
  if (saysHowMany(plain.slice(match[0].length))) return null;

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

/** The row with only what was typed in it, each cell still in its own column. */
function withoutMerged(row: GridRow): string[] {
  return row.cells.map((cell, index) => (row.merged?.has(index) ? "" : cell));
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

/** `10002345`, `ZX-01`: a figure in it and no words. */
function isBareCode(cell: string): boolean {
  return /^(?=.*\d)[\w./#-]+$/.test(plainForms(cell));
}

/**
 * 1, 2, 4 or 00010, 00020, 00040: rows numbered in ones or in tens, with some taken out. One
 * figure alone, or figures far beyond the number of rows, are codes, which the screen shows.
 */
function numbersWithGaps(cells: string[]): boolean {
  const figures = cells.map((cell) => plainForms(cell).replace(/\.$/, ""));
  const numbers = figures.map(Number);
  const step = numbers.every((number) => number % 10 === 0) ? 10 : 1;

  return (
    figures.length > 1 &&
    figures.every((figure) => /^\d+$/.test(figure)) &&
    numbers.every((number, index) => index === 0 || number > numbers[index - 1]) &&
    numbers[numbers.length - 1] / step <= figures.length * 10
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
