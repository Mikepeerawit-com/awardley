import type { Money } from "@/lib/price-sheet/price-sheet";

const digits = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const places = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];

/** An amount of baht in Thai words, as it stands under the total of a Thai paper. */
export function bahtWords(money: Money): string {
  const [whole, part] = money.split(".");
  const baht = inWords(whole);
  const satang = inWords(part);

  if (satang === "") return `${baht || "ศูนย์"}บาทถ้วน`;

  return `${baht === "" ? "" : `${baht}บาท`}${satang}สตางค์`;
}

/** Nothing for zero. Above a million the millions are a number of their own. */
function inWords(written: string): string {
  const number = written.replace(/^0+/, "");

  if (number.length > 6) {
    const rest = inWords(number.slice(-6));

    return `${inWords(number.slice(0, -6))}ล้าน${rest === "หนึ่ง" ? "เอ็ด" : rest}`;
  }

  return [...number]
    .map((figure, index) => {
      const place = number.length - 1 - index;
      const digit = Number(figure);

      if (digit === 0) return "";
      if (place === 0 && digit === 1 && number.length > 1) return "เอ็ด";
      if (place === 1 && digit === 1) return "สิบ";
      if (place === 1 && digit === 2) return "ยี่สิบ";

      return digits[digit] + places[place];
    })
    .join("");
}

const ones = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** As far as the boxes for a quantity and a price can take a whole paper. */
const thousands = [
  "", " thousand", " million", " billion", " trillion", " quadrillion", " quintillion",
  " sextillion",
];

/** The same amount in English words, for a paper that is all in English. */
export function bahtWordsInEnglish(money: Money): string {
  const [whole, part] = money.split(".");
  const baht = inEnglish(whole);
  const satang = inEnglish(part);
  const words =
    satang === ""
      ? `${baht || "zero"} baht only`
      : `${baht === "" ? "" : `${baht} baht and `}${satang} satang`;

  return words[0].toUpperCase() + words.slice(1);
}

/** Nothing for zero. Three figures at a time, from the left. */
function inEnglish(written: string): string {
  const groups = written.padStart(Math.ceil(written.length / 3) * 3, "0").match(/.{3}/g)!;

  return groups
    .flatMap((group, index) => {
      const hundreds = Number(group[0]);
      const rest = Number(group.slice(1));
      const under =
        rest < 20 ? ones[rest] : [tens[Math.floor(rest / 10)], ones[rest % 10]].filter(Boolean).join("-");
      const said = [hundreds === 0 ? "" : `${ones[hundreds]} hundred`, under].filter(Boolean);

      return said.length === 0 ? [] : said.join(" ") + thousands[groups.length - 1 - index];
    })
    .join(" ");
}
