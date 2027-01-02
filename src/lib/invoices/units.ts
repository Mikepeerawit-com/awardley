/**
 * What a thing is counted in, in the words of both languages of an invoice. A unit that is not
 * here stays as it is written: a client may count in anything.
 */
const units: [thai: string[], english: string, asWritten: string[]][] = [
  [
    ["ชิ้น", "อัน", "ตัว", "เส้น", "หลอด", "ใบ", "ดอก", "ดวง", "ลูก", "แท่ง", "เม็ด", "ท่อน", "ด้าม", "เล่ม"],
    "pcs",
    ["pcs", "pc", "pce", "pces", "piece", "pieces", "ea", "each", "个", "件", "只", "支", "根", "条", "把", "pcs/个"],
  ],
  [["เครื่อง"], "units", ["unit", "units", "台", "部"]],
  [["ชุด"], "sets", ["set", "sets", "套", "组"]],
  [["คู่"], "pairs", ["pair", "pairs", "prs", "双", "对", "副"]],
  [["กล่อง"], "boxes", ["box", "boxes", "盒", "箱"]],
  [["ลัง"], "cartons", ["carton", "cartons", "ctn", "ctns"]],
  [["แพ็ค", "แพค", "ห่อ"], "packs", ["pack", "packs", "pk", "pkt", "包"]],
  [["ม้วน"], "rolls", ["roll", "rolls", "卷"]],
  [["แผ่น"], "sheets", ["sheet", "sheets", "张", "片"]],
  [["ถุง"], "bags", ["bag", "bags", "袋"]],
  [["ขวด"], "bottles", ["bottle", "bottles", "瓶"]],
  [["กระป๋อง"], "cans", ["can", "cans", "罐"]],
  [["ถัง"], "drums", ["drum", "drums", "桶"]],
  [["เมตร", "ม."], "m", ["m", "meter", "metre", "meters", "metres", "米"]],
  [["กก.", "กิโลกรัม", "กิโล"], "kg", ["kg", "kgs", "公斤", "千克"]],
  [["ลิตร"], "L", ["l", "litre", "liter", "litres", "liters", "升"]],
  [["โหล"], "dozen", ["dozen", "dz", "打"]],
];

const key = (unit: string) => unit.trim().toLowerCase().replace(/\.$/, "");

/** A PO's unit in Thai, for the invoice. */
export function unitInThai(written: string): string {
  return units.find(([, , others]) => others.includes(key(written)))?.[0][0] ?? written;
}

/** A unit of an invoice that is all in English. */
export function unitInEnglish(unit: string): string {
  return units.find(([thai]) => thai.some((word) => key(word) === key(unit)))?.[1] ?? unit;
}
