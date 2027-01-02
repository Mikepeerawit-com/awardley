import { describe, expect, it } from "vitest";

import { cutting, lamps } from "@/test/invoice-org";

import { invoicePaper, type InvoiceLanguage } from "./paper";

const says = {
  poNumber: "8800001234",
  vatRate: 700,
  client: {
    name: "Laem Chabang Packaging Co., Ltd.", address: "99/1 Sample Road, Bangkok 10000",
    taxNumber: "0-0000-00000-00-0", branch: "สำนักงานใหญ่",
  },
  company: {
    nameTh: "บริษัท ตัวอย่างการค้า จำกัด", nameEn: "Sample Trading Co., Ltd.",
    addressTh: "99/1 ถนนตัวอย่าง กรุงเทพมหานคร 10000", addressEn: "99/1 Sample Road, Bangkok 10000",
    taxNumber: "0-0000-00000-00-0", branch: "สำนักงานใหญ่",
  },
  bankTh: "ธนาคารตัวอย่าง 000-0-00000-0",
  bankEn: "Sample Bank 000-0-00000-0",
};

const linesOf = (from: typeof cutting | typeof lamps, now: number[]) =>
  from.map(([label, poName, nameTh, nameEn, unit, , unitPrice], index) => ({
    label, place: index + 1, poName, nameTh, nameEn, unit, unitPrice, quantity: now[index],
  }));
const terms = (language: InvoiceLanguage) => ({
  invoicedOn: "2027-01-12", dueOn: "2027-02-11", language, withPoNames: true,
});

describe("what a tax invoice says", () => {
  it("adds up the goods delivered, with VAT once on the subtotal", () => {
    const some = invoicePaper(says, linesOf(cutting, [60, 0, 8, 20, 0]), terms("th"), "INV-2701008");
    const all = invoicePaper(says, linesOf(lamps, [40, 40, 100]), terms("th"), null);

    expect(some.lines.map(({ number, quantity, amount }) => [number, quantity, amount])).toEqual([
      ["10", "60", "15,600.00"], ["30", "8", "8,400.00"], ["40", "20", "13,600.00"],
    ]);
    expect(some.totals.map(({ amount }) => amount)).toEqual(["37,600.00", "2,632.00"]);
    expect(some.total.amount).toBe("40,232.00 บาท");
    expect(some.inWords).toBe("สี่หมื่นสองร้อยสามสิบสองบาทถ้วน");

    expect(all.lines.map(({ number }) => number)).toEqual([1, 2, 3]);
    expect(all.totals.map(({ amount }) => amount)).toEqual(["6,480.00", "453.60"]);
    expect(all.total.amount).toBe("6,933.60 บาท");
    expect(all.inWords).toBe("หกพันเก้าร้อยสามสิบสามบาทหกสิบสตางค์");
  });

  it("says where a line stands on the PO, also when those before it are not on the invoice", () => {
    for (const language of ["th", "en"] as const) {
      const paper = invoicePaper(says, linesOf(lamps, [0, 0, 100]), terms(language), null);

      expect(paper.lines.map(({ number }) => number)).toEqual([3]);
    }
  });

  it("is all in English when it is in English, but for the client's own names", () => {
    const paper = invoicePaper(says, linesOf(cutting, [60, 0, 8, 20, 0]), terms("en"), "INV-2701008");

    expect(paper.inWords).toBe("Forty thousand two hundred thirty-two baht only");
    expect(JSON.stringify(paper)).not.toMatch(/\p{Script=Thai}/u);
    expect(paper.lines[0]).toMatchObject({ unit: "pcs", theirs: "切割片_Φ120mm_厚1.2mm" });
  });
});
