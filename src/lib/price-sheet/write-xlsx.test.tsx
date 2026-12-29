import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { locales } from "@/i18n/config";
import { readXlsx } from "@/lib/item-list/read-xlsx";

import { priceSheet } from "./price-sheet";
import { priceSheetWords } from "./words";
import { writePriceSheet } from "./write-xlsx";

/** The file itself, opened again. In jsdom, because the browser's own parser reads the XML. */

type Item = Parameters<typeof priceSheet>[1][number];

const base: Item = {
  productName: "Shoe cover",
  specification: "Non-woven",
  materialCode: "0042",
  clientRequestNumber: "R-7",
  quantity: 40,
  unit: "pair",
  outcome: null,
  sellingPricePerUnit: 12.5,
  offeredInstead: null,
};

function file(items: Partial<Item>[], { locale = "en" as "en" | "zh-Hans", clientName = "Lotus Example Clinic" } = {}) {
  const sheet = priceSheet(
    { clientName, reference: "T-1", date: "2026-12-27", currency: "THB", vatRate: 700 },
    items.map((item) => ({ ...base, ...item })),
  );

  return writePriceSheet(sheet, priceSheetWords(locale, 700));
}

function opened(data: Uint8Array) {
  const parts = Object.fromEntries(
    Object.entries(unzipSync(data)).map(([path, bytes]) => {
      const document = new DOMParser().parseFromString(strFromU8(bytes), "application/xml");

      expect(document.getElementsByTagName("parsererror")).toHaveLength(0);

      return [path, document];
    }),
  );
  const strings = [...parts["xl/sharedStrings.xml"].getElementsByTagName("t")].map(
    (text) => text.textContent ?? "",
  );
  const formats = [
    ...parts["xl/styles.xml"].getElementsByTagName("cellXfs")[0].getElementsByTagName("xf"),
  ].map((style) => style.getAttribute("numFmtId"));
  const cells = new Map(
    [...parts["xl/worksheets/sheet1.xml"].getElementsByTagName("c")].map((cell) => {
      const value = cell.getElementsByTagName("v")[0].textContent ?? "";
      const isText = cell.getAttribute("t") === "s";

      return [
        cell.getAttribute("r")!,
        {
          value: isText ? strings[Number(value)] : Number(value),
          format: formats[Number(cell.getAttribute("s"))],
        },
      ];
    }),
  );
  const row = (at: number) =>
    [..."ABCDEFGHIJKL"].map((column) => cells.get(`${column}${at}`)?.value ?? null);

  return { parts, cells, row };
}

describe("the sheet", () => {
  it("says whose it is, then the Items, then what they come to", () => {
    const { row } = opened(
      file([{}, { productName: "Surgical cap", specification: null, materialCode: null, sellingPricePerUnit: null }]),
    );

    expect([1, 2, 3, 4].map((at) => row(at).slice(0, 2))).toEqual([
      ["Client", "Lotus Example Clinic"],
      ["Reference", "T-1"],
      ["Date", "2026-12-27"],
      ["Currency", "THB"],
    ]);
    expect(row(6)).toEqual([
      "No.", "Item", "Specification", "Material code", "Client request number", "Quantity", "Unit",
      "Unit price before VAT", "Total before VAT", "VAT 7%", "Total with VAT", null,
    ]);
    expect(row(7)).toEqual([1, "Shoe cover", "Non-woven", "0042", "R-7", 40, "pair", 12.5, 500, 35, 535, null]);
    expect(row(8)).toEqual([2, "Surgical cap", null, null, "R-7", 40, "pair", null, null, null, null, null]);
    expect(row(9)).toEqual([null, null, null, null, null, null, null, "Total", 500, 35, 535, null]);
  });

  it("has a column for what is offered instead, only when something is", () => {
    const { row } = opened(file([{}, { offeredInstead: "Paper cover" }]));

    expect(row(6)[3]).toBe("Offered instead");
    expect([row(7)[3], row(8)[3]]).toEqual([null, "Paper cover"]);
    expect(row(8)).toContain(535);
  });

  it("has its headings in the Owner's language", () => {
    const { row, parts } = opened(file([{ offeredInstead: "Paper cover" }], { locale: "zh-Hans" }));

    for (const heading of row(6)) expect(heading).toMatch(/\p{Script=Han}/u);
    expect(parts["xl/workbook.xml"].getElementsByTagName("sheet")[0].getAttribute("name")).toBe("价格表");
  });

  it("keeps the decimals a price or a quantity was stored with", () => {
    const { row } = opened(file([{ sellingPricePerUnit: 0.0625, quantity: 2.125 }]));

    expect([row(7)[5], row(7)[7]]).toEqual([2.125, 0.0625]);
  });
});

describe("text", () => {
  const odd = [
    "=1+1", "+1", "-1", "@SUM(A1)", '=HYPERLINK("http://example.test","x")', "<b>&amp;\"'</b>",
    "_x0041_", "手套 🧤", " two  spaces ", "line\nbreak", "007",
  ];

  it("comes back as it was typed, and is never a formula", () => {
    const { parts, cells, row } = opened(file(odd.map((productName) => ({ productName }))));
    // A reader undoes this one escape, as Excel does.
    const names = odd.map((_name, index) =>
      String(row(7 + index)[1]).replace(/_x005F_/g, "_"),
    );

    expect(names).toEqual(odd);
    expect(parts["xl/worksheets/sheet1.xml"].getElementsByTagName("f")).toHaveLength(0);

    // Excel's own Text format, or editing the cell turns `=1+1` into a formula after all.
    for (const cell of cells.values()) {
      if (typeof cell.value === "string") expect(cell.format).toBe("49");
      else expect(cell.format).not.toBe("49");
    }
  });

  it("is text in every field somebody can type into", () => {
    const formula = "=2+3";
    const { cells } = opened(
      file(
        [{ productName: formula, specification: formula, materialCode: formula, clientRequestNumber: formula, unit: formula, offeredInstead: formula }],
        { clientName: formula },
      ),
    );

    expect([...cells.values()].filter(({ value }) => value === formula)).toHaveLength(7);
  });

  it("loses only what an XML file cannot hold", () => {
    const { row } = opened(file([{ productName: "Glove\u0000\u000B\uD83E M\uFFFF" }]));

    expect(row(7)[1]).toBe("Glove M");
  });

  it("is cut where Excel would call the file damaged", () => {
    const { row } = opened(file([{ specification: "a".repeat(40_000) }]));

    expect(String(row(7)[2])).toHaveLength(32_767);
  });
});

it("is a file the app's own reader can open", () => {
  const result = readXlsx(file([{ productName: "=1+1" }, { productName: "_x0041_ cap" }]));

  if (!result.ok) throw new Error(result.problem);

  expect(result.lines.map(({ productName, quantity }) => [productName, quantity])).toEqual(
    expect.arrayContaining([["=1+1", "40"], ["_x0041_ cap", "40"]]),
  );
});

it("is made of these parts and no others, with nothing hidden in them", () => {
  const { parts } = opened(file([{}]));

  expect(Object.keys(parts).sort()).toEqual([
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/sharedStrings.xml",
    "xl/styles.xml",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);

  for (const document of Object.values(parts)) {
    for (const element of document.getElementsByTagName("*")) {
      expect(element.hasAttribute("hidden") || element.hasAttribute("state")).toBe(false);
      expect(["definedName", "extLst"]).not.toContain(element.localName);
    }
  }
});

it.each(locales)("has a different word over every column in %s", (locale) => {
  const words = Object.values(priceSheetWords(locale, 725));

  expect(words).toContain(locale === "en" ? "VAT 7.25%" : "增值税 7.25%");
  expect(words.every((word) => word !== "" && !word.includes("priceSheet"))).toBe(true);
});
