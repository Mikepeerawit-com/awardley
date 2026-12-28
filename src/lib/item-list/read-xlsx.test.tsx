import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { row, workbook } from "@/test/workbook";

import { checkLines } from "./lines";
import { readXlsx } from "./read-xlsx";

/** Real workbooks, built here. In jsdom, because the browser's own parser reads the XML. */

const heading = row(["Product", "Qty", "Unit"]);

function linesOf(...book: Parameters<typeof workbook>) {
  const result = readXlsx(workbook(...book));

  if (!result.ok) throw new Error(`not read: ${result.problem}`);

  return result.lines;
}

describe("a workbook", () => {
  it("is read by what its cells hold, however they hold it", () => {
    const data = `
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
      <row r="4"><c r="A4" t="s"><v>3</v></c><c r="B4"><f>2*600</f><v>1200</v></c><c r="C4" t="str"><f>"box"</f><v>box</v></c></row>
      <row><c t="inlineStr"><is><t>Caps</t></is></c><c><v>0.30000000000000004</v></c><c t="s"><v>4</v></c></row>`;

    expect(
      linesOf([{ data }], {
        strings: [
          "<t>Product</t>",
          "<t>Qty</t>",
          "<t>Unit</t>",
          // Two runs of one name, and a reading printed above it that is not part of it.
          "<r><t>Blue </t></r><r><t>gloves</t></r><rPh sb=\"0\" eb=\"1\"><t>READING</t></rPh>",
          "<t>pack</t>",
        ],
      }),
    ).toMatchObject([
      { productName: "Blue gloves", quantity: "1200", unit: "box" },
      { productName: "Caps", quantity: "0.3", unit: "pack" },
    ]);
  });

  it("is read when every tag wears a prefix", () => {
    const lines = linesOf([{ data: "" }], {
      extra: {
        "xl/worksheets/sheet0.xml": `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${[
          ["Product", "Qty", "Unit"],
          ["Caps", "5", "box"],
        ]
          .map((cells) => `<x:row>${cells.map((cell) => `<x:c t="str"><x:v>${cell}</x:v></x:c>`).join("")}</x:row>`)
          .join("")}</x:sheetData></x:worksheet>`,
      },
    });

    expect(lines).toMatchObject([{ productName: "Caps", quantity: "5" }]);
  });

  it("marks a formula that kept no answer instead of working one out", () => {
    const data = `${heading}<row><c t="str"><v>Caps</v></c><c><f>B9*2</f></c><c t="str"><v>box</v></c></row>`;

    expect(checkLines(linesOf([{ data }]))).toEqual([["no_quantity"]]);
  });

  it("uses the first sheet with something on it, and never a hidden one", () => {
    const sheet = (name: string) => heading + row([name, 5, "box"]);

    expect(
      linesOf([
        { data: sheet("Hidden"), state: "hidden" },
        { data: '<row r="1"><c r="A1" s="0"/></row>' },
        { data: sheet("Shown") },
        { data: sheet("Later") },
      ]),
    ).toMatchObject([{ productName: "Shown" }]);
  });

  it("leaves hidden rows out, and says how many", () => {
    const result = readXlsx(
      workbook([
        { data: heading + row(["Old caps", 9, "box"], 'hidden="1"') + row(["Caps", 5, "box"]) },
      ]),
    );

    expect(result).toMatchObject({ ok: true, leftOut: 1, lines: [{ productName: "Caps" }] });
  });

  it("keeps the words of a row merged across the sheet, once", () => {
    const data = heading + row(["Caps", 5, "box"]) + row(["", "", "", "Also 20 boxes of alcohol wipes"]);
    const after = '<mergeCells><mergeCell ref="D3:F3"/></mergeCells>';

    expect(readXlsx(workbook([{ data, after }]))).toMatchObject({
      lines: [{ productName: "Caps" }],
      leftOut: 0,
      unreadRows: ["Also 20 boxes of alcohol wipes"],
    });
  });

  it("reads headings merged over two rows, and carries a merged request down", () => {
    const data = `
      <row r="1"><c r="A1" t="str"><v>List for the spring</v></c></row>
      <row r="2"><c r="A2" t="str"><v>Request No.</v></c><c r="B2" t="str"><v>Product</v></c><c r="C2" t="str"><v>Quantity</v></c></row>
      <row r="3"><c r="C3" t="str"><v>Qty</v></c><c r="D3" t="str"><v>Unit</v></c></row>
      <row r="4"><c r="A4" t="str"><v>REQ-7</v></c><c r="B4" t="str"><v>Gloves</v></c><c r="C4"><v>5</v></c><c r="D4" t="str"><v>box</v></c></row>
      <row r="5"><c r="B5" t="str"><v>Caps</v></c><c r="D5" t="str"><v>box</v></c></row>`;
    const merges = ["A1:D1", "A2:A3", "B2:B3", "C2:D2", "A4:A5", "C4:C5"];
    const after = `<mergeCells>${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`;

    expect(linesOf([{ data, after }])).toMatchObject([
      { clientRequestNumber: "REQ-7", productName: "Gloves", quantity: "5", unit: "box" },
      { clientRequestNumber: "REQ-7", productName: "Caps", quantity: "", unit: "box" },
    ]);
  });

  it("does not take a title merged across the sheet for a heading", () => {
    const data = `
      <row r="1"><c r="A1" t="str"><v>Material list</v></c></row>
      <row r="2"><c r="A2" t="str"><v>Product</v></c><c r="B2" t="str"><v>Qty</v></c><c r="C2" t="str"><v>Unit</v></c><c r="D2" t="str"><v>Shelf</v></c></row>
      <row r="3"><c r="A3" t="str"><v>Caps</v></c><c r="B3"><v>5</v></c><c r="C3" t="str"><v>box</v></c><c r="D3" t="str"><v>North</v></c></row>`;

    expect(
      linesOf([{ data, after: '<mergeCells><mergeCell ref="A1:D1"/></mergeCells>' }]),
    ).toMatchObject([{ productName: "Caps" }]);
  });

  it("keeps a code's zeros, and never reads a date as a quantity", () => {
    const data = `${row(["Code", "Product", "Qty", "Unit"])}
      <row><c s="1"><v>42</v></c><c t="str"><v>Caps</v></c><c s="2"><v>46001</v></c><c t="str"><v>box</v></c></row>
      <row><c s="0"><v>100000000000000000</v></c><c t="str"><v>Gowns</v></c><c s="3"><v>12</v></c><c t="str"><v>box</v></c></row>`;
    const lines = linesOf([{ data }], { styles: ["General", "000000", "d\\-mmm", '#,##0" boxes"'] });

    expect(lines).toMatchObject([
      { materialCode: "000042", quantity: "2025-12-10" },
      { materialCode: "100000000000000000", quantity: "12" },
    ]);
    expect(checkLines(lines)).toEqual([["unreadable_quantity"], []]);
  });

  it("does not mind a sheet that claims to be a million rows long", () => {
    const styled = Array.from({ length: 3000 }, (_unused, index) => `<row r="${index + 10}"><c s="0"/></row>`).join("");
    const data = heading + row(["Caps", 5, "box"]) + styled;
    const after = '<mergeCells><mergeCell ref="F1:XFD1048576"/></mergeCells>';

    expect(linesOf([{ data, after }])).toHaveLength(1);
  });
});

describe("a file that cannot be read", () => {
  it("is named for what it is when it is an old .xls, or locked", () => {
    expect(readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]))).toEqual({
      ok: false,
      problem: "old_file",
    });
  });

  it.each([
    ["a picture", new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    ["nothing", new Uint8Array()],
    ["half a zip", workbook([{ data: heading }]).slice(0, 300)],
    ["some other zip", zipSync({ "hello.txt": strToU8("hello") })],
    ["broken XML", workbook([{ data: "<row>" }])],
    [
      "XML that expands itself",
      workbook([{ data: "" }], {
        extra: { "xl/worksheets/sheet0.xml": '<!DOCTYPE a [<!ENTITY b "c">]><worksheet>&b;</worksheet>' },
      }),
    ],
  ])("is refused when it is %s", (_what, file) => {
    expect(readXlsx(file)).toEqual({ ok: false, problem: "unreadable_file" });
  });

  it("is refused before it is unpacked when it would come to too much", () => {
    const file = workbook([{ data: " ".repeat(41 * 1024 * 1024) }]);

    expect(file.length).toBeLessThan(1024 * 1024);
    expect(readXlsx(file)).toEqual({ ok: false, problem: "file_too_big" });
  });

  it("is not unpacked past the size it claims, when the claim is a lie", () => {
    const file = workbook([{ data: heading + row(["Caps", 5, "box"]) + " ".repeat(200_000) }]);
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);

    // The central directory, where fflate reads sizes from: every part now claims 60 bytes.
    for (let at = 0; at < file.length - 4; at += 1) {
      if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 60, true);
    }

    expect(readXlsx(file)).toEqual({ ok: false, problem: "unreadable_file" });
  });

  it("is refused at too many lines, and at nothing at all", () => {
    const many = Array.from({ length: 501 }, () => row(["Caps", 5, "box"])).join("");

    expect(readXlsx(workbook([{ data: heading + many }]))).toEqual({ ok: false, problem: "too_many_lines" });
    expect(readXlsx(workbook([{ data: "" }]))).toEqual({ ok: false, problem: "nothing_found" });
  });
});
