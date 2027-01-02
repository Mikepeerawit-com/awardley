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
