import { describe, expect, it } from "vitest";

import { checkLines, fieldLimits, parseQuantity, type LineFields } from "./lines";

const ready: LineFields = {
  productName: "Blue gloves",
  description: "",
  quantity: "5",
  unit: "box",
  materialCode: "",
  clientRequestNumber: "",
};

describe("a quantity", () => {
  it.each([
    ["5", 5],
    [" 12.5 ", 12.5],
    ["0.125", 0.125],
    ["5.0000", 5],
    ["1,200", 1200],
    ["1 200", 1200],
    ["12,345,678", 12345678],
    ["１，２００", 1200],
    ["๑๒๐", 120],
  ])("reads %s", (written, value) => {
    expect(parseQuantity(written)).toBe(value);
  });

  it.each([
    "", "0", "-5", "1,5", "1,20", "12,34,567", "1.234,5", "10-20", "约100", "100+", "5万",
    "1e3", "5 boxes", "#N/A", "0.0004", "1.2345", "100000000000",
  ])("does not read %j", (written) => {
    expect(parseQuantity(written)).toBeNull();
  });
});

describe("a line", () => {
  it("is ready with a name, a quantity and a unit", () => {
    expect(checkLines([ready])).toEqual([[]]);
  });

  it.each([
    [{ productName: " " }, "no_name"],
    [{ quantity: "" }, "no_quantity"],
    [{ quantity: "many" }, "unreadable_quantity"],
    [{ unit: "" }, "no_unit"],
    [{ productName: "a".repeat(fieldLimits.productName + 1) }, "too_long"],
    [{ clientRequestNumber: "a".repeat(fieldLimits.clientRequestNumber + 1) }, "too_long"],
  ])("with %j is marked %s", (change, problem) => {
    expect(checkLines([{ ...ready, ...change }])).toEqual([[problem]]);
  });

  it("is marked when its code is already on the Tender, however it is typed", () => {
    expect(checkLines([{ ...ready, materialCode: "ｚｘ-01 " }], ["ZX-01"])).toEqual([
      ["code_on_tender"],
    ]);
  });

  it("is marked when the list repeats it, and not when another request asks for it too", () => {
    const line = { ...ready, materialCode: "ZX-01", clientRequestNumber: "REQ-7" };

    expect(checkLines([line, line, { ...line, clientRequestNumber: "REQ-8" }])).toEqual([
      [],
      ["repeated_line"],
      [],
    ]);
  });

  it("is not a repeat for having no code", () => {
    expect(checkLines([ready, ready], [""])).toEqual([[], []]);
  });
});
