import { describe, expect, it } from "vitest";

import { bahtWords, bahtWordsInEnglish } from "./baht-words";
import { paperFigures } from "./figures";

const lines = [
  [20, 260],
  [12, 560],
  [8, 1050],
  [30, 140],
  [2, 5200],
].map(([quantity, unitPrice]) => ({ quantity, unitPrice }));

describe("the figures on a quotation", () => {
  it("are the lines, less the discount, with 7% VAT on what is left", () => {
    const figures = paperFigures(lines, { discount: "920.00", vat: "before", vatRate: 700 });

    expect(figures).toEqual({
      amounts: ["5200.00", "6720.00", "8400.00", "4200.00", "10400.00"],
      subtotal: "34920.00",
      discount: "920.00",
      afterDiscount: "34000.00",
      vat: "2380.00",
      total: "36380.00",
    });
    expect(bahtWords(figures!.total)).toBe("สามหมื่นหกพันสามร้อยแปดสิบบาทถ้วน");
  });

  it("keep the total of prices that include VAT, and work the VAT out of it", () => {
    expect(paperFigures(lines, { discount: "920.00", vat: "included", vatRate: 700 })).toMatchObject({
      afterDiscount: "34000.00",
      vat: "2224.30",
      total: "34000.00",
    });
  });

  it("round half a satang up, where floating point would not", () => {
    // 1.005 is 1.00499999999999989… in a computer.
    const figures = paperFigures([{ quantity: 1, unitPrice: 1.005 }], {
      discount: "0.00", vat: "before", vatRate: 700,
    });

    expect(figures).toMatchObject({ subtotal: "1.01", vat: "0.07", total: "1.08" });
  });

  it("are refused when the discount is larger than the subtotal", () => {
    const terms = { vat: "before", vatRate: 700 } as const;

    expect(paperFigures(lines, { ...terms, discount: "34920.00" })?.total).toBe("0.00");
    expect(paperFigures(lines, { ...terms, discount: "34920.01" })).toBeNull();
  });
});

it.each([
  ["1.00", "หนึ่งบาทถ้วน"],
  ["11.00", "สิบเอ็ดบาทถ้วน"],
  ["21.00", "ยี่สิบเอ็ดบาทถ้วน"],
  ["100.00", "หนึ่งร้อยบาทถ้วน"],
  ["101.00", "หนึ่งร้อยเอ็ดบาทถ้วน"],
  ["1000000.00", "หนึ่งล้านบาทถ้วน"],
  ["6912.20", "หกพันเก้าร้อยสิบสองบาทยี่สิบสตางค์"],
])("writes %s in Thai", (money, words) => {
  expect(bahtWords(money)).toBe(words);
});

it.each([
  ["1000000000000.00", "One trillion baht only"],
  // The most that 200 lines can come to: the largest quantity at the largest price, with VAT.
  ["214000000000000000000000.00", "Two hundred fourteen sextillion baht only"],
])("writes %s in English", (money, words) => {
  expect(bahtWordsInEnglish(money)).toBe(words);
});
