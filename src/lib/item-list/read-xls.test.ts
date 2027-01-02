import { describe, expect, it } from "vitest";

import { lockedWorkbook, oldWorkbook } from "@/test/old-workbook";

import { readGrid } from "./read";
import { xlsGrid } from "./read-xls";

/** The .xls from before 2007, through the same reading as an .xlsx. */

const heading = ["Product name", "Qty", "Unit", "Code"];
const read = (data: Uint8Array) => {
  const sheet = xlsGrid(data);

  return sheet.ok ? readGrid(sheet.grid) : sheet;
};

describe("an old workbook", () => {
  it("is the values on its first sheet that can be seen, and a formula's last answer", () => {
    const file = oldWorkbook(
      [
        heading,
        ["Cutting disc", { t: "n", v: 12, f: "10+2" }, "pcs", { t: "n", v: 42, z: "000000" }],
        ["ใบตัด", 2.5, "box", { t: "s", v: "K-7", l: { Target: "https://example.com" } }],
      ],
      { hiddenBefore: "Not for the client" },
    );

    expect(read(file)).toMatchObject({
      ok: true,
      lines: [
        { productName: "Cutting disc", quantity: "12", unit: "pcs", materialCode: "000042" },
        { productName: "ใบตัด", quantity: "2.5", unit: "box", materialCode: "K-7" },
      ],
    });
  });

  it("is refused like an .xlsx when it is damaged, cut short, locked, empty or too long", () => {
    const rows = Array.from({ length: 600 }, (_, index) => [`Part ${index}`, index + 1, "pcs", `C${index}`]);
    const whole = oldWorkbook([heading, ...rows]);
    const refused = (problem: string) => ({ ok: false, problem });

    expect(read(whole.slice(0, whole.length / 2))).toEqual(refused("unreadable_file"));
    expect(read(whole.slice(0, 8))).toEqual(refused("unreadable_file"));
    expect(read(lockedWorkbook())).toEqual(refused("locked_file"));
    expect(read(oldWorkbook([]))).toEqual(refused("nothing_found"));
    expect(read(whole)).toEqual(refused("too_many_lines"));
  });
});
