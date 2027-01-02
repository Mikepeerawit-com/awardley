import { plainForms, withoutInvisibles } from "@/lib/item-list/lines";
import { isBareUnit } from "@/lib/item-list/words";

import {
  bahtWithin,
  currencyDeclared,
  isInAnotherCurrency,
  isOfMoney,
  namesAnotherCurrency,
  saysBaht,
} from "./currency";

/**
 * **What a client's PO says, read by where its words stand** and never by the order they come in,
 * which in many files is jumbled. Plain code, and it guesses nothing: what it does not find is
 * left for a person, who also types the PO's total for the lines to be held against.
 *
 * A line of the order is found by its tax rate. Beside the rate, from left to right, stand the
 * quantity, the price each without tax, the rate, and one more number. A rate with no such numbers
 * beside it ("100% on delivery") is part of the small print.
 */

/** One word of the file, in points from the top left of its page. */
export type PoWord = { page: number; text: string; left: number; right: number; top: number };

/** What a PO may be that no invoice here is made from, or not without typing it. */
export const unusable = ["mixed_vat", "other_rate", "other_currency", "no_lines"] as const;

/** What is written, with no thousands marks. It becomes a number where a typed one does. */
export type PoReadLine = {
  label: string;
  poName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  /** Of its VAT, in hundredths of a percent, whether an invoice here can have it or not. */
  rate: number;
};

export type PoRead = {
  number: string;
  /** `yyyy-mm-dd`, or blank. */
  orderedOn: string;
  vatRate: 0 | 700 | null;
  lines: PoReadLine[];
  /** Whether it names another money than baht, also where no lines are found. */
  isInOtherMoney: boolean;
  /** Why it cannot be taken over as it was read. */
  problem: (typeof unusable)[number] | null;
  /** All of it, a row at a time, to look for a client's name in. */
  rows: string[];
};

/** How far from the rate a word of the same line may stand, for a name that takes two rows. */
const sameLine = 6;
const sameRow = 3;
/** Two words closer than this were written as one; further apart than that, in two columns. */
const touching = 1;
/** And further apart than this they are not in one sentence. */
const widest = 12;
const sameColumn = 5;

const number = /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/;
const chinese = /\p{Script=Han}/u;
const ownScript = /[\p{Script=Han}\p{Script=Thai}]/u;

const inPlainForms = (words: PoWord[]): PoWord[] =>
  words.map((word) => ({ ...word, text: plainForms(withoutInvisibles(word.text)) }));

/** All that a file says, a row at a time, each from the left. */
const rowsIn = (words: PoWord[]): string[] =>
  rowsOf(inPlainForms(words)).map((row) => joined(row));

/** The same with a tab where two words stand further apart than in a sentence. */
export const cellsIn = (words: PoWord[]): string[] =>
  rowsOf(inPlainForms(words)).map((row) => joined(row, "\t"));

export function readPo(words: PoWord[]): PoRead {
  const plain = inPlainForms(words);
  const rows = rowsIn(words);
  const lines = plain
    .flatMap((word) => lineAt(word, plain) ?? [])
    .sort((a, b) => a.page - b.page || a.top - b.top);
  const rates = new Set(lines.map(({ line }) => line.rate));
  const [rate] = rates;
  const vatRate = rates.size === 1 && (rate === 0 || rate === 700) ? rate : null;
  const cells = rowsOf(plain).map((row) =>
    columnsOf([...row].sort((a, b) => a.left - b.left)).map(textOf),
  );
  const isInOtherMoney = namesAnother(rows, cells);

  return {
    number: firstIn(rows, orderNumber),
    orderedOn: dayIn(rows),
    vatRate,
    lines: lines.map(({ line }) => line),
    isInOtherMoney,
    problem:
      lines.length === 0
        ? "no_lines"
        : isInOtherMoney
          ? "other_currency"
          : rates.size > 1
            ? "mixed_vat"
            : vatRate === null
              ? "other_rate"
              : null,
    rows,
  };
}

function lineAt(rateWord: PoWord, words: PoWord[]) {
  const rate = /^(\d{1,2}(?:\.\d{1,2})?)%$/.exec(rateWord.text)?.[1];

  if (rate === undefined) return null;

  const beside = words
    .filter(
      (word) =>
        word !== rateWord &&
        word.page === rateWord.page &&
        Math.abs(word.top - rateWord.top) <= sameLine,
    )
    .sort((a, b) => a.left - b.left);
  const before = beside.filter((word) => word.left < rateWord.left);
  const isFollowed = beside.some((word) => word.left > rateWord.left && number.test(word.text));
  const [quantity, price] = before.filter((word) => number.test(word.text)).slice(-2);

  if (!isFollowed || !quantity || !price) return null;

  const columns = columnsOf(before.filter((word) => word.left < quantity.left));

  if (isSum(columns.map(textOf))) return null;

  const label = /^\d{1,5}$/.test(textOf(columns[0] ?? [])) ? textOf(columns.shift()!) : "";
  const name = nameAmong(columns);
  const between = before.filter((word) => word.left > quantity.left && word.left < price.left);
  const unit =
    between.length > 0
      ? textOf(between)
      : (columns
          .slice(columns.indexOf(name) + 1)
          .map(textOf)
          .findLast((text) => /^\D{1,10}$/.test(text)) ?? "");

  return {
    page: rateWord.page,
    top: rateWord.top,
    line: {
      label,
      poName: textOf(name),
      quantity: quantity.text.replaceAll(",", ""),
      unit,
      unitPrice: price.text.replaceAll(",", ""),
      rate: Math.round(Number(rate) * 100),
    },
  };
}

/** The column that names the product: in words rather than a code, and the longest of those. */
function nameAmong(columns: PoWord[][]): PoWord[] {
  const weight = (column: PoWord[]) => {
    const text = textOf(column);

    return (ownScript.test(text) ? 2_000 : /\p{Ll}/u.test(text) ? 1_000 : 0) + text.length;
  };

  return columns.reduce((best, column) => (weight(column) > weight(best) ? column : best), []);
}

/** Words, from the left, in the columns they stand in, however many rows each has. */
function columnsOf(words: PoWord[]): PoWord[][] {
  const columns: { right: number; words: PoWord[] }[] = [];

  for (const word of words) {
    const last = columns.at(-1);

    if (last && word.left <= last.right + sameColumn) {
      last.words.push(word);
      last.right = Math.max(last.right, word.right);
    } else {
      columns.push({ right: word.right, words: [word] });
    }
  }

  return columns.map((column) => column.words);
}

/** A column's text. Chinese goes on in the next row with nothing between, as it is written. */
function textOf(column: PoWord[]): string {
  const rows = rowsOf(column).map((row) => joined(row));

  return rows.join(chinese.test(rows.join("")) ? "" : " ");
}

function rowsOf(words: PoWord[]): PoWord[][] {
  const rows: PoWord[][] = [];

  for (const word of [...words].sort((a, b) => a.page - b.page || a.top - b.top)) {
    const first = rows.at(-1)?.[0];

    if (first?.page === word.page && word.top - first.top <= sameRow) rows.at(-1)!.push(word);
    else rows.push([word]);
  }

  return rows;
}

function joined(row: PoWord[], apart = " "): string {
  return [...row]
    .sort((a, b) => a.left - b.left)
    .reduce(
      (text, word, at, all) => {
        if (at === 0) return word.text;

        const gap = word.left - all[at - 1].right;

        return `${text}${gap < touching ? "" : gap > widest ? apart : " "}${word.text}`;
      },
      "",
    );
}

// ── A row that is no goods ──────────────────────────────────────────────────────────

const vat = /\b(?:vat|tax|gst)\b|[税稅]|ภาษี/i;
/** What is kept back of a payment is no VAT. */
const keptBack = /withh|\bwht\b|หัก|预扣|預扣/i;
/** A sum has one of these in its name, or the word for VAT. */
const sum =
  /\b(?:sub|grand)?(?:total|ttl|amount|amt|due|payable)\b|รวม|ยอด|สุทธิ|ชำระ|เป็นเงิน|จำนวนเงิน|[合总總小][计計]|[总總金][额額]|[总總][价價]|[应應实實]付/i;
/** And nothing but these. `Tax invoice paper` and `Value pack` are goods. */
const wordsOfSum = new RegExp(
  String.raw`\b(?:sub|grand|g|final|overall|gross|nett?|invoice|order|po|total|subtotal|grandtotal|ttl|amounts?|amt|sum|balance|price|value|added|add|items?|qty|quantity|due|payable|to|pay|be|paid|in|of|for|the|this|all|after|before|less|discount|vat|tax|gst|rate|incl(?:uding|uded|usive)?|excl(?:uding|uded|usive)?|with|without|plus)\b|รวม|ยอด|เงิน|จำนวน|เป็น|ทั้ง|สิ้น|หมด|สุทธิ|ที่|ต้อง|ชำระ|ราคา|มูลค่า|เพิ่ม|ภาษี|แล้ว|ไม่|ก่อน|หลัง|หัก|ส่วนลด|รายการ|สินค้า|อัตรา|[合总總小计計应應实實付价價税稅金额額款含不未前后後增值率本页大写共]|${bahtWithin.source}`,
  "giu",
);

/**
 * A row that adds the others up, or is their VAT, and so is no goods: its name, wherever it stands, is
 * made of the words for that and of no other. One that says more is left for a person to see.
 */
function isSum(row: string[]): boolean {
  const called = row
    .map((cell) => plainForms(cell).replace(bahtWithin, " "))
    .find((cell) => /\p{L}/u.test(cell) && !isBareUnit(cell.trim()));

  return (
    called !== undefined &&
    (sum.test(called) || (vat.test(called) && !keptBack.test(called))) &&
    !/\p{L}/u.test(called.replace(wordsOfSum, " "))
  );
}

// ── The head, by the words in front of it ───────────────────────────────────────────

const orderNumber =
  /(?:订单(?:编)?号码?|P\.?O\.?\s*(?:no|number|#)|(?:purchase )?order (?:no|number)|เลขที่(?:ใบสั่งซื้อ|\s*PO)?)\.?\s*:?\s*([A-Z0-9][A-Z0-9/._-]{2,})/i;

/**
 * Whether the PO names another money that is known here: as its own, of a price or a sum, alone in
 * a cell, or anywhere at all where it does not say that it is in baht.
 */
function namesAnother(rows: string[], cells: string[][]): boolean {
  const declared = currencyDeclared(cells);

  return (
    declared === "another" ||
    cells.flat().some(isInAnotherCurrency) ||
    rows.some(
      (row) =>
        namesAnotherCurrency(row) && (declared !== "baht" || (isOfMoney(row) && !saysBaht(row))),
    )
  );
}

function firstIn(rows: string[], pattern: RegExp): string {
  for (const row of rows) {
    const found = pattern.exec(row);

    if (found) return found[1];
  }

  return "";
}

/** The day of the order, year first. Any other way round has two readings, so it has none. */
function dayIn(rows: string[]): string {
  for (const label of ["(?:订单|下单|制单|采购)日期|order date|P\\.?O\\.? date", "(?<!交货|交付|送货|打印)日期|(?<!delivery |print )date"]) {
    for (const row of rows) {
      const found = new RegExp(
        `(?:${label})\\s*:?\\s*(\\d{4})[./年-](\\d{1,2})[./月-](\\d{1,2})(?!\\d)`,
        "i",
      ).exec(row);

      if (!found) continue;

      const [year, month, day] = found.slice(1).map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));

      if (date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
        return date.toISOString().slice(0, 10);
      }
    }
  }

  return "";
}
