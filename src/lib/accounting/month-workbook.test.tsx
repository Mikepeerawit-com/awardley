import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { xlsxGrid } from "@/lib/item-list/read-xlsx";
import { drawnPapers } from "@/test/month-papers";

import { figuresOf, type MonthPapers } from "./month";
import { monthSheets, monthWorkbook } from "./month-workbook";

/** The file itself, opened again by the reader that a client's list is opened with. */

const names = ["รายการขาย", "รายการซื้อ", "รายการรับเงิน", "รายการจ่ายเงิน", "รายการหัก ณ ที่จ่าย"];

/** Each sheet on its own, since the reader opens the first one that is not hidden. */
function opened(papers: MonthPapers) {
  const file = monthWorkbook(papers, "2027-01-01");
  const parts = unzipSync(file);
  const book = strFromU8(parts["xl/workbook.xml"]!);

  // None has a formula, and none says who made it.
  expect(Object.keys(parts).filter((path) => /docProps|comment/i.test(path))).toEqual([]);
  expect(Object.values(parts).some((part) => strFromU8(part).includes("<f>"))).toBe(false);

  return names.map((name) => {
    const alone = book.replace(/<sheet name="([^"]*)"/g, (sheet, each) => (each === name ? sheet : `${sheet} state="hidden"`));
    const read = xlsxGrid(zipSync({ ...parts, "xl/workbook.xml": strToU8(alone) }));

    if (!read.ok) throw new Error(read.problem);

    return read.grid.rows.map(({ cells }) => cells);
  });
}

describe("the Excel file of a month", () => {
  it("has the five lists with the figures of the page, and a day and an amount as what they are", () => {
    const [sales, purchases, moneyIn, moneyOut, held] = opened(drawnPapers);

    expect(sales).toEqual([
      ["วันที่", "เลขที่", "ลูกค้า", "เลขประจำตัวผู้เสียภาษี", "สาขา", "ก่อนภาษี บาท", "ภาษี บาท", "รวม บาท", "หมายเหตุ", "ไฟล์ในชุดเอกสาร"],
      ["2027-01-07", "INV-2701005", "Laem Chabang Packaging Co., Ltd.", "0-0000-00000-00-0", "สำนักงานใหญ่", "32720", "2290.4", "35010.4", "", "INV-2701005.pdf"],
      ["2027-01-08", "INV-2701007", "Siam Lamp Works Co., Ltd.", "0-0000-00000-00-0", "สำนักงานใหญ่", "40000", "2800", "42800", "", "INV-2701007.pdf"],
      ["2027-01-12", "INV-2701008", "Laem Chabang Packaging Co., Ltd.", "0-0000-00000-00-0", "สำนักงานใหญ่", "37600", "2632", "40232", "", "INV-2701008.pdf"],
      ["", "INV-2701006", "", "", "", "", "", "", "ไม่มีเลขนี้ในรายการ · ยังไม่มีเหตุผล"],
      ["รวม", "", "", "", "", "110320", "7722.4"],
    ]);
    expect(purchases.at(3)).toEqual([
      "2027-01-18", "RP-27010031", "Rung Rueang Parts", "0000000000035", "สำนักงานใหญ่", "RP-27010031", "", "", "",
      "ยังไม่มีใบกำกับภาษี · ไม่ได้นับ · ก่อนภาษี 7,800.00 ภาษี 546.00 รวม 8,346.00", "ไม่มีไฟล์",
    ]);
    expect(purchases.at(-1)).toEqual(["รวม", "", "", "", "", "", "15500", "1085"]);
    expect(moneyIn).toHaveLength(2);
    expect(moneyOut.slice(1)).toEqual([
      ["2027-01-02", "RC-0127", "Rayong Clean Service", "0000000000027", "4160", "120"],
      ["รวม", "", "", "", "4160", "120"],
    ]);
    expect(held.slice(1)).toEqual([
      ["2027-01-02", "RC-0127", "Rayong Clean Service", "0000000000027", "สำนักงานใหญ่", "ค่าบริการ", "3", "4000", "120"],
      ["รวม", "", "", "", "", "", "", "4000", "120"],
    ]);
  });

  it("keeps what was typed as text, whatever it begins with", () => {
    const typed = ["=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\n=1", "0012"];
    const [sales] = monthSheets({
      ...drawnPapers,
      sales: typed.map((party, index) => ({ ...drawnPapers.sales[0]!, id: `${index}`, party })),
      missing: [{ ...drawnPapers.missing[0]!, why: "=2+2" }],
    }, "2027-01-01");
    const papers = { ...drawnPapers, sales: typed.map((party, index) => ({ ...drawnPapers.sales[0]!, id: `${index}`, number: party, party })) };

    // Excel's own format for text, in which a cell stays text when somebody opens it.
    expect(sales!.rows.slice(1, 8).map((cells) => cells[2])).toEqual(typed.map((text) => ({ text, look: 1 })));
    expect(opened(papers)[0]!.slice(1, 8).map((cells) => [cells[1], cells[2]])).toEqual(typed.map((text) => [text, text]));
  });

  it("adds nothing up that does not count, and says why and what it is", () => {
    const [sale] = drawnPapers.sales;
    const [bill] = drawnPapers.purchases;
    const papers: MonthPapers = {
      ...drawnPapers,
      sales: [sale!, { ...sale!, id: "off", number: "INV-2701006", state: "cancelled" }, { ...sale!, id: "old", number: "INV-2701001", isImported: true }],
      purchases: [
        { ...bill!, beforeVat: "4500.00", total: "4780.00" },
        { ...bill!, id: "later", number: "RC-0128", state: "apart", why: "used_elsewhere", usedIn: "2027-03-01" },
        { ...bill!, id: "typed", number: "RC-0129", state: "apart", why: "used_elsewhere", usedIn: "2027-03-01", files: [] },
      ],
      moneyOut: [drawnPapers.moneyOut[0]!, { ...drawnPapers.moneyOut[0]!, id: "undone", state: "cancelled" }],
    };
    const [sales, purchases, , moneyOut] = opened(papers);
    const column = (rows: string[][], at: number) => rows.slice(1).map((cells) => cells[at] ?? "");

    expect(column(sales!, 6)).toEqual(["2290.4", "", "2290.4", "", "4580.8"]);
    expect(column(sales!, 8)[1]).toBe("ยกเลิกแล้ว · ไม่ได้นับ · ก่อนภาษี 32,720.00 ภาษี 2,290.40 รวม 35,010.40");
    expect(column(sales!, 9)).toEqual(["INV-2701005.pdf", "", "ไม่มี PDF มาจากรายการเดิม", "", ""]);
    expect(column(purchases!, 7)).toEqual(["280", "", "", figuresOf(papers).purchases.vat.replace(".00", "")]);
    expect(column(purchases!, 9).slice(0, 2)).toEqual([
      "ก่อนภาษีทั้งบิล 4,500.00", "ใช้ภาษีในเดือนมีนาคม 2027 · ไม่ได้นับ · ก่อนภาษี 4,000.00 ภาษี 280.00 รวม 4,280.00",
    ]);
    expect(column(purchases!, 9)[2]).toContain("ใช้ภาษีในเดือนมีนาคม 2027");
    // One that was typed without a file is in no month's pack.
    expect(column(purchases!, 10).slice(0, 3)).toEqual(["RC-0127.pdf", "อยู่ในชุดของเดือนมีนาคม 2027", "ไม่มีไฟล์"]);
    expect(column(moneyOut!, 4)).toEqual(["4160", "", "4160"]);
  });
});
