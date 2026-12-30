import { plainForms, type LineFields } from "./lines";

/**
 * The words a client's list uses for its columns and its units, in the three languages
 * they arrive in. Data, kept apart from the code that reads it.
 */

/** What a column is: one of an Item's fields, or something an Item does not hold. */
export type Column = keyof LineFields | "ignored";

const headings: Record<Column, string[]> = {
  productName: [
    "name", "item", "items", "item name", "product", "products", "product name", "goods",
    "goods name", "material", "material name", "article", "article name", "commodity",
    "名称", "名稱", "品名", "产品", "產品", "产品名称", "產品名稱", "商品", "商品名称", "商品名稱",
    "物料", "物料名称", "物料名稱", "货物名称", "貨物名稱", "货品名称", "貨品名稱", "项目", "項目",
    "项目名称", "項目名稱", "物品", "物品名称", "物品名稱", "材料名称", "材料名稱",
    "ชื่อ", "รายการ", "รายการสินค้า", "สินค้า", "ชื่อสินค้า", "ชื่อรายการ", "ชื่อวัสดุ", "วัสดุ",
  ],
  description: [
    "description", "item description", "product description", "material description",
    "goods description", "desc", "specification", "specifications", "spec", "specs",
    "detail", "details", "size", "model", "brand",
    "规格", "規格", "规格型号", "規格型號", "型号", "型號", "说明", "說明", "描述", "物料描述",
    "产品描述", "產品描述", "产品说明", "產品說明", "技术参数", "技術參數", "参数", "參數", "尺寸",
    "品牌", "详细说明", "詳細說明",
    "รายละเอียด", "รายละเอียดสินค้า", "คุณสมบัติ", "คุณลักษณะ", "สเปค", "สเปก", "ขนาด", "รุ่น",
    "ยี่ห้อ",
  ],
  quantity: [
    "quantity", "qty", "q'ty", "quantity required", "required quantity", "required qty",
    "qty required", "order quantity", "order qty", "amount required",
    "数量", "數量", "需求数量", "需求數量", "采购数量", "採購數量", "订购数量", "訂購數量",
    "申请数量", "申請數量", "需求量", "采购量", "採購量",
    "จำนวน", "ปริมาณ", "จำนวนที่ต้องการ", "จำนวนที่สั่ง",
  ],
  unit: [
    "unit", "units", "uom", "u/m", "unit of measure", "quantity unit", "qty unit",
    "单位", "單位", "计量单位", "計量單位", "数量单位", "數量單位", "基本单位", "基本單位",
    "หน่วย", "หน่วยนับ",
  ],
  materialCode: [
    "code", "item code", "item no", "item number", "material code", "material no",
    "material number", "product code", "product no", "part no", "part number", "sku",
    "article no", "article number", "goods code", "catalog no", "catalogue no",
    "编码", "編碼", "编号", "編號", "代码", "代碼", "物料编码", "物料編碼", "物料编号", "物料編號",
    "物料代码", "物料代碼", "物料号", "物料號", "产品编码", "產品編碼", "产品编号", "產品編號",
    "商品编码", "商品編碼", "商品编号", "商品編號", "存货编码", "存貨編碼", "材料编码", "材料編碼",
    "货号", "貨號", "料号", "料號",
    "รหัส", "รหัสสินค้า", "รหัสวัสดุ", "รหัสพัสดุ", "รหัสรายการ",
  ],
  clientRequestNumber: [
    "request no", "request number", "requisition no", "requisition number",
    "purchase request", "purchase request no", "purchase request number",
    "purchase requisition", "purchase requisition no", "pr no", "pr number", "pr", "pr#",
    "rfq no", "rfq number", "client request number", "client request no", "enquiry no",
    "inquiry no",
    "申请单号", "申請單號", "申请编号", "申請編號", "采购申请", "採購申請", "采购申请号", "採購申請號",
    "采购申请编号", "採購申請編號", "采购申请单号", "採購申請單號", "请购单号", "請購單號",
    "请购单", "請購單", "需求单号", "需求單號", "需求编号", "需求編號", "询价单号", "詢價單號",
    "询价编号", "詢價編號", "客户申请编号", "客戶申請編號",
    "เลขที่ใบขอซื้อ", "ใบขอซื้อ", "เลขที่คำขอ", "เลขที่ขอซื้อ", "เลขที่ pr",
  ],
  // Known, and not something an Item holds. Named so that "unit price" is never read as
  // a unit, and "line amount" never as a quantity.
  ignored: [
    "no", "#", "s/n", "sn", "sr no", "serial", "serial no", "line", "line no", "seq",
    "price", "unit price", "unit cost", "cost", "amount", "total", "total price",
    "total amount", "line total", "currency", "vat", "discount", "remark", "remarks",
    "note", "notes", "comment", "comments", "date", "delivery date", "required date",
    "due date", "lead time", "image", "picture", "photo", "supplier", "department",
    "序号", "序號", "行号", "行號", "单价", "單價", "价格", "價格", "金额", "金額", "总价", "總價",
    "合计", "合計", "总计", "總計", "备注", "備註", "日期", "交货日期", "交貨日期", "需求日期",
    "交期", "图片", "圖片", "供应商", "供應商", "部门", "部門", "币种", "幣種", "税率", "稅率",
    "ลำดับ", "ลำดับที่", "ที่", "ราคา", "ราคาต่อหน่วย", "ราคา/หน่วย", "ราคาต่อหน่วย (บาท)",
    "ราคารวม", "จำนวนเงิน", "รวม", "รวมเงิน", "หมายเหตุ", "วันที่", "วันที่ต้องการ", "กำหนดส่ง",
    "รูป", "รูปภาพ", "ผู้ขาย", "แผนก",
  ],
};

const byHeading = new Map<string, Column>(
  (Object.entries(headings) as [Column, string[]][]).flatMap(([column, words]) =>
    words.map((word) => [headingKey(word), column] as const),
  ),
);

const longestFirst = [...byHeading].sort(([a], [b]) => b.length - a.length);

/** Longer than this is a sentence, not a heading. */
const headingLength = 60;

function headingKey(text: string): string {
  return plainForms(text)
    .toLowerCase()
    .replace(/[*:.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Which column a heading names, or null for words this app does not know.
 *
 * The longest known word inside the cell wins, which is what tells 物料编码 from 物料 and
 * "unit price" from "unit".
 */
export function columnNamed(cell: string): Column | null {
  const whole = headingKey(cell);

  if (whole === "" || whole.length > headingLength) return null;

  const exact = byHeading.get(whole);

  if (exact) return exact;

  // What is in brackets is usually a remark about the heading: 数量(箱), Qty (pcs).
  const outside = headingKey(whole.replace(/\([^)]*\)|\[[^\]]*\]/g, " "));
  const exactOutside = byHeading.get(outside);

  if (exactOutside) return exactOutside;

  for (const [word, column] of longestFirst) {
    if (contains(outside, word)) return column;
  }

  return null;
}

/**
 * Whether a cell is a heading and nothing more, in one language or several: `品名 Product
 * name`, "Qty (pcs)". "Material handling gloves" only has a heading's word in it.
 */
export function isHeading(cell: string): boolean {
  const whole = headingKey(cell);

  if (byHeading.has(whole)) return true;

  let rest = isBareUnit(unitInHeading(cell)) ? whole.replace(/\([^)]*\)|\[[^\]]*\]/, " ") : whole;

  if (rest.trim() === "" || rest.length > headingLength) return false;

  for (const [word] of longestFirst) {
    if (contains(rest, word)) rest = rest.replace(word, " ");
  }

  return rest.split(/[\s/|()[\]-]+/).every((word) => word === "" || byHeading.has(word));
}

/** Headings that stand over the client's own row numbers as often as over anything else. */
export function mayNumberRows(label: string): boolean {
  return /^(?:(?:items?|no|number|#|项目|項目|编号|編號|รายการ|ที่)[\s/]*)+$/.test(headingKey(label));
}

/** Whether a column of bare numbers under this heading is the client's count of their rows. */
export function numbersRows(label: string): boolean {
  return (
    mayNumberRows(label) ||
    /^(?:(?:no|#|s\/n|sn|sr|serial|line|seq|序[号號]|行[号號]|ลำดับที่|ลำดับ)[\s/]*)+$/.test(headingKey(label))
  );
}

/** Latin words are matched whole; Chinese and Thai are written without spaces. */
function contains(text: string, word: string): boolean {
  if (!/^[\x20-\x7E]+$/.test(word)) return text.includes(word);
  // "no", "pr" and "#" are too short to look for inside something longer.
  if (word.length < 3) return false;

  const at = text.indexOf(word);

  return (
    at !== -1 &&
    !/[a-z0-9]/.test(text[at - 1] ?? "") &&
    !/[a-z0-9]/.test(text[at + word.length] ?? "")
  );
}

/** Things that are counted. A number beside one of these is how many the client wants. */
const counted = new Set(
  (
    "pc pcs piece pieces ea each unit units set sets pair pairs box boxes bx pack packs " +
    "packet packets pkt pkts pk bag bags bottle bottles btl btls roll rolls carton cartons ctn ctns " +
    "case cases tube tubes vial vials can cans sheet sheets dozen dozens doz dz kit kits " +
    "tray trays jar jars drum drums tin tins sachet sachets strip strips ream reams " +
    "bundle bundles ampoule ampoules amp amps tablet tablets tab tabs capsule capsules cap caps barrel barrels " +
    "pallet pallets canister canisters syringe syringes " +
    "个 個 只 隻 件 盒 箱 包 袋 瓶 支 枝 卷 捲 套 双 雙 对 對 台 臺 张 張 片 把 条 條 根 桶 罐 副 " +
    "本 块 塊 打 粒 板 听 聽 付 组 組 枚 顶 頂 辆 輛 节 節 管 筒 捆 扎 托 份 床 " +
    "ชิ้น กล่อง แพ็ค แพค แพ็ก ขวด ถุง ม้วน ชุด คู่ ลัง อัน ซอง หลอด แผ่น ตัว เครื่อง กระป๋อง โหล " +
    "ห่อ หน่วย เส้น ใบ ด้าม แกลลอน ถัง เม็ด แผง ก้อน เล่ม"
  ).split(" "),
);

/**
 * Things that are measured. Beside a quantity column these are a unit like any other; at
 * the end of a sentence "5 ml" is far more often the size of the syringe.
 */
const measured = new Set(
  (
    "kg kgs g gm gram grams mg ton tons tonne tonnes lb lbs l lt ltr litre litres liter liters ml cc m mtr " +
    "metre metres meter meters cm mm ft inch inches gal gallon gallons sqm " +
    "公斤 千克 克 毫克 吨 噸 升 公升 毫升 米 公尺 厘米 毫米 平方米 " +
    "กก กก. กิโลกรัม กรัม ลิตร มล มล. มิลลิลิตร เมตร ซม ซม. เซนติเมตร"
  ).split(" "),
);

/** Units that say one thing, whichever language or short form they are written in. */
const kinds = new Map(
  Object.entries({
    piece: "pc pcs piece pieces ea 个 個 只 隻 ชิ้น อัน",
    pack: "pack packs packet packets pkt pkts pk 包 แพ็ค แพค แพ็ก ห่อ",
    box: "box boxes bx 盒 กล่อง",
    carton: "carton cartons ctn ctns case cases 箱 ลัง",
    bag: "bag bags 袋 ถุง",
    bottle: "bottle bottles btl btls 瓶 ขวด",
    roll: "roll rolls 卷 捲 ม้วน",
    pair: "pair pairs 双 雙 对 對 คู่",
    set: "set sets kit kits 套 组 組 ชุด",
  }).flatMap(([kind, words]) => words.split(" ").map((word) => [word, kind] as const)),
);

/** What a unit counts in: `boxes`, `bx.`, `盒` and `กล่อง` are all "box". */
export function unitKind(word: string): string {
  const plain = plainForms(word).trim().toLowerCase().replace(/\.$/, "");

  return kinds.get(plain) ?? plain.replace(/(?<=.)s$/, "");
}

/**
 * `box`, `box of 50`, `boxes (50 pcs)` and `pcs/box` are units; `box, blue` is not. Only a
 * known word counts, so that a catheter's "14 Fr" is never fourteen of something.
 */
export function isUnit(text: string, { measures }: { measures: boolean }): boolean {
  const word = unitWord(text);

  return word !== null && (counted.has(word) || (measures && measured.has(word)));
}

/** `box` or `pcs/box`, with no remark after it: "box (also 8 masks)" says more than a unit. */
export function isBareUnit(text: string): boolean {
  return text
    .split("/")
    .every((part) => /^[^\s\d,;:()]+$/.test(part.trim()) && isUnit(part, { measures: true }));
}

function unitWord(text: string): string | null {
  const match = /^([^\s\d,;:()/]+?)\.?(?:\s+of\s+\d[^,;]*|\s*\((?!\s*(?:or|或|หรือ))[^)]*\)|\s*\/\s*[^\s\d,;]+)?$/.exec(
    plainForms(text).trim().toLowerCase(),
  );

  return match?.[1] ?? null;
}

/** The unit a heading states for its whole column: 数量(箱), "Qty (pcs)". */
export function unitInHeading(cell: string): string {
  const inside = /\(([^)]*)\)|\[([^\]]*)\]/.exec(plainForms(cell));
  const text = (inside?.[1] ?? inside?.[2] ?? "").trim();

  return isUnit(text, { measures: true }) ? text : "";
}

/** The word a totals row opens with. */
export function isTotal(cell: string): boolean {
  return /^((grand |sub ?-?)?total|合\s*[计計]|[总總][计計]|小[计計]|รวม(ทั้งหมด|ทั้งสิ้น)?)$/.test(
    headingKey(cell),
  );
}
