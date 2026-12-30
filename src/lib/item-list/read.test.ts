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

  it("shows goods that stand right above the headings", () => {
    const list = readRows([
      ["Material handling gloves", "Size M"],
      ["Product", "Description", "Qty"],
      ["Caps", "Blue", "5"],
    ]);

    expect(list.unreadRows).toEqual(["Material handling gloves · Size M"]);
  });

  it.each([
    ["beside the headings", ["Product", "Qty", "Unit", "Also add 8 masks"], "Also add 8 masks"],
    ["with a heading's word in it", ["Product", "Qty", "Unit", "Also add 8 units of gauze"], "Also add 8 units of gauze"],
    ["in a heading that is used", ["Product", "Qty", "Unit (also add 8 masks)"], "Unit (also add 8 masks)"],
  ])("shows a request written %s", (_where, headings, words) => {
    const list = readRows([headings, ["Caps", "5", "box"]]);

    expect(list.lines).toHaveLength(1);
    expect(list).toMatchObject({ leftOut: 0, unreadRows: [words], unusedColumns: [] });
  });

  it("names a column it does not know once, as a column not used", () => {
    const list = readRows([["Product", "Qty", "Unit", "Shelf"], ["Caps", "5", "box", "North"]]);

    expect(list).toMatchObject({ unreadRows: [], unusedColumns: ["Shelf"] });
  });

  it("shows a request written in the brackets of a heading", () => {
    const list = readRows([
      ["Name", "Size (box of 50 and 8 masks)"],
      ["Product", "Description", "Qty (pcs/box)"],
      ["Caps", "Blue", "5"],
    ]);

    expect(list.unreadRows).toEqual(["Size (box of 50 and 8 masks)"]);
  });

  it("reads a second row of headings in another language, with its unit", () => {
    const list = readRows([
      ["品名", "数量"],
      ["Product name", "Requested Qty (pcs)"],
      ["Gloves", "10"],
    ]);

    expect(fieldsOf(list)).toEqual([line({ productName: "Gloves", quantity: "10", unit: "pcs" })]);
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

  it("keeps the words of a note under the table rather than making an Item of it", () => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
      ["Deliver to the back door"],
    ]);

    expect(list.lines).toHaveLength(1);
    expect(list).toMatchObject({ leftOut: 0, unreadRows: ["Deliver to the back door"] });
  });

  it("keeps the words of an Item written in the row numbers, or beside a total", () => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit", "Remark"],
      ["1", "Blue gloves", "5", "box"],
      ["Also 20 boxes of alcohol wipes"],
      ["3", "", "", "", "White masks, 8 packs"],
      ["Total", "", "5", "box"],
      ["Total", "", "5", "", "and 4 caps"],
    ]);

    expect(list.lines).toHaveLength(1);
    expect(list.leftOut).toBe(1);
    expect(list.unreadRows).toEqual([
      "Also 20 boxes of alcohol wipes",
      "3 · White masks, 8 packs",
      "Total · 5 · and 4 caps",
    ]);
  });

  it.each([
    ["a quantity in the remark", ["Total", "", "5", "box", "", "4 syringes"], "Total · 5 · box · 4 syringes"],
    ["a unit in the remark", ["Total", "", "5", "", "", "syringes"], "Total · 5 · syringes"],
    ["a request after the unit", ["Total", "", "5", "box (also add 8 masks)", "", ""], "Total · 5 · box (also add 8 masks)"],
    ["a request after the quantity", ["Total", "", "5 boxes (also add 8 masks)", "", "", ""], "Total · 5 boxes (also add 8 masks)"],
    ["a request after a pack size", ["Total", "", "5", "box of 50 and 8 masks", "", ""], "Total · 5 · box of 50 and 8 masks"],
    ["a code beside a total", ["Total", "", "5", "", "4512", ""], "Total · 5 · 4512"],
    ["a barcode in the remark", ["Total", "", "5", "", "", "4006381333931"], "Total · 5 · 4006381333931"],
    ["a figure alone in the remark", ["", "", "", "", "", "20"], "20"],
  ])("keeps %s", (_what, cells, words) => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit", "Material code", "Remark"],
      ["1", "Blue gloves", "5", "box", "ZX-01", ""],
      cells,
    ]);

    expect(list.lines).toHaveLength(1);
    expect(list).toMatchObject({ leftOut: 0, unreadRows: [words] });
  });

  it("only counts a total with its figures in their own columns", () => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit", "Amount"],
      ["1", "Blue gloves", "5", "box", "1,300"],
      ["Total", "", "5 boxes", "box", "1,300"],
    ]);

    expect(list).toMatchObject({ leftOut: 1, unreadRows: [] });
  });

  it("keeps a figure standing alone when its column does not number the rows", () => {
    const list = readRows([
      ["Lot", "Product", "Qty"],
      ["101", "", ""],
      ["", "Gloves", "5"],
      ["102", "", ""],
      ["", "Caps", "8"],
    ]);

    expect(list.lines).toHaveLength(2);
    expect(list.unreadRows).toEqual(["101", "102"]);
  });

  it.each(["序号 No.", "S/N", "ลำดับที่", ""])("says nothing of row numbers alone under %j", (label) => {
    const list = readRows([[label, "Product", "Qty"], ["1", "Gloves", "5"], ["2", "", ""], ["3", "", ""]]);

    expect(list).toMatchObject({ leftOut: 0, unreadRows: [] });
  });

  it.each([
    // Every row's figure is its place in the column: the client's count of the rows.
    ["counts the rows", (row: number) => String(row), []],
    // One figure out of place, at the end, and none of them is a count.
    ["stops counting", (row: number) => (row === 6 ? "9" : String(row)), ["2", "3", "5", "9"]],
    ["never counts", () => "7", ["7", "7", "7", "7"]],
    ["counts from 2", (row: number) => String(row + 1), ["3", "4", "6", "7"]],
  ])("reads a first column with no heading that %s", (_what, figure, unreadRows) => {
    const list = readRows([
      ["", "Product", "Qty"],
      ...Array.from({ length: 6 }, (_unused, index) =>
        index % 3 === 0 ? [figure(index + 1), "Gloves", "5"] : [figure(index + 1), "", ""],
      ),
    ]);

    expect(list.lines).toHaveLength(2);
    expect(list).toMatchObject({ leftOut: 0, unreadRows, unusedColumns: [] });
  });

  it.each([
    ["the same figure", () => "7"],
    ["a count", (row: number) => String(row)],
  ])("looks through a first column with no heading once, not once a row: %s", (_what, figure) => {
    const cellsVisited = (length: number) => {
      const rows = Array.from({ length }, (_unused, index) => ({
        cells: index === 0 ? ["1", "Gloves", "5"] : [figure(index + 1), "", ""],
      }));
      const { map, filter } = Array.prototype;
      let visited = 0;

      // Every pass over the rows or a column goes through one of these two.
      const counted = (real: typeof map | typeof filter) =>
        function (this: unknown[], ...args: unknown[]) {
          visited += this.length;

          return Reflect.apply(real, this, args);
        };

      Array.prototype.map = counted(map) as typeof map;
      Array.prototype.filter = counted(filter) as typeof filter;

      try {
        readGrid({ rows: [{ cells: ["", "Product", "Qty"] }, ...rows] });
      } finally {
        Array.prototype.map = map;
        Array.prototype.filter = filter;
      }

      return visited;
    };

    // Twice the rows is twice the work. Once a row, it would be four times.
    expect(cellsVisited(100)).toBeGreaterThan(100);
    expect(cellsVisited(800) / cellsVisited(400)).toBeLessThan(2.2);
  });

  it("says nothing of rows that are empty but for their number", () => {
    const list = readRows([
      ["No.", "Product", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
      ["2", "", "", ""],
      ["3", "", "", ""],
    ]);

    expect(list.lines).toHaveLength(1);
    expect(list).toMatchObject({ leftOut: 0, unreadRows: [] });
  });

  it("keeps goods that share their words with the headings", () => {
    const list = readRows([
      ["Product (gloves)", "Qty", "Unit (box)"],
      ["Caps", "5", "box"],
      ["gloves", "", "box"],
    ]);

    expect(list.unreadRows).toEqual(["gloves · box", "Product (gloves)"]);
  });

  it("keeps what stands above the headings, after what stands under them", () => {
    const list = readRows([
      ["Example Clinic"],
      ["Also 20 boxes of alcohol wipes"],
      ["No.", "Product", "Qty", "Unit"],
      ["1", "Blue gloves", "5", "box"],
      ["Deliver to the back door"],
    ]);

    expect(list.unreadRows).toEqual([
      "Deliver to the back door",
      "Example Clinic",
      "Also 20 boxes of alcohol wipes",
    ]);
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

  it.each(["boxes of 50", "boxes of 50 pcs", "盒（每盒50个）", "กล่อง (50 ชิ้น)"])(
    "are taken apart with a pack size, %s",
    (unit) => {
      const list = readRows([["Product", "Qty"], ["Gloves", `10 ${unit}`]]);

      expect(list.lines).toMatchObject([{ quantity: "10", unit }]);
      expect(checkLines(list.lines)).toEqual([[]]);
    },
  );

  it.each([
    "10 boxes of 50 or 20 boxes", "10 boxes of 50 pcs and 5 packs", "10 boxes (50 pcs or 20 packs)",
    "10盒（50个或20盒）", "10 กล่อง (50 ชิ้น หรือ 20 กล่อง)",
  ])("stay together, and marked, when there is a second amount: %s", (cell) => {
    const headed = readRows([["Product", "Qty", "Unit"], ["Gloves", cell, "box"], ["Caps", "5 boxes", "box"]]);
    const bare = readRows([["Gloves", cell], ["Caps", "5 boxes"]]);

    // Only its own line, headings or none: the column is still the one that says how many.
    for (const list of [headed, bare]) {
      expect(list.lines.map((entry) => entry.quantity)).toEqual([cell, "5"]);
      expect(checkLines(list.lines)[0]).toContain("unreadable_quantity");
      expect(checkLines(list.lines)[1]).toEqual([]);
    }
  });

  it("stay together, and marked, when the word is not one for a unit", () => {
    const list = readRows([["Product", "Qty"], ["Blue gloves", "50 or so"]]);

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
    ["Gloves, 2 boxes of 50 pcs", "Gloves", "2", "boxes of 50 pcs"],
    ["Gloves, 2 cartons of 1 000 pcs", "Gloves", "2", "cartons of 1 000 pcs"],
    ["Gloves, 2 cartons of 10 boxes of 50 pcs", "Gloves", "2", "cartons of 10 boxes of 50 pcs"],
    ["Gloves, 2 cartons of 10 x 50 pcs", "Gloves", "2", "cartons of 10 x 50 pcs"],
    ["Gloves, 2 boxes (blue or white, 50 pcs)", "Gloves", "2", "boxes (blue or white, 50 pcs)"],
    ["Dressing, 10 sets (1 gown + 2 towels)", "Dressing", "10", "sets (1 gown + 2 towels)"],
    ["手套，10盒（每盒50个，共500个）", "手套", "10", "盒（每盒50个，共500个）"],
    ["ถุงมือ 10 กล่อง (50 ชิ้น)", "ถุงมือ", "10", "กล่อง (50 ชิ้น)"],
    ["1.5 boxes of gloves", "gloves", "1.5", "boxes"],
    ["1,200 boxes of gloves", "gloves", "1,200", "boxes"],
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
    ["the same point with the count first", "1.200 boxes of gloves"],
    ["the same point before a comma", "1.200 boxes, gloves"],
    ["the same point in Chinese", "手套，1.200盒"],
    ["the same point in Chinese, count first", "1.200盒 丁腈手套"],
    ["the same point in full-width figures", "１．２００盒 丁腈手套"],
    ["the same point in Thai", "ถุงมือ 1.200 กล่อง"],
    ["the same point in Thai, count first", "๑.๒๐๐ กล่อง ถุงมือ"],
    ["a count beside another after a pack size", "Gloves, 10 boxes of 50 or 20 boxes"],
    ["a count beside another in words", "Gloves, 10 boxes of 50 gloves or twenty boxes"],
    ["a count with two pack sizes", "Gloves, 10 boxes of 50 or 100"],
    ["a count with two pack sizes, count first", "10 boxes of 50 or 100 gloves"],
    ["a count and more after a pack size", "Gloves, 10 boxes of 50 and 5 packs"],
    ["a count and more after a pack size in pieces", "Gloves, 10 boxes of 50 pcs + 20 boxes"],
    ["a count and other goods after a pack size", "Gloves, 10 boxes of 50 and 8 masks"],
    ["two counts and nothing between", "Gloves, 10 boxes of 50 20 boxes"],
    ["two counts and a stroke between", "Gloves, 10 boxes of 50 / 20 boxes"],
    ["two counts and a dash between", "Gloves, 10 boxes of 50 - 20 boxes"],
    ["a count beside another in brackets", "Gloves, 10 boxes (50 pcs or 20 packs)"],
    ["a count beside another in Chinese", "手套，10盒（50个或20盒）"],
    ["a count beside another in Chinese words", "手套，10盒（50个或二十盒）"],
    ["a count beside another outside Chinese brackets", "手套，10盒（每盒50个）或20盒"],
    ["a count and more in Chinese brackets", "手套，10盒（50个和20包）"],
    ["a count beside another in Thai", "ถุงมือ 10 กล่อง (50 ชิ้น หรือ 20 กล่อง)"],
    ["a count and more in Thai", "ถุงมือ 10 กล่อง (50 ชิ้น และ 20 ห่อ)"],
    ["a count beside another after a mixed pack size", "手套，10 boxes of 50或20盒"],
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

/** One amount to order, or two: what stands behind the first unit, in a line and in a cell. */
describe("what follows the unit of an amount", () => {
  const goods = "Gloves";
  const inLine = (amount: string) => read(`${goods}, ${amount}`);
  const inCell = (amount: string) => readRows([["Product", "Qty"], [goods, amount]]);

  it.each([
    // What is in a pack, or how many go in another one.
    "10 boxes of 50 pcs or equivalent", "10 boxes of 50 or more", "10 boxes of 50-60 pcs",
    "10 boxes of 50 pcs size 7 or 8", "10 boxes of 12 2-0 or 3-0 sutures",
    "10 boxes (50 pcs / 5 packs)", "5 cartons (500 pcs / 10 boxes)", "10 boxes (50 pcs/1 box)",
    "100 boxes (10 boxes/carton)", "100 boxes (1 carton = 10 boxes)", "100 boxes (10 boxes per week)",
    "10盒（每盒50个或同等品）", "10盒（每盒50个，共500个）", "10盒（1盒50个）", "10箱（50个*20盒）",
    "100盒（50个/盒，20盒/箱）", "100盒（20盒一箱）", "100个（包装：50个）",
    "10 กล่อง (50 ชิ้น หรือเทียบเท่า)", "100 กล่อง (ลังละ 20 กล่อง)", "100 กล่อง (1 ลัง 20 กล่อง)",
    // Which one, and not how many.
    "10 boxes (size 7 or 8)", "10 boxes (sizes 7, 8 or 9)", "10 boxes (7.5 or 8)",
    "10 boxes (REF 1204 or 1205)", "10 boxes (14 or 16 Fr)", "10 boxes (5 ml / 100 pcs)",
    "10盒（尺码7或8）", "10盒（7号或8号）", "10 กล่อง (เบอร์ 7 หรือ 8)",
    // What a set holds.
    "10 sets (1 gown + 2 pairs of gloves)", "10 sets (1 syringe + 2 vials)",
    "10 sets of 1 gown + 2 towels", "10套（1支注射器+2瓶）", "10 ชุด (1 ชิ้น + 2 คู่)",
    // The same order over again.
    "100 boxes (M 60 boxes, L 40 boxes)", "10盒（S码3盒、M码4盒、L码3盒）",
    "1000 pcs (20 boxes x 50 pcs)", "100 pcs (60 + 40 pcs)", "10件（50个）",
  ])("is part of the unit when it names no second amount: %s", (amount) => {
    const [, quantity, unit] = /^(\d+)\s*(.+)$/.exec(amount)!;

    for (const list of [inLine(amount), inCell(amount)]) {
      expect(fieldsOf(list)).toEqual([line({ productName: goods, quantity, unit })]);
      expect(checkLines(list.lines)).toEqual([[]]);
    }
  });

  it.each([
    "10 boxes (50 pcs / 20 boxes)", "10 boxes（50 pcs/20 boxes）", "10 boxes (50 pcs / 20 bx)",
    "10 boxes (50 pcs / 20 packs)", "10 boxes (50 pcs, 20 boxes)", "10 boxes (50 pcs x 20 boxes)",
    "10 boxes (50 pcs or 20 small packs)", "10 boxes (50 pcs/box or 20 boxes)", "10 boxes (20 boxes)",
    "10 boxes of 50 gloves and 20 packs", "10 boxes of 50 or 2 cartons", "10 boxes of 50 - 20 boxes",
    "10 sets (1 gown / 20 sets)", "10 bags (25 kg / 20 bags)",
    "10盒（50个/20盒）", "10盒（50个，20盒）", "10盒（50个20盒）", "10盒（每盒50个/20盒）",
    "10盒（50个或者二十盒）", "10盒（50个/20 boxes）",
    "10 กล่อง (50 ชิ้น / 20 กล่อง)", "10 กล่อง (50 ชิ้น และ 20 กล่อง)",
    "10 กล่อง (กล่องละ 50 ชิ้น หรือ 20 กล่อง)", "10 กล่อง (50 ชิ้น หรือ ยี่สิบ กล่อง)",
  ])("marks the line when it names a second amount: %s", (amount) => {
    expect(fieldsOf(inLine(amount))).toEqual([line({ productName: `${goods}, ${amount}` })]);
    expect(fieldsOf(inCell(amount))).toEqual([line({ productName: goods, quantity: amount })]);
    expect(checkLines(inCell(amount).lines)[0]).toContain("unreadable_quantity");
  });

  it.each([
    "Gloves x10 boxes of 50 gloves and 20 packs", "Gloves × 10 boxes of 50 gloves 20 packs",
    "手套 x10盒（50个/20盒）", "ถุงมือ x 10 กล่อง (50 ชิ้น / 20 กล่อง)",
    "10 boxes or 20 of gloves", "10 boxes (or 20) of gloves", "10 boxes or twenty boxes of gloves",
    "10 boxes of 50 gloves and 20 masks",
  ])("never takes the second amount in place of the first: %s", (written) => {
    expect(fieldsOf(read(written))).toEqual([line({ productName: written })]);
  });

  it.each([
    ["10 boxes of gloves (size 7 or 8)", "gloves (size 7 or 8)"],
    ["10 boxes of gloves, blue or white", "gloves, blue or white"],
    ["10 boxes 3 or 4 ply masks", null],
  ])("still reads a count that comes first: %s", (written, productName) => {
    expect(fieldsOf(read(written))).toEqual([
      productName === null
        ? line({ productName: written })
        : line({ productName, quantity: "10", unit: "boxes" }),
    ]);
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

  it.each([
    ["a remark", [["Product", "Qty", "Remark"], ["", "", "Also 8 masks"]], "Also 8 masks"],
    ["a line above the headings", [["Also 8 masks"], ["Product", "Qty", "Remark"]], "Also 8 masks"],
    ["one row that may be headings", [["Material handling gloves", "Size M"]], "Material handling gloves · Size M"],
  ])("keeps the words when all there is to read is %s", (_what, rows, words) => {
    expect(readRows(rows)).toMatchObject({ lines: [], unreadRows: [words] });
  });

  it("finds nothing in a total and row numbers", () => {
    expect(readText("No.\tProduct\tQty\n1\t\t\n2\t\t\nTotal\t\t0")).toEqual({
      ok: false,
      problem: "nothing_found",
    });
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
