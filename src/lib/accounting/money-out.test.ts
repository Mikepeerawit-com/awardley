import { describe, expect, it } from "vitest";

import { awaitsTaxInvoice, blankBill, settled, sharedOver, workedOut, type OpenBill, type TypedBill } from "./money-out";

/** What a page works out of a supplier's bill, and of a payment for several. All of it is made up. */

const company = { names: ["บริษัท ตัวอย่าง จำกัด", "Sample Co., Ltd."], taxNumber: "0-0000-00000-00-1" };
const rates = [
  { kind: "vat", startsOn: "1992-01-01", rate: 700 },
  { kind: "withheld_transport", startsOn: "2000-01-01", rate: 100 },
  { kind: "withheld_service", startsOn: "2000-01-01", rate: 300 },
  { kind: "withheld_rent", startsOn: "2000-01-01", rate: 500 },
];
const orders = [{ id: "an-order", number: "PO-2700001", orderedOn: "2027-01-05", total: "1070.00" }];

const right: TypedBill = {
  ...blankBill,
  billedOn: "2027-01-12",
  beforeVat: "1,000.00",
  vat: "70.00",
  total: "1,070.00",
  buyerName: "SAMPLE CO.,LTD",
  buyerTaxNumber: "0000000000001",
  taxInvoice: "full",
  orderId: "an-order",
};
const of = (fields: Partial<TypedBill>) =>
  workedOut({ ...right, ...fields }, { company, rates, orders });

it("waits for a tax invoice only where there is VAT and none has come", () => {
  expect(["70.00", "0", "0.00", ""].map((vat) => awaitsTaxInvoice({ taxInvoice: "none", vat }))).toEqual([true, false, false, false]);
  expect(awaitsTaxInvoice(right)).toBe(false);
});

describe("the three checks of a bill", () => {
  it("finds a right one right, and uses its VAT", () => {
    expect(of({})).toMatchObject({
      sums: { is: "right", rate: 700 },
      buyer: { is: "right" },
      order: { is: "right", number: "PO-2700001" },
      claims: true,
      toPay: "1070.00",
    });
  });

  it("says that the buyer is somebody else, and does not use the VAT by itself", () => {
    expect(of({ buyerTaxNumber: "0000000000108" })).toMatchObject({
      buyer: { is: "wrong", name: false, taxNumber: true },
      claims: false,
    });
    expect(of({ buyerName: "Another Co., Ltd." }).buyer).toEqual({
      is: "wrong", name: true, taxNumber: false,
    });
  });

  it("says by how much it differs from the order", () => {
    expect(of({ beforeVat: "1,100.00", vat: "77.00", total: "1,177.00" }).order).toEqual({
      is: "wrong", number: "PO-2700001", total: "1070.00", by: "107.00",
    });
  });

  it("takes VAT on a part of the amount for right only on the base that the bill says", () => {
    const part = { vat: "35.00", total: "1,035.00" };

    expect(of(part).sums).toEqual({ is: "vat", rate: 700, base: "1000.00", worked: "70.00" });
    expect(of({ ...part, vatBase: "500.00" }).sums).toEqual({ is: "right", rate: 700 });
  });
});

describe("the tax that is held back", () => {
  it("is 3% of a service before its VAT, until somebody decides something else", () => {
    expect(of({ kind: "service" })).toMatchObject({ rate: "300", held: "30.00", toPay: "1040.00" });
    expect(of({ kind: "service", held: "29.99" })).toMatchObject({ held: "29.99", toPay: "1040.01" });
    expect(of({ kind: "service", rate: "none" })).toMatchObject({ held: "0.00", toPay: "1070.00" });
    expect(of({}).rate).toBe("none");
    // Nobody knows yet how much that is, so nobody is told to pay all of it.
    expect(of({ kind: "service", beforeVat: "", vat: "" })).toMatchObject({ rate: "300", held: null, toPay: null });
  });
});

describe("one payment for several bills", () => {
  const bill = (id: string, left: string, withheld: string): OpenBill => ({
    id, version: 1, left, withheld, number: id, supplierId: "a-supplier", supplier: "A supplier",
    billedOn: "2027-01-12", dueOn: null, hasTaxInvoice: true,
  });
  const bills = [bill("first", "1070.00", "30.00"), bill("second", "214.00", "0.00")];

  it("settles the first due first, and leaves the rest open", () => {
    expect(sharedOver(bills, "1100.00")).toEqual({ first: "1040.00", second: "60.00" });
  });

  it("holds the tax back in step with the money, and the last money takes the last of it", () => {
    expect(settled(bills[0], "520.00")).toEqual({ id: "first", version: 1, amount: "535.00", withheld: "15.00" });
    expect(settled(bill("first", "535.00", "15.01"), "519.99")).toEqual({
      id: "first", version: 1, amount: "535.00", withheld: "15.01",
    });
  });
});
