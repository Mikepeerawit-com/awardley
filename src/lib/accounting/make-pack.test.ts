import { createHash } from "node:crypto";

import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { drawnPapers } from "@/test/month-papers";

import { isTooBig, makePack, type PackLinks } from "./make-pack";
import type { MonthPapers } from "./month";
import { packedFiles } from "./pack-names";

/** What is in the pack of a month, and that one that is not whole is not made. */

const january = "2027-01-01";
const scan = (id: string) => `scan ${id}`;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const linksOf = (papers: MonthPapers): PackLinks =>
  Object.fromEntries(papers.purchases.flatMap(({ files }) => files).map(({ id }) => [
    id, { address: `https://files.example/${id}`, sha256: sha256(scan(id)), size: scan(id).length },
  ]));

/** What the app and its file store answer, but for what a test says. */
const answers = (other: Record<string, () => Response> = {}): typeof fetch => async (address) => {
  const at = String(address);

  return other[at]?.() ?? new Response(at.endsWith("/pdf") ? `%PDF-1.3 ${at}` : scan(at.split("/").at(-1)!));
};

async function opened(papers: MonthPapers, links = linksOf(papers)) {
  const pack = await makePack({ papers, month: january, links }, { get: answers() });

  if (!pack.ok) throw new Error(`without ${pack.missing.map(({ name }) => name).join(", ")}`);

  return { name: pack.name, files: unzipSync(new Uint8Array(await pack.file.arrayBuffer())) };
}

describe("the pack of a month", () => {
  it("has the list and every paper by its number, each as it is", async () => {
    const { name, files } = await opened(drawnPapers);

    expect(name).toBe("สิ้นเดือน 2027-01.zip");
    expect(Object.keys(files).sort()).toEqual([
      "BB-2701-015.pdf", "INV-2701005.pdf", "INV-2701007.pdf", "INV-2701008.pdf", "RC-0127.pdf", "TT-2701-0142.pdf",
      "รายการ 2027-01.xlsx",
    ]);
    expect(strFromU8(files["INV-2701007.pdf"]!)).toBe("%PDF-1.3 /tax-invoices/sale-2/pdf");
    expect(strFromU8(files["RC-0127.pdf"]!)).toBe(scan("bill-1-file"));
  });

  it("keeps two papers of one number, and gives each a name that Windows and the Mac can save", async () => {
    const [bill] = drawnPapers.purchases;
    const numbers = ["TT-1", "tt-1", "TT-1 (2)", "../RB/2701:0088 ", "CON", "aux.1", "บ.1/2027", "...", "x".repeat(300)];
    const papers: MonthPapers = {
      ...drawnPapers,
      sales: [
        { ...drawnPapers.sales[0]!, number: "TT-1" },
        { ...drawnPapers.sales[0]!, id: "off", state: "cancelled" },
        { ...drawnPapers.sales[0]!, id: "old", isImported: true },
      ],
      purchases: [
        ...numbers.map((number, index) => ({ ...bill!, id: `${index}`, number, files: [{ id: `file-${index}`, kind: "pdf" as const }] })),
        { ...bill!, id: "two", number: "TWO", files: [{ id: "two-a", kind: "jpg" }, { id: "two-b", kind: "jpg" }] },
        { ...bill!, id: "off", state: "cancelled" },
        { ...bill!, id: "later", state: "apart", why: "used_elsewhere", usedIn: "2027-02-01" },
      ],
    };

    expect(packedFiles(papers, january).map(({ name }) => name)).toEqual([
      "TT-1.pdf", "TT-1 (2).pdf", "tt-1 (3).pdf", "TT-1 (2) (2).pdf", "-RB-2701-0088.pdf", "_CON.pdf", "_aux.1.pdf",
      "บ.1-2027.pdf", "-.pdf", `${"x".repeat(60)}.pdf`, "TWO.jpg", "TWO (2).jpg",
    ]);
    // None was written over another on its way into the zip.
    expect(Object.keys((await opened(papers)).files)).toHaveLength(13);
  });

  it("is not made without one of its files, and says which that is", async () => {
    const links = linksOf(drawnPapers);
    const made = (get: typeof fetch, its = links) => makePack({ papers: drawnPapers, month: january, links: its }, { get });
    const without = async (pack: ReturnType<typeof makePack>) => {
      const answer = await pack;

      return answer.ok ? null : answer.missing.map(({ name, party }) => [name, party]);
    };

    expect(await without(made(answers({
      "https://files.example/bill-1-file": () => new Response("not there", { status: 404 }),
      // A page that asks to sign in, and a file that is not the one that was brought in.
      "/tax-invoices/sale-2/pdf": () => new Response("<!doctype html>"),
      "https://files.example/bill-4-file": () => new Response(strToU8("another")),
    })))).toEqual([
      ["INV-2701007.pdf", "Siam Lamp Works Co., Ltd."], ["RC-0127.pdf", "Rayong Clean Service"], ["TT-2701-0142.pdf", "Thana Tools"],
    ]);
    expect(await without(made(answers(), { ...links, "bill-2-file": { ...links["bill-2-file"]!, size: null } }))).toEqual([
      ["BB-2701-015.pdf", "Bangna Belts"],
    ]);

    let times = 0;

    // The connection went for a moment.
    expect(await without(made(answers({
      "/tax-invoices/sale-1/pdf": () => {
        if ((times += 1) === 1) throw new TypeError("no connection");

        return new Response("%PDF-1.3");
      },
    })))).toBeNull();
  });

  it("is refused before anything is fetched where it would be too big", () => {
    const files = packedFiles(drawnPapers, january);
    const links = linksOf(drawnPapers);

    expect(isTooBig(files, links)).toBeNull();
    expect(isTooBig(files, { ...links, "bill-1-file": { ...links["bill-1-file"]!, size: 501 * 1024 * 1024 } })).toEqual({ files: 6, megabytes: 502 });
  });

  it("stops where what comes is too big, our own PDFs with it", async () => {
    const asked: string[] = [];
    const big = new Uint8Array(700 * 1024).fill(32);

    big.set(strToU8("%PDF-"));

    const get: typeof fetch = async (address, init) => {
      asked.push(String(address));

      return String(address).endsWith("/pdf") ? new Response(big) : answers()(address, init);
    };
    const limit = { files: 10, megabytes: 1 };

    expect(await makePack({ papers: drawnPapers, month: january, links: linksOf(drawnPapers) }, { get, limit })).toEqual({
      ok: false, missing: [], tooBig: { files: 6, megabytes: 2 },
    });
    // The last ones are not fetched any more.
    expect(asked).not.toContain("https://files.example/bill-4-file");
  });

  it("is as big as the finished zip, with what that has of each file", async () => {
    const papers: MonthPapers = { ...drawnPapers, sales: drawnPapers.sales.slice(0, 1), purchases: [] };
    const megabyte = 1024 * 1024;
    const made = (bytes: number, megabytes = 1) => {
      const paper = new Uint8Array(bytes).fill(32);

      paper.set(strToU8("%PDF-"));

      return makePack({ papers, month: january, links: {} }, { get: async () => new Response(paper), limit: { files: 10, megabytes } });
    };
    const larger = await made(megabyte, 2);

    if (!larger.ok) throw new Error("it was not made");

    const beside = larger.file.size - megabyte;

    expect((await made(megabyte - beside)).ok).toBe(true);
    // The list and the PDF are still less than a megabyte, and the zip is not.
    expect(await made(megabyte - beside + 10)).toEqual({ ok: false, missing: [], tooBig: { files: 1, megabytes: 2 } });
  });
});
