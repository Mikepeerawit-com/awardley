import { isCalendarDate } from "@/lib/calendar-date";
import { plainForms, withoutInvisibles } from "@/lib/item-list/lines";
import type { Grid, GridRow } from "@/lib/item-list/read";
import type { Money } from "@/lib/price-sheet/price-sheet";

import { less, sumOf } from "./money-in";

/**
 * **A sales list kept in Excel, before any of it is saved** (ADR-0051): which column is which, what
 * each row says, and what is in the way of the rows that have to wait. **Nothing here guesses.** A
 * day, an amount or a client that is not plain is shown with the reason, for a person to put right.
 */

export const oldColumns = [
  "invoicedOn",
  "poNumber",
  "number",
  "client",
  "total",
  "paid",
  "paidOn",
  "dueOn",
] as const;

export type OldColumn = (typeof oldColumns)[number];

/** The ones that no list can do without. */
export const neededColumns: OldColumn[] = ["invoicedOn", "number", "total"];

/** Which column of the file each one is. Null where the file has none. */
export type Matched = Record<OldColumn, number | null>;

/** A heading of the file for each column, as the company's last import had them. */
export type Remembered = Partial<Record<OldColumn, string>>;

// ── The columns ─────────────────────────────────────────────────────────────────────

const known: Record<OldColumn, string[]> = {
  invoicedOn: [
    "วันที่", "วันที่ใบกำกับภาษี", "วันที่ใบกำกับ", "วันที่บิล", "วันที่ออกบิล", "date", "invoicedate",
  ],
  poNumber: ["เลขที่ใบสั่งซื้อ", "ใบสั่งซื้อ", "เลขที่po", "เลขpo", "po", "pono", "ponumber"],
  number: [
    "เลขที่ใบกำกับภาษี", "เลขที่ใบกำกับ", "เลขใบกำกับภาษี", "ใบกำกับภาษี", "เลขที่บิล", "เลขที่", "invoiceno",
    "invoicenumber", "invoice", "taxinvoiceno", "taxinvoice",
  ],
  client: ["ลูกค้า", "ชื่อลูกค้า", "customer", "customername", "client", "clientname"],
  total: [
    "จำนวนเงิน", "ยอดเงิน", "ยอดรวม", "ยอดขาย", "รวมเงิน", "รวมทั้งสิ้น", "total", "amount", "grandtotal",
  ],
  paid: [
    "จ่ายแล้ว", "ชำระแล้ว", "รับแล้ว", "รับเงิน", "ยอดจ่าย", "ยอดชำระ", "paid", "amountpaid", "paidamount",
    "received",
  ],
  paidOn: [
    "วันที่จ่าย", "วันที่จ่ายเงิน", "วันที่ชำระ", "วันที่ชำระเงิน", "วันที่รับเงิน", "วันที่รับชำระ", "paidon",
    "paiddate", "datepaid", "paymentdate",
  ],
  dueOn: ["ครบกำหนด", "วันครบกำหนด", "วันที่ครบกำหนด", "ครบกำหนดชำระ", "กำหนดชำระ", "due", "duedate"],
};

const clean = (text: string) =>
  withoutInvisibles(plainForms(text)).replaceAll(/\p{Cf}/gu, "").trim();

/** A heading without what differs from one list to the next. */
const bare = (heading: string) =>
  clean(heading)
    .toLowerCase()
    .replaceAll(/บาท|thb|[\s.:,()/#_-]/g, "");

/** A client's name. Only capitals and spaces may differ: anything more is for a person to say. */
const asOneName = (name: string) => clean(name).toLowerCase().replaceAll(/\s+/g, " ");

function matchedIn(cells: string[], remembered: Remembered): Matched {
  const headings = cells.map(bare);
  const taken = new Set<number>();
  const take = (at: number) => {
    if (at < 0 || taken.has(at)) return null;

    taken.add(at);

    return at;
  };
  // What a person chose the last time goes before every word that is known here.
  const chosen = Object.fromEntries(
    oldColumns.map((column) => {
      const heading = remembered[column];

      return [column, heading === undefined ? null : take(headings.indexOf(bare(heading)))];
    }),
  );

  return Object.fromEntries(
    oldColumns.map((column) => [
      column,
      chosen[column] ?? take(headings.findIndex((heading) => known[column].includes(heading))),
    ]),
  ) as Matched;
}

const countOf = (matched: Matched) => Object.values(matched).filter((at) => at !== null).length;

export type OldSheet = {
  /** What the columns are called in the file, by where they stand. */
  headings: { at: number; name: string }[];
  matched: Matched;
  /** What is under the headings. `shared` are the columns where several rows have one cell. */
  rows: (Pick<GridRow, "merged" | "unsolved"> & {
    at: number;
    cells: string[];
    shared: number[];
  })[];
  /** Rows that the file hides, which are not read. */
  hidden: number;
};

/** Where the cell begins that reaches into this one from beside it. */
const startOf = (merged: GridRow["merged"], column: number): number =>
  merged?.get(column) === "across" ? startOf(merged, column - 1) : column;

/** The headings, which may have a title over them, and what stands under them. */
export function oldSheet(grid: Grid, remembered: Remembered): OldSheet {
  const isDown = (index: number, column: number) => {
    const merged = grid.rows[index]?.merged;

    return merged?.get(startOf(merged, column)) === "down";
  };
  const rows = grid.rows.map(({ at, cells, merged, unsolved }, index) => ({
    at: at ?? index + 1,
    cells,
    merged,
    unsolved,
    shared: cells.flatMap((_cell, column) =>
      isDown(index, column) || isDown(index + 1, column) ? [column] : [],
    ),
  }));
  let best = { at: 0, matched: matchedIn([], {}) };

  rows.slice(0, 30).forEach(({ cells }, at) => {
    const matched = matchedIn(cells, remembered);

    if (countOf(matched) > countOf(best.matched)) best = { at, matched };
  });

  const headings = rows[best.at]?.cells ?? [];

  return {
    headings: headings.flatMap((name, at) =>
      name.trim() === "" ? [] : [{ at, name: clean(name) }],
    ),
    matched: best.matched,
    rows: rows.slice(best.at + 1).filter(({ cells }) => cells.join() !== headings.join()),
    hidden: grid.hiddenRows ?? 0,
  };
}

/** What to keep for the company's next list. */
export const toRemember = ({ headings }: OldSheet, matched: Matched): Remembered =>
  Object.fromEntries(
    oldColumns.flatMap((column) => {
      const heading = headings.find(({ at }) => at === matched[column]);

      return heading ? [[column, heading.name]] : [];
    }),
  );

// ── One row ─────────────────────────────────────────────────────────────────────────

export const oldRowProblems = [
  "no_client",
  "short_number",
  "no_number",
  "twice",
  "other_client",
  "issued_here",
  "too_long",
  "no_day",
  "no_such_day",
  "buddhist_year",
  "short_year",
  "unlikely_year",
  "day_ahead",
  "due_before",
  "unreadable",
  "shared_amount",
  "paid_too_much",
  "day_without_amount",
] as const;

export type OldRowProblem = {
  is: (typeof oldRowProblems)[number];
  /** The column to put right. */
  in: OldColumn;
};

/** What a person put right on a row, and whose it is. */
export type Fix = Partial<Record<Exclude<OldColumn, "client">, string>> & {
  clientId?: string;
  /** All of it was paid, where the file has the day of it and no amount. */
  isPaidWhole?: boolean;
  /** It was left out over a question about this column. */
  leftOutFor?: OldColumn;
};

/**
 * What was put right, without what was said of columns that are now taken from elsewhere. A client is
 * chosen by what the file has of one, or by the PO.
 */
export function fixesWithout(
  fixes: Record<number, Fix>,
  columns: OldColumn[],
): Record<number, Fix> {
  const isOneOf = (...of: OldColumn[]) => of.some((column) => columns.includes(column));
  const isGone = (key: string, value: unknown) =>
    key === "clientId"
      ? isOneOf("client", "poNumber")
      : key === "isPaidWhole"
        ? isOneOf("total", "paid", "paidOn")
        : columns.includes((key === "leftOutFor" ? value : key) as OldColumn);

  return Object.fromEntries(
    Object.entries(fixes).map(([at, fix]) => [
      at,
      Object.fromEntries(Object.entries(fix).filter(([key, value]) => !isGone(key, value))),
    ]),
  );
}

export type OldRow = {
  /** Where it stands in the file. */
  at: number;
  /** As the file says it, or as a person put it right. */
  said: Record<OldColumn, string>;
  number: string;
  clientId: string | null;
  invoicedOn: string | null;
  dueOn: string | null;
  total: Money | null;
  paid: Money;
  /** Null where nobody knows the day, and where nothing is paid. */
  paidOn: string | null;
  problems: OldRowProblem[];
  /** `known` is in Awardley already, and `out` was left out by a person. */
  state: "ready" | "waiting" | "known" | "out";
};

export type OldList = {
  rows: OldRow[];
  sum: {
    /** What the rows come to, and how many of them have an amount that can be read. */
    worked: Money;
    counted: number;
    /** What the file says itself, where it has a total. */
    said: Money | null;
  };
};

type Day = { day: string } | { wrong: OldRowProblem["is"] };

/** A day as Excel keeps it, or typed the Thai way round: day, month, year. */
function dayIn(text: string): Day {
  const typed = clean(text);
  const [, year, month, day] =
    /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(typed) ??
    (([all, d, m, y]) => [all, y, m, d])(
      /^(\d{1,2})\s*[/.\s-]\s*(\d{1,2})\s*[/.\s-]\s*(\d{1,4})$/.exec(typed) ?? [],
    );

  if (typed === "") return { wrong: "no_day" };
  if (year === undefined) return { wrong: "no_such_day" };
  if (year.length < 4) return { wrong: "short_year" };
  if (Number(year) >= 2400 && Number(year) < 2700) return { wrong: "buddhist_year" };
  // The first VAT rate that is kept begins in 2000, and an older invoice would have none.
  if (Number(year) < 2000 || Number(year) > 2199) return { wrong: "unlikely_year" };

  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;

  return isCalendarDate(date) ? { day: date } : { wrong: "no_such_day" };
}

/**
 * An amount, which may have a word for baht beside it. With a space or a line between its figures it
 * can be two amounts, and is none. A figure that was worked out in the file can have more than two
 * decimals, and is what its cell shows: rounded, on the text.
 */
function amountIn(text: string): Money | null {
  const typed = clean(text).replaceAll(/^(บาท|฿)\s*|\s*(บาท|฿)$/g, "");

  if (!/^(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d+)?$/.test(typed)) return null;

  const [whole, part = ""] = typed.replaceAll(",", "").split(".");
  const satang = BigInt(whole + part.slice(0, 2).padEnd(2, "0"));
  const digits = String(satang + BigInt((part[2] ?? "0") >= "5" ? 1 : 0)).padStart(3, "0");

  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const nothing = "0.00";
const isNone = (text: string) => /^[-–0.,\s]*$/.test(clean(text));

/** "INV-" and the like in front of a number that is digits alone. */
const isShort = (number: string) => /^\d+$/.test(number);

/** A number on two lines, or digits with a space between them: it can be two numbers. */
const isUnclear = (number: string) => /[\p{Cc}\p{Zl}\p{Zp}]|^\d+\s[\d\s]*$/u.test(number);

/**
 * A line under the rows that only adds them up. Its sum can be a formula without an answer, and then
 * there is a word for it beside it, or nothing at all.
 */
function isTotal(
  said: Record<OldColumn, string>,
  cells: string[],
  isUnsolved: (column: OldColumn) => boolean,
): boolean {
  const isWord = (text: string) => /รวม|total/i.test(text);
  const isBlank = (column: OldColumn) =>
    !isUnsolved(column) && (said[column].trim() === "" || isWord(said[column]));

  return (
    (["number", "poNumber", "client", "invoicedOn", "paidOn"] as const).every(isBlank) &&
    (isUnsolved("total")
      ? cells.some(isWord) || cells.every((cell) => cell.trim() === "")
      : amountIn(said.total) !== null &&
        (cells.some(isWord) || cells.filter((cell) => cell.trim() !== "").length <= 3))
  );
}

// ── All of them ─────────────────────────────────────────────────────────────────────

/** A number that is used already, in small letters. `clientId` is null when it was issued here. */
export type UsedNumber = { number: string; clientId: string | null };

export function checkedList(
  { rows }: OldSheet,
  {
    matched,
    prefix,
    fixes,
    clients,
    used,
    saved,
    today,
  }: {
    matched: Matched;
    /** What goes in front of a short number. Null until a person has said so. */
    prefix: string | null;
    fixes: Record<number, Fix>;
    clients: { id: string; name: string }[];
    used: UsedNumber[];
    /** What went in from this file. It stays as it was saved, whatever is said of the rest. */
    saved: OldRow[];
    today: string;
  },
): OldList {
  const totals: Money[] = [];
  const found: OldRow[] = [];

  for (const row of rows) {
    const { at, cells } = row;
    const before = saved.find((one) => one.at === at);

    if (before) {
      found.push({ ...before, state: "known" });
      continue;
    }

    const inFile = Object.fromEntries(
      oldColumns.map((column) => {
        const from = matched[column];

        return [column, from === null ? "" : clean(cells[from] ?? "")];
      }),
    ) as Record<OldColumn, string>;

    const isUnsolved = (column: OldColumn) => row.unsolved?.has(matched[column] ?? -1) ?? false;

    if (oldColumns.every((column) => inFile[column] === "" && !isUnsolved(column))) continue;
    if (isTotal(inFile, cells, isUnsolved)) {
      const sum = amountIn(inFile.total);

      if (sum !== null) totals.push(sum);
      continue;
    }

    found.push(rowOf(row, inFile, isUnsolved));
  }

  function rowOf(
    { at, shared, merged }: OldSheet["rows"][number],
    inFile: Record<OldColumn, string>,
    isWithoutAnswer: (column: OldColumn) => boolean,
  ): OldRow {
    const { clientId: chosen, leftOutFor, isPaidWhole, ...byHand } = fixes[at] ?? {};
    const typed: Partial<Record<OldColumn, string>> = Object.fromEntries(
      Object.entries(byHand).map(([column, text]) => [column, clean(text)]),
    );
    const said = { ...inFile, ...typed };
    const problems: OldRowProblem[] = [];
    const wrong = (is: OldRowProblem["is"], column: OldColumn) => {
      problems.push({ is, in: column });

      return null;
    };
    const day = (column: "invoicedOn" | "paidOn" | "dueOn", isAhead: boolean) => {
      const read = dayIn(said[column]);

      if ("wrong" in read) return wrong(read.wrong, column);

      return read.day > today && !isAhead ? wrong("day_ahead", column) : read.day;
    };

    /** What it comes to, the file does not say. That is not the same as nothing. */
    const isUnsolved = (column: OldColumn) =>
      typed[column] === undefined && isWithoutAnswer(column);
    /** One amount for several rows or columns. How much of it is this one's, the file does not say. */
    const isShared = (column: "total" | "paid") => {
      const from = matched[column];

      return (
        typed[column] === undefined &&
        from !== null &&
        (shared.includes(from) ||
          Object.values(matched).some(
            (other) =>
              other !== null && other !== from && startOf(merged, other) === startOf(merged, from),
          ))
      );
    };

    const isWithoutPrefix = isShort(said.number) && prefix === null;
    const number = isShort(said.number) ? clean((prefix ?? "") + said.number) : said.number;
    // Two branches of one company have one name, and which of them it is, the file does not say.
    const named = clients.filter(({ name }) => asOneName(name) === asOneName(said.client));
    const clientId = chosen ?? (named.length === 1 ? named[0].id : null);
    const before = isWithoutPrefix
      ? []
      : used.filter((one) => one.number === number.toLowerCase());
    // In already. That is only certain once the whole number and the client are.
    const isKnown = clientId !== null && before.some((one) => one.clientId === clientId);

    if (number === "") wrong("no_number", "number");
    else if (isUnclear(number)) wrong("unreadable", "number");
    else if (isWithoutPrefix) wrong("short_number", "number");
    else if (number.length > 40) wrong("too_long", "number");
    else if (before.some((one) => one.clientId === null)) wrong("issued_here", "number");
    else if (clientId !== null && before.length > 0 && !isKnown) wrong("other_client", "number");
    if (clientId === null) wrong("no_client", "client");
    if (said.poNumber.length > 60) wrong("too_long", "poNumber");
    if (isUnsolved("poNumber")) wrong("unreadable", "poNumber");

    const invoicedOn = day("invoicedOn", false);
    const dueOn = said.dueOn === "" && !isUnsolved("dueOn") ? null : day("dueOn", true);

    if (invoicedOn !== null && dueOn !== null && dueOn < invoicedOn) wrong("due_before", "dueOn");

    const total = amountIn(said.total);

    if (isShared("total")) wrong("shared_amount", "total");
    else if (total === null || total === nothing) wrong("unreadable", "total");

    // What the file says itself comes first, also when its column is found later.
    const isPaidNone = isNone(said.paid) && !isUnsolved("paid");
    const isWhole = isPaidWhole && isPaidNone && said.paidOn !== "";
    const paid = isWhole ? total : isPaidNone ? nothing : amountIn(said.paid);

    if (isShared("paid") && paid !== nothing && !isWhole) wrong("shared_amount", "paid");
    else if (paid === null && !isWhole) wrong("unreadable", "paid");
    else if (paid !== null && total !== null && less(paid, total) !== nothing) {
      wrong("paid_too_much", "paid");
    }
    // How much it was, the day does not say. It can have been a part.
    if (paid === nothing && said.paidOn !== "") wrong("day_without_amount", "paid");

    const paidOn = said.paidOn === "" && !isUnsolved("paidOn") ? null : day("paidOn", false);

    return {
      at,
      said,
      number,
      clientId,
      invoicedOn,
      dueOn,
      total,
      paid: paid ?? nothing,
      paidOn,
      problems,
      state: isKnown ? "known" : leftOutFor ? "out" : problems.length > 0 ? "waiting" : "ready",
    };
  }

  // Two rows with one number: which of them is right is not for us to say.
  const isIn = ({ number, state }: OldRow) => number !== "" && state !== "known" && state !== "out";
  const times = new Map<string, number>();

  for (const row of found.filter(isIn)) {
    times.set(row.number.toLowerCase(), (times.get(row.number.toLowerCase()) ?? 0) + 1);
  }

  const checked = found.map((row): OldRow =>
    isIn(row) && times.get(row.number.toLowerCase())! > 1
      ? { ...row, state: "waiting", problems: [...row.problems, { is: "twice", in: "number" }] }
      : row,
  );
  const readable = checked.flatMap(({ total }) => (total === null ? [] : [total]));
  const worked = sumOf(readable);

  return {
    rows: checked,
    sum: {
      worked,
      counted: readable.length,
      // A total for each month is as good as one for all of them.
      said: totals.length > 1 && sumOf(totals) === worked ? worked : (totals.at(-1) ?? null),
    },
  };
}

// ── What is in the way ──────────────────────────────────────────────────────────────

/** Rows that wait for the same thing, to be said in one line. */
export type Waiting = OldRowProblem & {
  key: string;
  /** The number or the day it is about, as the file says it. Empty where the rows differ. */
  what: string;
  rows: OldRow[];
};

const aboutOneThing: OldRowProblem["is"][] = [
  "twice", "no_such_day", "buddhist_year", "short_year", "unlikely_year", "day_ahead",
];

export function waitingFor(rows: OldRow[]): Waiting[] {
  const groups = new Map<string, Waiting>();

  for (const row of rows.filter(({ state }) => state === "waiting")) {
    for (const problem of row.problems) {
      const what = !aboutOneThing.includes(problem.is)
        ? ""
        : problem.is === "twice"
          ? row.number
          : row.said[problem.in];
      const key = [problem.is, problem.in, what.toLowerCase()].join(":");
      const group = groups.get(key) ?? { ...problem, key, what, rows: [] };

      group.rows.push(row);
      groups.set(key, group);
    }
  }

  return [...groups.values()].sort(
    (a, b) => oldRowProblems.indexOf(a.is) - oldRowProblems.indexOf(b.is),
  );
}

/** Rows without a client, put together by what the file has of one, or how their PO begins. */
export function byBeginning(rows: OldRow[]): { begins: string; rows: OldRow[] }[] {
  const groups = new Map<string, OldRow[]>();

  for (const row of rows) {
    const { client, poNumber } = row.said;
    const begins = client || (/^\D+/.exec(poNumber)?.[0] ?? poNumber.slice(0, 3));

    groups.set(begins, [...(groups.get(begins) ?? []), row]);
  }

  return [...groups]
    .map(([begins, rows]) => ({ begins, rows }))
    .sort((a, b) => b.rows.length - a.rows.length);
}
