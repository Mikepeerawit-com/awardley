import { plainForms } from "@/lib/item-list/lines";
import { isHeading } from "@/lib/item-list/words";

/**
 * Which money a client writes in, as far as they say it in words that are known here. An invoice
 * here is in baht, so a price in another money is no price, and the PO's total that a person types
 * cannot show that.
 */

const baht = /^((thai )?baht|THB|(เงิน)?บาท(ไทย)?|฿|泰[铢銖])$/i;
export const bahtWithin = /(?<!\p{L})(?:(?:thai )?baht|THB)(?!\p{L})|บาท(?:ไทย)?|฿|泰[铢銖]/giu;

const isBaht = (written: string) => baht.test(written.trim());
export const saysBaht = (written: string) => written.search(bahtWithin) !== -1;

/** Codes that are also a word, a unit or a name for goods, and say nothing where no money is meant. */
const alsoWords = /^(ALL|ANG|BAM|BOB|CAD|COP|CUP|GEL|KGS|LAK|MAD|MOP|NAD|PEN|RON|SOS|TOP|TRY)$/;
const codes = Intl.supportedValuesOf("currency")
  .filter((code) => code !== "THB" && !alsoWords.test(code))
  .join("|");

/** The codes, signs and names that stand for another money wherever they are written. */
const another =
  /(?<![\p{L}\p{N}])(?:USD|CNY|CNH|RMB|EUR|JPY|HKD|SGD|GBP|MYR|VND|IDR|KRW|INR|TWD|AUD|NZD|CAD|CHF|LAK|KHR|MMK)(?!\p{L})|US\$|[$€£¥₩₫₹₱]|人民[币幣]|[美欧歐日港台韩韓][元圆圓币幣]|美金|英[镑鎊]|ดอลลาร์|หยวน|ยูโร|(?<!\p{L})(?:[万萬]?[元圆圓]|(?:dollar|euro|rupee|Dollar|Euro|Rupee)s?|(?:DOLLAR|EURO|RUPEE)S?|[Yy]uan|YUAN|[Rr]enminbi|RENMINBI|[Rr]inggit|RINGGIT)(?!\p{L})/u;
/** Any code, however it is written, in brackets or beside an amount. */
const codeBeside = new RegExp(
  `[([] ?(?:${codes}) ?[)\\]]|(?<![\\p{L}\\p{N}-])(?:${codes}) ?\\d[\\d,]*\\.\\d{2}(?!\\d)|\\d\\.\\d{2} ?(?:${codes})(?!\\p{L})`,
  "iu",
);
const codeAlone = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${codes})(?![\\p{L}\\p{N}-])`, "iu");

/** What speaks of money, in the heading of a column or in front of a sum. */
const ofMoney = /price|amount|total|[价價额額]|[合总總][计計]|ราคา|รวม|(?<!สกุล)เงิน|มูลค่า/i;

export const namesAnotherCurrency = (written: string) =>
  another.test(written) ||
  codeBeside.test(written) ||
  (ofMoney.test(written) && codeAlone.test(written));

/** Whether a cell is an amount in another money, or its name alone, and no words besides. */
export function isInAnotherCurrency(cell: string): boolean {
  const rest = cell
    .replace(new RegExp(another, "gu"), "")
    .replace(new RegExp(`^(?:${codes})$`, "i"), "");

  return (rest !== cell && /^[\d.,\s-]*$/.test(rest)) || codeBeside.test(cell);
}

/** What a currency is said under. */
const label =
  /(?<!\p{L})(?:currency|curr?|ccy)(?!\p{L})|[币幣][种種别別制]|[货貨][币幣]|[币幣](?= ?:)|สกุลเงิน|(?<!\p{L})prices?(?: (?:are|all|quoted|stated|shown|given))* in(?!\p{L})/iu;

export const isOfMoney = (heading: string) => ofMoney.test(plainForms(heading));

/** What may stand between that and the money itself. */
const between = new RegExp(
  `^(?:[\\s:.()\\[\\]/=-]|(?<!\\p{L})(?:code|is|no\\.?)(?!\\p{L})|代[码碼号號]|${label.source})+`,
  "iu",
);

/**
 * What the rows declare their money to be, a row in its cells: `Currency: THB`, `Currency Code` with
 * USD beside it, or the heading of a column with the money under it. Null where they declare none,
 * and unclear where more is said than is known here.
 */
export function currencyDeclared(rows: string[][]): "baht" | "another" | "unclear" | null {
  const said = rows.flatMap((cells, at) =>
    cells.flatMap((cell, column) => {
      const found = label.exec(cell);

      if (!found) return [];

      const inside = cell.slice(found.index + found[0].length).replace(between, "").trim();
      const beside = cells[column + 1] ?? "";
      const value = inside !== "" || isHeading(beside) ? inside : beside;
      const under = value === "" ? rows.slice(at + 1).flat() : [];

      if ([cell, value, ...under].some(namesAnotherCurrency) || codeAlone.test(value)) {
        return ["another" as const];
      }

      const isPlain =
        under.some(isBaht) ||
        (saysBaht(value) && !/[\p{L}\p{N}]/u.test(value.replace(bahtWithin, "")));

      return [isPlain ? ("baht" as const) : ("unclear" as const)];
    }),
  );

  return (["another", "unclear", "baht"] as const).find((one) => said.includes(one)) ?? null;
}
