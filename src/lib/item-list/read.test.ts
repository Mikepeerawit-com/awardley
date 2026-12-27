import { describe, expect, it } from "vitest";

import { checkLines, listLimits, type LineFields } from "./lines";
import { readGrid, readText, type GridRow, type ReadList } from "./read";

/** Lists clients really send, with invented goods: a line comes back right, or marked. */

function read(text: string): ReadList {
  const result = readText(text);

  if (!result.ok) throw new Error(`not read: ${result.problem}`);

  return result;
}

const readRows = (rows: string[][]) => read(rows.map((row) => row.join("\t")).join("\n"));

function line(fields: Partial<LineFields>): LineFields {
  return {
    productName: "",
    description: "",
    quantity: "",
    unit: "",
    materialCode: "",
    clientRequestNumber: "",
    ...fields,
  };
}

const fieldsOf = (list: ReadList): LineFields[] =>
  list.lines.map((entry) => {
    const { id, ...fields } = entry;

    void id;

    return fields;
  });

describe("headings", () => {
  const gloves = line({
    productName: "Blue gloves",
    description: "Size M",
    quantity: "1,200",
    unit: "box",
    materialCode: "ZX-01",
    clientRequestNumber: "REQ-7",
  });

  const fiveBoxes = line({ productName: "Blue gloves", quantity: "5", unit: "box" });

  it.each([
    ["English", ["Product name", "Specification", "Qty", "Unit", "Material code", "Request No."]],
    ["simplified Chinese", ["物料名称", "规格型号", "数量", "单位", "物料编码", "申请单号"]],
    ["traditional Chinese", ["物料名稱", "規格型號", "數量", "單位", "物料編碼", "申請單號"]],
    ["Thai", ["รายการ", "รายละเอียด", "จำนวน", "หน่วย", "รหัสสินค้า", "เลขที่ใบขอซื้อ"]],
    ["two languages in one cell", ["品名 Product name", "规格/Spec", "数量 Qty", "单位 Unit", "物料编码 Code", "申请单号 PR No."]],
    ["full-width and shouted", ["ＰＲＯＤＵＣＴ　ＮＡＭＥ", "SPEC.", "ＱＴＹ", "UNIT:", "MATERIAL CODE", "PR NO"]],
  ])("reads %s", (_language, headings) => {
    const row = ["Blue gloves", "Size M", "1,200", "box", "ZX-01", "REQ-7"];

    expect(fieldsOf(readRows([headings, row]))).toEqual([gloves]);
  });

  it("reads the columns in any order", () => {
    const list = readRows([
      ["申请单号", "Unit", "จำนวน", "物料编码", "规格", "Product"],
      ["REQ-7", "box", "1,200", "ZX-01", "Size M", "Blue gloves"],
    ]);

    expect(fieldsOf(list)).toEqual([gloves]);
  });

  it("finds them under a letterhead and a title", () => {
    const list = readRows([
      ["Example Clinic Supplies"],
      [""],
      ["Request for the spring quarter", "", "Date: 2 March"],
      ["No.", "Item", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
    ]);

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
  });

  it("does not take a price for a quantity, or a unit price for a unit", () => {
    const list = readRows([
      ["Item", "Unit price", "Amount", "Qty", "Unit", "Remarks"],
      ["Blue gloves", "17", "85", "5", "box", "urgent"],
    ]);

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
    // Said rather than dropped in silence.
    expect(list.unusedColumns).toEqual(["Unit price", "Amount", "Remarks"]);
  });

  it("tells a material's code from its name", () => {
    const list = readRows([
      ["物料编码", "物料", "数量", "单位"],
      ["ZX-01", "蓝色手套", "5", "盒"],
    ]);

    expect(fieldsOf(list)).toEqual([
      line({ materialCode: "ZX-01", productName: "蓝色手套", quantity: "5", unit: "盒" }),
    ]);
  });

  it("takes the description as the name when that is all there is", () => {
    const list = readRows([
      ["Item", "Description", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
      ["2", "White masks", "8", "pack"],
    ]);

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Blue gloves", quantity: "5", unit: "box" }),
      line({ productName: "White masks", quantity: "8", unit: "pack" }),
    ]);
    expect(list.unusedColumns).toEqual([]);
  });

  it.each([
    ["does not take a running number for a material code", "Item no.", ["", ""], [[], []]],
    ["keeps codes that count up under a heading for codes", "Material code", ["1", "2"], [["code_on_tender"], []]],
  ])("%s", (_what, heading, codes, problems) => {
    const rows = [["1", "Blue gloves", "5", "box"], ["2", "White masks", "8", "pack"]];
    const list = readRows([[heading, "Product", "Qty", "Unit"], ...rows]);

    expect(list.lines.map((entry) => entry.materialCode)).toEqual(codes);
    expect(checkLines(list.lines, ["1"])).toEqual(problems);
  });

  it.each([
    ["Material", "Material Description", ["10002345", "10002399"], ["10002345", "10002399"], []],
    ["物料", "物料描述", ["ZX-01", "ZX-07"], ["ZX-01", "ZX-07"], []],
    ["Material", "Description", ["10", "20"], ["10", "20"], []],
    ["Item", "Description", ["100234", "100240"], ["100234", "100240"], []],
    ["Item", "Description", ["742", "815"], ["742", "815"], []],
    ["Item", "Description", ["1", "4"], ["", ""], ["Item"]],
    ["Item", "Material Description", ["00010", "00030"], ["", ""], ["Item"]],
  ])("takes the name from the description when %s, %s holds %j", (first, second, cells, codes, unused) => {
    const list = readRows([
      [first, second, "Quantity", "Unit"],
      [cells[0], "Blue gloves", "5", "box"],
      [first, second, "Quantity", "Unit"],
      [cells[1], "White masks", "8", "pack"],
      ["Total", "", "13", ""],
    ]);

    expect(fieldsOf(list)).toEqual([
      line({ materialCode: codes[0], productName: "Blue gloves", quantity: "5", unit: "box" }),
      line({ materialCode: codes[1], productName: "White masks", quantity: "8", unit: "pack" }),
    ]);
    // A column of figures that is not used is said, in case it was more than a numbering.
    expect(list.unusedColumns).toEqual(unused);
  });

  it.each([
    ["a name beside a code", ["Item", "SKU"], ["N95", "A-123"], { materialCode: "A-123", productName: "N95", description: "White" }],
    ["a name beside a material", ["Item", "Material"], ["N95", "10002345"], { materialCode: "10002345", productName: "N95", description: "White" }],
    ["a number beside a code", ["Item", "SKU"], ["742", "A-123"], { materialCode: "A-123", productName: "White", description: "742" }],
  ])("never joins two codes into one: %s", (_what, headings, cells, fields) => {
    const list = readRows([[...headings, "Description", "Qty", "Unit"], [...cells, "White", "5", "box"]]);

    expect(fieldsOf(list)).toEqual([line({ ...fields, quantity: "5", unit: "box" })]);
    expect(checkLines(list.lines, [fields.materialCode])).toEqual([["code_on_tender"]]);
  });

  it.each([
    ["Item", "SKU"],
    ["Item no.", "Material"],
  ])("still leaves out a numbering under %s beside a code under %s", (numbering, code) => {
    const list = readRows([
      [numbering, code, "Description", "Qty", "Unit"],
      ["10", "ZX-01", "Blue gloves", "5", "box"],
      ["30", "ZX-07", "White masks", "8", "pack"],
    ]);

    expect(fieldsOf(list)).toEqual([
      line({ materialCode: "ZX-01", productName: "Blue gloves", quantity: "5", unit: "box" }),
      line({ materialCode: "ZX-07", productName: "White masks", quantity: "8", unit: "pack" }),
    ]);
  });

  it("keeps the code of a list of one, where nothing shows a numbering", () => {
    const list = readRows([["Item", "Description", "Qty", "Unit"], ["742", "Blue gloves", "5", "box"]]);

    expect(fieldsOf(list)).toEqual([
      line({ materialCode: "742", productName: "Blue gloves", quantity: "5", unit: "box" }),
    ]);
  });

  it("tells a numbering, a code, a size and a description apart in one list", () => {
    const list = readRows([
      ["Item", "Material", "Size", "Material Description", "Qty", "Unit"],
      ["10", "10002345", "M", "Blue gloves", "5", "box"],
      ["30", "10002399", "L", "White masks", "8", "pack"],
    ]);

    expect(fieldsOf(list)[0]).toEqual(
      line({ materialCode: "10002345", productName: "Blue gloves", description: "M", quantity: "5", unit: "box" }),
    );
  });

  it.each([
    ["one of them is words", "Description", ["N95", "Blue gloves"]],
    ["the other column is only a detail", "Size", ["N95", "KN95"]],
    ["nothing is described", "Description", ["N95", "KN95"], ["", ""]],
    ["the heading says product name", "Description", ["N95", "KN95"], ["White", "Large"], "Product Name"],
    ["the heading says 产品名称", "描述", ["N95", "KN95"], ["White", "Large"], "产品名称"],
    ["one of two languages says name", "Description", ["N95", "KN95"], ["White", "Large"], "物料 Material name"],
  ])("keeps the names when %s", (_what, second, names, details = ["White", "Large"], first = "Item") => {
    const list = readRows([
      [first, second, "Qty", "Unit"],
      [names[0], details[0], "5", "box"],
      [names[1], details[1], "8", "pack"],
    ]);

    expect(list.lines.map((entry) => entry.productName)).toEqual(names);
    expect(list.lines.map((entry) => entry.description)).toEqual(details);
  });

  it("reads headings written in two rows", () => {
    const list = readRows([
      ["品名", "数量", "单位"],
      ["Product", "Qty", "Unit"],
      ["Blue gloves", "5", "box"],
    ]);

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
  });

  it("takes a unit stated in the quantity's own heading", () => {
    const list = readRows([["品名", "数量（箱）"], ["蓝色手套", "5"]]);

    expect(list.lines[0]).toMatchObject({ quantity: "5", unit: "箱" });
  });

  it("keeps both of two quantities that disagree, which marks the line", () => {
    const list = readRows([
      ["Product", "Qty", "Order qty", "Unit"],
      ["Blue gloves", "5", "7", "box"],
      ["White masks", "8", "8", "pack"],
    ]);

    expect(list.lines.map((entry) => entry.quantity)).toEqual(["5 / 7", "8"]);
    expect(checkLines(list.lines)).toEqual([["unreadable_quantity"], []]);
  });

  it("leaves out blank rows, totals and headings printed again on the next page", () => {
    const list = readRows([
      ["Product", "Qty", "Unit"],
      ["Blue gloves", "5", "box"],
      ["", "", ""],
      ["Product", "Qty", "Unit"],
      ["White masks", "8", "pack"],
      ["Total", "13", ""],
    ]);

    expect(list.lines.map((entry) => entry.productName)).toEqual(["Blue gloves", "White masks"]);
    expect(list.leftOut).toBe(2);
  });

  it.each([
    ["合计", 1], ["总计：", 1], ["小计", 1], ["รวม", 1], ["Grand total", 1], ["Total protection visor", 2],
  ])("knows whether %s is a total", (word, kept) => {
    const list = readRows([["Product", "Qty", "Unit"], ["Caps", "5", "box"], [word, "5", ""]]);

    expect(list.lines).toHaveLength(kept);
  });

  it("counts a note under the table rather than making an Item of it", () => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
      ["Deliver to the back door"],
    ]);

    expect(list.lines).toHaveLength(1);
    expect(list.leftOut).toBe(1);
  });

  it("does not put a spreadsheet's error into a name", () => {
    const list = readRows([["Product", "Qty", "Unit"], ["#N/A", "#REF!", "box"]]);

    expect(checkLines(list.lines)).toEqual([["no_name", "unreadable_quantity"]]);
  });
});

describe("a quantity and a unit in one cell", () => {
  it("are taken apart", () => {
    const list = readRows([["Product", "Qty"], ["Blue gloves", "50 boxes"], ["手套", "５０盒"]]);

    expect(list.lines).toMatchObject([
      { quantity: "50", unit: "boxes" },
      { quantity: "50", unit: "盒" },
    ]);
  });

  it.each([
    ["the unit of the column that was filled in", ["", "500", ""], { quantity: "500", unit: "pcs" }, []],
    ["one unit written two ways", ["5", "", "box"], { quantity: "5", unit: "boxes" }, []],
    ["both of two amounts", ["5", "500", ""], { quantity: "5 boxes / 500 pcs" }, ["unreadable_quantity", "no_unit"]],
    ["two units of one figure", ["5", "5", ""], { quantity: "5 boxes / 5 pcs" }, ["unreadable_quantity", "no_unit"]],
    ["a unit column that disagrees", ["", "500", "box"], { quantity: "500 (pcs / box)", unit: "box" }, ["unreadable_quantity"]],
    ["a cell that disagrees", ["50 packs", "", ""], { quantity: "50 (packs / boxes)" }, ["unreadable_quantity", "no_unit"]],
  ])("keep %s", (_what, cells, kept, problems) => {
    const list = readRows([["Name", "Qty (boxes)", "Qty (pcs)", "Unit"], ["Gloves", ...cells]]);

    expect(list.lines).toMatchObject([kept]);
    expect(checkLines(list.lines)).toEqual([problems]);
  });

  it.each(["50 or so", "50 pcs/box", "50 双/盒"])("stay together, and marked, in %s", (cell) => {
    const list = readRows([["Product", "Qty"], ["Blue gloves", cell]]);

    expect(checkLines(list.lines)[0]).toContain("unreadable_quantity");
  });
});

describe("rows with no headings", () => {
  it("are placed by what is in them", () => {
    const list = readRows([
      ["1", "ZX-01", "Blue gloves", "50", "box"],
      ["2", "ZX-02", "White masks", "1,200", "pack"],
    ]);

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Blue gloves", description: "ZX-01", quantity: "50", unit: "box" }),
      line({ productName: "White masks", description: "ZX-02", quantity: "1,200", unit: "pack" }),
    ]);
  });

  it("take neither of two columns of numbers for the quantity, and show both", () => {
    const list = readRows([
      ["Blue gloves", "50", "17", "box"],
      ["White masks", "80", "9", "pack"],
    ]);

    expect(checkLines(list.lines)).toEqual([["no_quantity"], ["no_quantity"]]);
    expect(list.lines[0].description).toBe("50 / 17");
  });

  it.each([
    ["1, 2 beside a price", [["Gloves", "1", "box", "100"], ["Masks", "2", "pack", "200"]], "1 / 100"],
    ["1, 2 ahead of their unit", [["1", "box", "Gloves", "100"], ["2", "pack", "Masks", "200"]], "1 / 100"],
    ["1, 2 and nothing else", [["1", "Gloves", "box"], ["2", "Masks", "pack"]], "1"],
  ])("leave %s to somebody who knows, with every figure in view", (_what, rows, shown) => {
    const list = readRows(rows);

    expect(checkLines(list.lines)).toEqual([["no_quantity"], ["no_quantity"]]);
    expect(list.lines[0]).toMatchObject({ productName: "Gloves", description: shown });
  });

  // In every row, because one plain number in the column is enough to give it away.
  it.each([
    "10 to 20", "10至20", "10 ถึง 20", "10 or 20", "10-20 boxes", "10 to 20 bunches", "10盒至20盒",
    "10 boxes to 20 boxes", "between 10 and 20", "at least 20", "不少于20盒", "20 or more", "20以上",
    "ten", "ten to twenty boxes", "十盒", "สิบถึงยี่สิบ", "TBC", "?", "−5", "10-20", "10…20", "10→20", "10; 20",
    "10 (or 20)", "10 till 20", "10 to twenty", "10 or more boxes", "qty 10 to 20", "数量10至20", "5万", "10k",
    "10 per month", "2 x 10 boxes",
  ])("do not take the price for the quantity when that is written %s", (amount) => {
    for (const row of [["Gloves", amount, "box", "100"], [amount, "box", "Gloves", "100"]]) {
      const list = readRows([row, row]);

      expect(checkLines(list.lines)).toEqual([["no_quantity"], ["no_quantity"]]);
      expect(list.lines[0]).toMatchObject({ productName: "Gloves", description: `${amount} / 100` });
    }
  });

  it.each(["Size 8", "10x10 cm", "10 x 10 x 5 cm", "2XL", "4512A", "00127", "REQ-1", "一次性", "No. 5", "Tenby blue"])(
    "still read the quantity beside a specification such as %s",
    (specification) => {
      const row = ["Gloves", specification, "box", "100"];

      expect(checkLines(readRows([row, row]).lines)).toEqual([[], []]);
    },
  );

  it("take a column of M and L for sizes, and not for metres and litres", () => {
    const sizes = readRows([["Blue gloves", "M", "50"], ["Blue gloves", "L", "20"]]);
    const both = readRows([["Blue gloves", "M", "50", "box"], ["Blue gloves", "L", "20", "box"]]);
    const measures = readRows([["Tubing", "5", "m"], ["Plaster", "20", "kg"]]);

    expect(fieldsOf(sizes)[0]).toEqual(
      line({ productName: "Blue gloves", description: "M", quantity: "50" }),
    );
    expect(checkLines(sizes.lines)).toEqual([["no_unit"], ["no_unit"]]);
    expect(both.lines[1]).toMatchObject({ description: "L", quantity: "20", unit: "box" });
    expect(measures.lines.map((entry) => entry.unit)).toEqual(["m", "kg"]);
  });

  it.each(["g", "G", "m", "l", "M", "L"])("take a whole column of %s for the unit it is", (unit) => {
    const list = readRows([["Salt", "50", unit], ["Sugar", "20", unit]]);

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Salt", quantity: "50", unit }),
      line({ productName: "Sugar", quantity: "20", unit }),
    ]);
    expect(checkLines(list.lines)).toEqual([[], []]);
  });

  it.each([["m", "l"], ["m", "L"]])("take %s and %s after a figure for metres and litres", (first, second) => {
    const list = readRows([["Tubing", "5", first], ["Water", "2", second]]);

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Tubing", quantity: "5", unit: first }),
      line({ productName: "Water", quantity: "2", unit: second }),
    ]);
  });

  it.each([["M", "L"], ["L", "L"], ["m", "m"]])(
    "number their rows beside the sizes %s and %s, and keep the quantity",
    (first, second) => {
      const list = readRows([
        ["1", first, "Blue gloves", "50", "box"],
        ["2", second, "Green gloves", "20", "box"],
      ]);

      expect(fieldsOf(list)).toEqual([
        line({ productName: "Blue gloves", description: first, quantity: "50", unit: "box" }),
        line({ productName: "Green gloves", description: second, quantity: "20", unit: "box" }),
      ]);
    },
  );

  it("take L alone for a size when it does not follow a figure", () => {
    const list = readRows([["Blue gloves", "L", "50"], ["Green gloves", "L", "20"]]);

    expect(list.lines[0]).toMatchObject({ description: "L", quantity: "50", unit: "" });
  });

  it.each([["L", "L"], ["M", "L"]])("do not take a price for the quantity after 1 %s and 2 %s", (first, second) => {
    const list = readRows([["1", first, "Hose", "100"], ["2", second, "Alcohol", "200"]]);

    expect(list.lines.map((entry) => entry.quantity)).toEqual(["", ""]);
    expect(list.lines[0].description).toContain("1 / ");
    expect(list.lines[0].description).toContain("100");
  });

  it("still find a name that starts with a number", () => {
    for (const rows of [
      [["3 ply masks", "50", "box"], ["75% alcohol", "20", "bottle"]],
      [["3M tape", "Blue", "50", "box"], ["Caps", "3 ply", "20", "pack"], ["Gowns", "Green", "8", "pack"]],
    ]) {
      const list = readRows(rows);

      expect(list.lines.map((entry) => entry.productName)).toEqual(rows.map(([name]) => name));
      expect(checkLines(list.lines).flat()).toEqual([]);
    }
  });

  it("do not order ten million of a code", () => {
    const list = readRows([["Blue gloves", "10002345"], ["White masks", "10002346"]]);

    expect(checkLines(list.lines)[0]).toContain("no_quantity");
  });

  it("keep a quoted cell with a line break, a tab and a quote mark in one piece", () => {
    const list = read('"Tape 2"" wide\nwhite\tmatt"\t5\troll\nCaps\t8\tpack');

    expect(list.lines).toMatchObject([
      { productName: 'Tape 2" wide white matt', quantity: "5", unit: "roll" },
      { productName: "Caps", quantity: "8", unit: "pack" },
    ]);
  });
});

describe("plain lines", () => {
  it.each([
    ["Nitrile gloves M, 50 boxes", "Nitrile gloves M", "50", "boxes"],
    ["Nitrile gloves M 50 boxes", "Nitrile gloves M", "50", "boxes"],
    ["Nitrile gloves, blue, 1,200 pcs", "Nitrile gloves, blue", "1,200", "pcs"],
    ["2. Gauze 10x10 cm - 30 packs", "Gauze 10x10 cm", "30", "packs"],
    ["• Mask N95 - 40 pcs.", "Mask N95", "40", "pcs."],
    ["Syringe 5 ml x 200 pcs", "Syringe 5 ml", "200", "pcs"],
    ["Syringe 5ml x200 pcs", "Syringe 5ml", "200", "pcs"],
    ["Latex 50 boxes", "Latex", "50", "boxes"],
    ["Gauze 10 pcs/pack, 30 packs", "Gauze 10 pcs/pack", "30", "packs"],
    ["- 5 boxes of gloves", "gloves", "5", "boxes"],
    ["Gloves size 8, 50 boxes", "Gloves size 8", "50", "boxes"],
    ["Gloves, 2 boxes of 50", "Gloves", "2", "boxes of 50"],
    ["Gloves, 2 boxes (50 pcs/box)", "Gloves", "2", "boxes (50 pcs/box)"],
    ["手套 50 双/盒，30盒", "手套 50 双/盒", "30", "盒"],
    ["0.5 ml syringe, 20 pcs", "0.5 ml syringe", "20", "pcs"],
    ["50 boxes of nitrile gloves", "nitrile gloves", "50", "boxes"],
    ["1、丁腈手套 M码，50盒", "丁腈手套 M码", "50", "盒"],
    ["丁腈手套５０盒", "丁腈手套", "50", "盒"],
    ["N95口罩 200个", "N95口罩", "200", "个"],
    ["50盒 丁腈手套", "丁腈手套", "50", "盒"],
    ["ถุงมือไนไตร ๕๐ กล่อง", "ถุงมือไนไตร", "50", "กล่อง"],
  ])("reads %s", (written, productName, quantity, unit) => {
    const list = read(written);

    expect(fieldsOf(list)).toEqual([line({ productName, quantity, unit })]);
    expect(checkLines(list.lines)).toEqual([[]]);
  });

  it.each([
    ["a size", "Syringe, 5 ml"],
    ["a weight", "Plaster, 25 kg"],
    ["a gauge", "Catheter, 14 Fr"],
    ["a size with no unit", "Gloves size 8"],
    ["a model number", "Pump A-10"],
    ["a pack size", "Gloves box of 50 pcs"],
    ["a rate", "Gloves, 50 pcs per box"],
    ["a pack size with a stroke", "Gloves 50 pcs/box"],
    ["a pack size with a spaced stroke", "Gloves 50 pcs / box"],
    ["a pack size in Chinese", "手套 50 双/盒"],
    ["a pack size that comes first", "50 pcs / box of gloves"],
    ["a range", "Gloves, 10-20 boxes"],
    ["a guess", "Gloves, about 50 boxes"],
    ["a guess in Chinese", "手套，约50盒"],
    ["a dimension", "Drape 10 x 50 pcs"],
    ["the end of a number", "Gloves, 1 200 boxes"],
    ["the end of a longer one", "Gloves 1 200 000 boxes"],
    ["one of two", "Gloves, 10 or 20 boxes"],
    ["one of two in Chinese", "手套，10或20盒"],
    ["one of two in Thai", "ถุงมือ 10 หรือ 20 กล่อง"],
    ["the last of a few", "Gloves, 10, 20 boxes"],
    ["the last with no unit", "Gloves, 10, 20"],
    ["one of two counts", "Gloves, 10 boxes or 20 boxes"],
    ["the second count", "Gloves, 10 boxes, 20 packs"],
    ["the first count", "10 boxes of gloves, 20 packs"],
    ["a least", "Gloves, at least 20 boxes"],
    ["one of two, in brackets", "Gloves, 20 boxes (or 30)"],
    ["a point that may be a comma", "Gloves, 1.200 boxes"],
    ["a minus for a bullet", "-5 boxes of gloves"],
    ["a minus for a dash", "Gloves, −5 boxes"],
    ["a minus and a space", "Gloves, - 5 boxes"],
    ["a full-width minus", "－５ boxes of gloves"],
    ["a minus in words", "手套，负5盒"],
    ["part of a sum", "Gloves, 10 plus 20 boxes"],
    ["a greeting", "Hello, please quote these"],
  ])("never takes %s for how many", (_what, written) => {
    const list = read(written);

    expect(list.lines).toHaveLength(1);
    // Kept whole, so nothing that was typed is missing from the screen.
    expect(list.lines[0].productName).toBe(written);
    expect(checkLines(list.lines)[0]).toContain("no_quantity");
  });

  it.each([
    ["a figure it cannot read", "Gloves; 1,5 boxes", "1,5", "boxes", "unreadable_quantity"],
    ["a count with no unit", "Gloves, 50", "50", "", "no_unit"],
  ])("keeps %s, and marks it", (_what, written, quantity, unit, problem) => {
    const list = read(written);

    expect(fieldsOf(list)).toEqual([line({ productName: "Gloves", quantity, unit })]);
    expect(checkLines(list.lines)).toEqual([[problem]]);
  });

  it("reads one copied column, without its heading", () => {
    const grid = { rows: ["Product", "Gloves, 5 boxes", "Caps, 8 packs"].map((cell) => ({ cells: [cell] })) };
    const result = readGrid(grid);

    expect(result.ok && result.lines.map((entry) => entry.productName)).toEqual(["Gloves", "Caps"]);
  });
});

describe("merged cells and hidden rows", () => {
  const heading: GridRow = { cells: ["申请单号", "品名", "数量", "单位"] };

  it("carries a request number down, and never a quantity", () => {
    const result = readGrid({
      rows: [
        heading,
        { cells: ["REQ-7", "Gloves", "5", "box"] },
        {
          cells: ["REQ-7", "Caps", "5", "box"],
          merged: new Map([[0, "down"], [2, "down"]]),
        },
      ],
    });

    expect(result.ok && result.lines[1]).toMatchObject({
      clientRequestNumber: "REQ-7",
      productName: "Caps",
      quantity: "",
    });
  });

  it("says how many rows the file hides", () => {
    const result = readGrid({
      rows: [heading, { cells: ["REQ-7", "Gloves", "5", "box"] }],
      hiddenRows: 3,
    });

    expect(result.ok && result.leftOut).toBe(3);
  });
});

describe("what is not a list", () => {
  it.each(["", "  \n \t \n"])("finds nothing in %j", (text) => {
    expect(readText(text)).toEqual({ ok: false, problem: "nothing_found" });
  });

  it("finds nothing under headings alone", () => {
    expect(readText("Product\tQty\tUnit")).toEqual({ ok: false, problem: "nothing_found" });
  });

  it("takes a hand-typed quote mark for what it is", () => {
    expect(read('"M" gloves\t5\tbox').lines).toMatchObject([{ productName: '"M" gloves' }]);
  });

  it("takes 500 lines and not 501, and never a part of them", () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_unused, index) => `Cap ${"a".repeat((index % 5) + 1)}, 5 boxes`).join("\n");

    expect(read(lines(listLimits.lines)).lines).toHaveLength(500);
    expect(readText(lines(listLimits.lines + 1))).toEqual({ ok: false, problem: "too_many_lines" });
  });

  it("refuses a list too long to post in one go", () => {
    const text = Array.from({ length: 150 }, () => `${"长".repeat(1400)}, 5盒`).join("\n");

    expect(readText(text)).toEqual({ ok: false, problem: "list_too_long" });
  });
});
