/**
 * One line of a client's list, and the one opinion this app has about whether it is
 * complete enough to become a Tender Item.
 *
 * The reader, the screen and the server all ask {@link checkLines}, so a line the screen
 * calls ready is never one the server refuses. Every field is a string, exactly as it was
 * written, because that is what somebody has to correct.
 */
export type ItemLine = {
  /** Stable while the list is on screen. Never stored. */
  id: number;
  productName: string;
  description: string;
  quantity: string;
  unit: string;
  materialCode: string;
  clientRequestNumber: string;
};

export type LineFields = Omit<ItemLine, "id">;

/** Why a line cannot be saved yet, as a list so that a test can hold each to a sentence. */
export const lineProblems = [
  "no_name",
  "no_quantity",
  "unreadable_quantity",
  "no_unit",
  "code_on_tender",
  "repeated_line",
  "too_long",
] as const;

export type LineProblem = (typeof lineProblems)[number];

/** Why a whole list was not read. */
export const listProblems = [
  "nothing_found",
  "too_many_lines",
  "list_too_long",
  "file_too_big",
  "locked_file",
  "unreadable_file",
] as const;

export type ListProblem = (typeof listProblems)[number];

/** What the file picker offers. What a file is goes by what is in it. */
export const workbookTypes =
  ".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel";

export const listLimits = {
  /** Items in one list. */
  lines: 500,
  /** Items on one Tender. The database answers a read of them with 1,000 rows at most. */
  onTender: 1000,
  /** Bytes of one workbook, old or new. */
  fileBytes: 5 * 1024 * 1024,
  /** Characters in the whole list. Next refuses a Server Action over 1 MB, before any of our code runs. */
  characters: 200_000,
} as const;

export const fieldLimits: Record<keyof LineFields, number> = {
  productName: 500,
  description: 2000,
  // A quantity that cannot be read is kept as written, but not a paragraph of it.
  quantity: 100,
  unit: 50,
  materialCode: 100,
  clientRequestNumber: 100,
};

/** What `numeric(14,3)` holds. */
const quantityDecimals = 3;
const quantityCeiling = 100_000_000_000;

/**
 * Full-width forms, Thai digits and odd spaces as their plain equivalents, **one
 * character for one**, so a position in the answer is a position in the original.
 */
export function plainForms(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (char) =>
      String.fromCharCode(char.charCodeAt(0) - 0xfee0),
    )
    .replace(/[\u0E50-\u0E59]/g, (char) => String(char.charCodeAt(0) - 0x0e50))
    // Every dash is one dash, or a minus sign is lost for being a prettier character.
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, "-")
    .replace(/[\u00A0\u2000-\u200A\u202F\u3000\t]/g, " ");
}

/** Marks that take up no room on screen and would make two equal codes differ. */
export function withoutInvisibles(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u2060\uFEFF]/g, "");
}

/**
 * A quantity, or null where it is not plainly one.
 *
 * `1,200` and `1 200` are read; `1,5`, `10-20`, `约100` and `5万` are not, because each
 * has two readings and choosing one would be a guess nobody was told about.
 */
export function parseQuantity(written: string): number | null {
  const text = plainForms(withoutInvisibles(written)).trim();

  if (!/^(\d+|\d{1,3}(,\d{3})+|\d{1,3}( \d{3})+)(\.\d+)?$/.test(text)) return null;

  const value = Number(text.replace(/[, ]/g, ""));

  return isStorableQuantity(value) ? value : null;
}

/** Above zero, and a figure the column holds without rounding it. */
export function isStorableQuantity(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value > 0 &&
    value < quantityCeiling &&
    Number(value.toFixed(quantityDecimals)) === value
  );
}

/** Two codes are one code whatever their case, width or surrounding space. */
export function codeKey(code: string): string {
  return plainForms(withoutInvisibles(code)).trim().toLowerCase();
}

/** Characters in the list, against {@link listLimits}. */
export function charactersIn(lines: LineFields[]): number {
  return lines.reduce(
    (total, line) =>
      total +
      fieldNames.reduce((length, name) => length + line[name].length, 0),
    0,
  );
}

export const fieldNames = Object.keys(fieldLimits) as (keyof LineFields)[];

/**
 * What is wrong with each line, in the lines' own order. An empty list is a line ready
 * to save.
 *
 * `takenCodes` are the material codes already on the Tender the list is for.
 */
export function checkLines(
  lines: LineFields[],
  takenCodes: Iterable<string> = [],
): LineProblem[][] {
  const taken = new Set([...takenCodes].map(codeKey).filter((key) => key !== ""));
  const seen = new Set<string>();

  return lines.map((line) => {
    const problems: LineProblem[] = [];

    if (line.productName.trim() === "") problems.push("no_name");

    if (line.quantity.trim() === "") problems.push("no_quantity");
    else if (parseQuantity(line.quantity) === null) problems.push("unreadable_quantity");

    if (line.unit.trim() === "") problems.push("no_unit");

    const code = codeKey(line.materialCode);

    if (code !== "") {
      // The same material under two of the client's requests is two Items. Under one
      // request it is a line somebody pasted twice.
      const pair = JSON.stringify([code, codeKey(line.clientRequestNumber)]);

      if (taken.has(code)) problems.push("code_on_tender");
      else if (seen.has(pair)) problems.push("repeated_line");

      seen.add(pair);
    }

    if (fieldNames.some((name) => line[name].length > fieldLimits[name])) {
      problems.push("too_long");
    }

    return problems;
  });
}
