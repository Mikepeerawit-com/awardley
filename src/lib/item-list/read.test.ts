import { describe, expect, it } from "vitest";

import { checkLines, listLimits, type LineFields } from "./lines";
import { readGrid, readText, type GridRow, type ReadList } from "./read";

/** Lists clients really send, with invented goods: a line comes back right, or marked. */

function read(text: string): ReadList {
  const result = readText(text);

  if (!result.ok) throw new Error(`not read: ${result.problem}`);

  return result;
}

function table(rows: string[][]): string {
  return rows.map((row) => row.join("\t")).join("\n");
}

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
    const list = read(
      table([headings, ["Blue gloves", "Size M", "1,200", "box", "ZX-01", "REQ-7"]]),
    );

    expect(fieldsOf(list)).toEqual([gloves]);
  });

  it("reads the columns in any order", () => {
    const list = read(
      table([
        ["申请单号", "Unit", "จำนวน", "物料编码", "规格", "Product"],
        ["REQ-7", "box", "1,200", "ZX-01", "Size M", "Blue gloves"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([gloves]);
  });

  it("finds them under a letterhead and a title", () => {
    const list = read(
      table([
        ["Example Clinic Supplies"],
        [""],
        ["Request for the spring quarter", "", "Date: 2 March"],
        ["No.", "Item", "Qty", "Unit"],
        ["1", "Blue gloves", "5", "box"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
  });

  it("does not take a price for a quantity, or a unit price for a unit", () => {
    const list = read(
      table([
        ["Item", "Unit price", "Amount", "Qty", "Unit", "Remarks"],
        ["Blue gloves", "17", "85", "5", "box", "urgent"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
    // Said rather than dropped in silence.
    expect(list.unusedColumns).toEqual(["Unit price", "Amount", "Remarks"]);
  });

  it("tells a material's code from its name", () => {
    const list = read(
      table([
        ["物料编码", "物料", "数量", "单位"],
        ["ZX-01", "蓝色手套", "5", "盒"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([
      line({ materialCode: "ZX-01", productName: "蓝色手套", quantity: "5", unit: "盒" }),
    ]);
  });

  it("takes the description as the name when that is all there is", () => {
    const list = read(
      table([
        ["Item", "Description", "Qty", "Unit"],
        ["1", "Blue gloves", "5", "box"],
        ["2", "White masks", "8", "pack"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Blue gloves", quantity: "5", unit: "box" }),
      line({ productName: "White masks", quantity: "8", unit: "pack" }),
    ]);
    expect(list.unusedColumns).toEqual([]);
  });

  it("does not take a running number for a material code", () => {
    const list = read(
      table([
        ["Item no.", "Product", "Qty", "Unit"],
        ["1", "Blue gloves", "5", "box"],
        ["2", "White masks", "8", "pack"],
      ]),
    );

    expect(list.lines.map((entry) => entry.materialCode)).toEqual(["", ""]);
  });

  it("keeps codes that count up when the heading says they are codes", () => {
    const list = read(
      table([
        ["Material code", "Product", "Qty", "Unit"],
        ["1", "Blue gloves", "5", "box"],
        ["2", "White masks", "8", "pack"],
      ]),
    );

    expect(list.lines.map((entry) => entry.materialCode)).toEqual(["1", "2"]);
    expect(checkLines(list.lines, ["1"])).toEqual([["code_on_tender"], []]);
  });

  it("reads headings written in two rows", () => {
    const list = read(
      table([
        ["品名", "数量", "单位"],
        ["Product", "Qty", "Unit"],
        ["Blue gloves", "5", "box"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([fiveBoxes]);
  });

  it("takes a unit stated in the quantity's own heading", () => {
    const list = read(table([["品名", "数量（箱）"], ["蓝色手套", "5"]]));

    expect(list.lines[0]).toMatchObject({ quantity: "5", unit: "箱" });
  });

  it("keeps both of two quantities that disagree, which marks the line", () => {
    const list = read(
      table([
        ["Product", "Qty", "Order qty", "Unit"],
        ["Blue gloves", "5", "7", "box"],
        ["White masks", "8", "8", "pack"],
      ]),
    );

    expect(list.lines.map((entry) => entry.quantity)).toEqual(["5 / 7", "8"]);
    expect(checkLines(list.lines)).toEqual([["unreadable_quantity"], []]);
  });

  it("leaves out blank rows, totals and headings printed again on the next page", () => {
    const list = read(
      table([
        ["Product", "Qty", "Unit"],
        ["Blue gloves", "5", "box"],
        ["", "", ""],
        ["Product", "Qty", "Unit"],
        ["White masks", "8", "pack"],
        ["Total", "13", ""],
      ]),
    );

    expect(list.lines.map((entry) => entry.productName)).toEqual(["Blue gloves", "White masks"]);
    expect(list.leftOut).toBe(2);
  });

  it.each(["合计", "总计：", "小计", "รวม", "Grand total"])("knows %s for a total", (word) => {
    const list = read(table([["Product", "Qty", "Unit"], ["Caps", "5", "box"], [word, "5", ""]]));

    expect(list.lines).toHaveLength(1);
  });

  it("does not take a product whose name starts with the word for a total", () => {
    const list = read(
      table([["Product", "Qty", "Unit"], ["Total protection visor", "5", "piece"]]),
    );

    expect(list.lines).toHaveLength(1);
  });

  it("counts a note under the table rather than making an Item of it", () => {
    const list = read(
      table([
        ["No.", "Product", "Qty", "Unit"],
        ["1", "Blue gloves", "5", "box"],
        ["Deliver to the back door"],
      ]),
    );

    expect(list.lines).toHaveLength(1);
    expect(list.leftOut).toBe(1);
  });

  it("does not put a spreadsheet's error into a name", () => {
    const list = read(table([["Product", "Qty", "Unit"], ["#N/A", "#REF!", "box"]]));

    expect(checkLines(list.lines)).toEqual([["no_name", "unreadable_quantity"]]);
  });
});

describe("a quantity and a unit in one cell", () => {
  it("are taken apart", () => {
    const list = read(table([["Product", "Qty"], ["Blue gloves", "50 boxes"], ["手套", "５０盒"]]));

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
    const list = read(table([["Name", "Qty (boxes)", "Qty (pcs)", "Unit"], ["Gloves", ...cells]]));

    expect(list.lines).toMatchObject([kept]);
    expect(checkLines(list.lines)).toEqual([problems]);
  });

  it("stay together, and marked, when the word is not one for a unit", () => {
    const list = read(table([["Product", "Qty"], ["Blue gloves", "50 or so"]]));

    expect(checkLines(list.lines)[0]).toContain("unreadable_quantity");
  });
});

describe("rows with no headings", () => {
  it("are placed by what is in them", () => {
    const list = read(
      table([
        ["1", "ZX-01", "Blue gloves", "50", "box"],
        ["2", "ZX-02", "White masks", "1,200", "pack"],
      ]),
    );

    expect(fieldsOf(list)).toEqual([
      line({ productName: "Blue gloves", description: "ZX-01", quantity: "50", unit: "box" }),
      line({ productName: "White masks", description: "ZX-02", quantity: "1,200", unit: "pack" }),
    ]);
  });

  it("take neither of two columns of numbers for the quantity, and show both", () => {
    const list = read(
      table([
        ["Blue gloves", "50", "17", "box"],
        ["White masks", "80", "9", "pack"],
      ]),
    );

    expect(checkLines(list.lines)).toEqual([["no_quantity"], ["no_quantity"]]);
    expect(list.lines[0].description).toBe("50 / 17");
  });

  it.each([
    ["1, 2 beside a price", [["Gloves", "1", "box", "100"], ["Masks", "2", "pack", "200"]], "1 / 100"],
    ["1, 2 ahead of their unit", [["1", "box", "Gloves", "100"], ["2", "pack", "Masks", "200"]], "1 / 100"],
    ["1, 2 and nothing else", [["1", "Gloves", "box"], ["2", "Masks", "pack"]], "1"],
    ["a minus beside a price", [["Gloves", "−5", "box", "100"], ["Masks", "5", "pack", "200"]], "−5 / 100"],
    ["a range beside a price", [["Gloves", "10-20", "box", "100"], ["Masks", "5", "pack", "200"]], "10-20 / 100"],
  ])("leave %s to somebody who knows, with every figure in view", (_what, rows, shown) => {
    const list = read(table(rows));

    expect(checkLines(list.lines)).toEqual([["no_quantity"], ["no_quantity"]]);
    expect(list.lines[0]).toMatchObject({ productName: "Gloves", description: shown });
  });

  it("do not order ten million of a code", () => {
    const list = read(table([["Blue gloves", "10002345"], ["White masks", "10002346"]]));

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

  it("keeps a figure it cannot read, and marks it", () => {
    const list = read("Gloves; 1,5 boxes");

    expect(list.lines[0]).toMatchObject({ productName: "Gloves", quantity: "1,5", unit: "boxes" });
    expect(checkLines(list.lines)).toEqual([["unreadable_quantity"]]);
  });

  it("asks for the unit when a count has none", () => {
    const list = read("Gloves, 50");

    expect(list.lines[0]).toMatchObject({ productName: "Gloves", quantity: "50", unit: "" });
    expect(checkLines(list.lines)).toEqual([["no_unit"]]);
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
          merged: new Map([
            [0, "down"],
            [2, "down"],
          ]),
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
