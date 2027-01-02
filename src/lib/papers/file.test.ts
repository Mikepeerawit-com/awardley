import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { quotationPaper } from "@/lib/quotation/paper";
import { pdfPages } from "@/test/pdf-text";

import nextConfig from "../../../next.config";
import { paperFile } from "./file";
import type { Paper } from "./paper";
import { linesOf } from "./text-lines";

const none = { logo: null, signature: null, stamp: null };
const line = {
  name: "Cutting blade, 120 mm",
  offeredInstead: null,
  quantity: 20,
  unit: "piece",
  unitPrice: 260,
};

function paperOf(
  count: number,
  { note = "", name = line.name, address = "99/1 Sample Road, Bangkok 10000" } = {},
) {
  return quotationPaper(
    {
      seller: "Mali Chen",
      client: {
        name: "Laem Chabang Packaging Co., Ltd.",
        address,
        taxNumber: "",
        branch: "",
      },
      company: {
        nameTh: "บริษัท ตัวอย่าง จำกัด",
        nameEn: "",
        addressTh: "",
        addressEn: "",
        taxNumber: "",
        branch: "",
      },
      lines: Array.from({ length: count }, () => ({ ...line, name })),
    },
    { discount: "0.00", goodUntil: "2027-02-04", note, vat: "before" },
    { number: "QT202701050001", date: "2027-01-05", currency: "THB", vatRate: 700 },
    true,
  )!;
}

describe("the file of a paper", () => {
  it("has its fonts beside it on every road that makes one", async () => {
    const app = join(process.cwd(), "src/app");
    const roads = readdirSync(app, { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith("route.ts"))
      .filter((path) => readFileSync(join(app, path), "utf8").includes("paperDownload("))
      .map((path) => `/${path.replace(/\/route\.ts$/, "").replaceAll(/\([^)]*\)\//g, "")}`);
    const { outputFileTracingIncludes = {} } = await nextConfig();

    expect(roads.length).toBeGreaterThan(3);
    for (const road of roads) {
      expect(outputFileTracingIncludes[road.replaceAll(/[[\]]/g, "\\$&")], road).toContain(
        "src/lib/papers/fonts/*",
      );
    }
  });

  it.each<[string, Paper]>([
    ["forty lines", paperOf(40)],
    // Each of these would otherwise leave the signatures, or both, on a page of their own.
    ...[14, 16, 18, 20].map((count): [string, Paper] => [`${count} lines`, paperOf(count)]),
    ["a long note", paperOf(5, { note: "ราคารวมค่าจัดส่งแล้ว ".repeat(95) })],
  ])(
    "keeps the totals and the signatures on its last page, under a line: %s",
    async (_, paper) => {
      const pages = pdfPages(await paperFile(paper, none));
      const last = pages.at(-1)!;

      for (const [index, page] of pages.entries()) {
        expect(page).toContain("Price each");
        expect(page).toContain(line.name);
        expect(page).toContain(
          `QT202701050001, หน้า ${index + 1}/${pages.length}`.normalize("NFKC"),
        );
        expect(page.includes("Approved by")).toBe(page === last);
        expect(page.includes("Subtotal")).toBe(page === last);
      }

      expect(pages.join().split(line.name)).toHaveLength(paper.lines.length + 1);
      if (paper.lines.length === 40) expect(pages).toHaveLength(2);
    },
  );

  it("has no page with the heads of the columns and no line under them", async () => {
    const name = `${line.name} `.repeat(14).trim();
    const files = Array.from({ length: 12 }, (_, index) =>
      paperFile(
        paperOf(1, { name, address: Array(index * 3 + 1).fill("Sample Road").join("\n") }),
        none,
      ),
    );
    const pages = (await Promise.all(files)).map(pdfPages);

    // From all on one page to a page of its own for the line.
    expect(new Set(pages.map(({ length }) => length))).toEqual(new Set([1, 2]));
    for (const page of pages.flat()) {
      expect(page.includes("Price each")).toBe(page.includes(line.name));
    }
  });

  it("writes Chinese, and a letter that the Thai font has no shape for", async () => {
    const [page] = pdfPages(
      await paperFile(paperOf(1, { name: "减速电机 90 W", note: "≥ 灣" }), none),
    );

    for (const words of ["减速电机", "90 W", "≥", "灣"]) expect(page).toContain(words);
  });

  it("leaves out what a camera wrote in a picture", async () => {
    const segment = (marker: number, body: Buffer) =>
      Buffer.concat([Buffer.from([0xff, marker, 0, body.length + 2]), body]);
    const logo = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      segment(0xe1, Buffer.from("Secret place")),
      segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0])),
      segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
      Buffer.from("the picture"),
      // A restart in it and its end, each with padding before it.
      Buffer.from([0xff, 0xff, 0xd0]),
      Buffer.from("the rest of it"),
      Buffer.from([0xff, 0xff, 0xd9]),
      Buffer.from("Secret place"),
    ]);
    const file = Buffer.from(await paperFile(paperOf(1), { ...none, logo }));

    expect(file.includes("the picture")).toBe(true);
    expect(file.includes("the rest of it")).toBe(true);
    expect(file.includes("Secret place")).toBe(false);
  });
});

it("breaks a Thai line between words, and never inside a vowel or a tone mark", () => {
  const text = "เครื่องปิดผนึกกล่องอัตโนมัติพร้อมสายพานลำเลียงน้ำหนักเบาทำความสะอาดง่าย";
  const words = new Set(
    [...new Intl.Segmenter("th", { granularity: "word" }).segment(text)].map(
      ({ index }) => index,
    ),
  );

  for (const most of [12, 17, 25]) {
    const lines = linesOf(text, (part) => part.length <= most);
    let at = 0;

    expect(lines.join("")).toBe(text);
    for (const part of lines) {
      expect(words).toContain(at);
      at += part.length;
    }
  }

  // Narrower than any word, where only whole letters are left to go by.
  for (const part of linesOf(text, (part) => part.length <= 2)) {
    expect(part).not.toMatch(/^[\p{M}ะาำๅ]|[เแโใไ]$/u);
  }
});
