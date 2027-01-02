import type { MonthPapers, Purchase, Sale } from "@/lib/accounting/month";

/** January 2027 as it was drawn, as the pages are given it: the same papers as `drawnMonth` saves. */

const sale = (id: string, number: string, day: string, party: string, beforeVat: string, vat: string, total: string): Sale => ({
  id, isImported: false, number, day, party, taxNumber: "0-0000-00000-00-0", branch: "สำนักงานใหญ่", beforeVat, vat, total,
  state: "counted",
});

const bill = (id: string, number: string, day: string, party: string, taxNumber: string, beforeVat: string, vat: string, total: string): Purchase => ({
  id, number, day, billNumber: number, billedOn: day, party, taxNumber, branch: "สำนักงานใหญ่", beforeVat, vatBase: beforeVat,
  vat, total, usedIn: "2027-01-01", state: "counted", why: null, files: [{ id: `${id}-file`, kind: "pdf" }],
});

export const drawnPapers: MonthPapers = {
  sales: [
    sale("sale-1", "INV-2701005", "2027-01-07", "Laem Chabang Packaging Co., Ltd.", "32720.00", "2290.40", "35010.40"),
    sale("sale-2", "INV-2701007", "2027-01-08", "Siam Lamp Works Co., Ltd.", "40000.00", "2800.00", "42800.00"),
    sale("sale-3", "INV-2701008", "2027-01-12", "Laem Chabang Packaging Co., Ltd.", "37600.00", "2632.00", "40232.00"),
  ],
  purchases: [
    bill("bill-1", "RC-0127", "2027-01-02", "Rayong Clean Service", "0000000000027", "4000.00", "280.00", "4280.00"),
    bill("bill-2", "BB-2701-015", "2027-01-15", "Bangna Belts", "0000000000019", "5040.00", "352.80", "5392.80"),
    {
      ...bill("bill-3", "RP-27010031", "2027-01-18", "Rung Rueang Parts", "0000000000035", "7800.00", "546.00", "8346.00"),
      usedIn: null, state: "apart", why: "no_tax_invoice", files: [],
    },
    bill("bill-4", "TT-2701-0142", "2027-01-19", "Thana Tools", "0000000000043", "6460.00", "452.20", "6912.20"),
  ],
  moneyIn: [],
  moneyOut: [
    {
      id: "payment-1", day: "2027-01-02", party: "Rayong Clean Service", taxNumber: "0000000000027", papers: ["RC-0127"],
      amount: "4160.00", withheld: "120.00", receipt: null, state: "counted",
    },
  ],
  held: [
    {
      id: "payment-1", billId: "bill-1", day: "2027-01-02", number: "RC-0127", party: "Rayong Clean Service",
      taxNumber: "0000000000027", branch: "สำนักงานใหญ่", kind: "service", rate: 300, base: "4000.00", withheld: "120.00",
    },
  ],
  missing: [{ series: "inv-2701", first: 6, last: 6, from: "INV-2701006", to: "INV-2701006", why: null }],
};
