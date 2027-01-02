import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { paperFile } from "@/lib/papers/file";
import { createServiceClient } from "@/lib/supabase/service-client";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import { cutting, invoiceOrg, issue, lineIds, savePo, type InvoiceOrg } from "@/test/invoice-org";
import { pdfPages } from "@/test/pdf-text";
import { secrets } from "@/test/quotation-org";

import { loadIssued } from "./load";
import { invoicePaper } from "./paper";

/** The file of an issued invoice, from the address that the page asks. */

const dot = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const jar = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("next/headers", () => ({ cookies: async () => jar.current }));

let its: InvoiceOrg;
let invoice: string;

beforeAll(async () => {
  its = await invoiceOrg();

  // For goods of a client request that has a supplier and costs.
  const po = (await savePo(its.owner, its.packaging, "8800001235", cutting, { tender_id: its.tenderId })).data.id;
  const lines = await lineIds(po);
  const issued = await issue(its.accountant, po, { [lines[0]]: 60, [lines[2]]: 8, [lines[3]]: 20 });

  expect(issued.data).toMatchObject({ answer: "issued" });
  invoice = issued.data.id;
});
afterAll(() => its?.clean());

async function download(store: SessionCookieStore, asked = "") {
  const { GET } = await import("@/app/(app)/tax-invoices/[invoiceId]/pdf/route");

  jar.current = store;

  return GET(new Request(`http://localhost/?${asked}`), {
    params: Promise.resolve({ invoiceId: invoice }),
  });
}

describe("the file of a tax invoice", () => {
  it("has the original and the copy, and nothing of a supplier, a cost or the request", async () => {
    const answer = await download(its.accountant);

    expect(answer.status).toBe(200);

    const pages = pdfPages(new Uint8Array(await answer.arrayBuffer()));
    const said = (text: string) => text.normalize("NFKC");

    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain(said("ต้นฉบับ / Original"));
    expect(pages[1]).toContain(said("สำเนา / Copy"));

    for (const page of pages) {
      for (const text of ["8800001235", "切割片", "37,600.00", "2,632.00", "40,232.00", "สี่หมื่นสองร้อยสามสิบสองบาทถ้วน", "แผ่นที่ 1/1"]) {
        expect(page).toContain(said(text));
      }
      for (const secret of [...secrets, "T-1012"]) expect(page).not.toContain(secret);
    }
  });

  it("keeps forty items over two pages, each an invoice by itself and the totals by the signatures", async () => {
    const { says, lines, terms } = (await loadIssued(invoice, its.accountant))!;
    const forty = Array.from({ length: 40 }, (_, index) => ({ ...lines[0], label: String(index + 1) }));
    const paper = invoicePaper(says, forty, { ...terms, language: "en", withPoNames: false }, "INV-2701009", true);
    const pages = pdfPages(await paperFile(paper, { logo: null, signature: null, stamp: null }));

    expect(pages.map((page) => /page \d\/\d/.exec(page)?.[0])).toEqual([
      "page 1/2", "page 2/2", "page 1/2", "page 2/2",
    ]);
    for (const [index, page] of pages.entries()) {
      // What the tax rules ask of every sheet, and that all but the last say another follows.
      for (const text of [
        index < 2 ? "Original" : "Copy", "Tax invoice", "INV-2701009", "12/01/2027", "Price each",
        "Sample Trading Co., Ltd.", "(Head office)", "99/1 Sample Road, Bangkok 10000", "0-0000-00000-00-0",
        "Customer", "Laem Chabang Packaging Co., Ltd.",
      ]) {
        expect(page).toContain(text);
      }
      expect(page.split("0-0000-00000-00-0")).toHaveLength(3);
      expect(page.includes("Continued on the next page")).toBe(index % 2 === 0);
    }
    expect(pages.map((page) => page.includes("Subtotal") && page.includes("Authorised by"))).toEqual([
      false, true, false, true,
    ]);
    expect(pages.map((page) => page.includes("Subtotal") || page.includes("Authorised by"))).toEqual([
      false, true, false, true,
    ]);
  });

  it.each([
    ["two addresses of fourteen lines", 14, "x", 1],
    // As long as they can be saved, in letters as wide as they are high.
    ["the longest names and addresses there can be", 5, "样", 90],
  ])("has its whole head on every sheet, also with a logo and %s", async (_, lines, letter, long) => {
    const { says, lines: items, terms } = (await loadIssued(invoice, its.accountant))!;
    const address = (whose: string) =>
      Array.from({ length: lines }, (_, row) => `${whose}${row + 1}. ${letter.repeat(long)}`).join("\n");
    const name = (whose: string) => `${whose} ${letter.repeat(long * 2)}`;
    const paper = invoicePaper(
      {
        ...says,
        company: { ...says.company, nameTh: name("Seller"), addressTh: address("S") },
        client: { ...says.client, name: name("Buyer"), address: address("B") },
      },
      Array.from({ length: 60 }, (_, index) => ({ ...items[0], label: String(index + 1) })),
      terms,
      "INV-2701009",
    );
    const pages = pdfPages(await paperFile(paper, { logo: dot, signature: null, stamp: null }));
    const each = pages.length / 2;

    expect(each).toBeGreaterThan(2);
    for (const [index, page] of pages.entries()) {
      for (const text of [
        index < each ? "Original" : "Copy", "Tax invoice", "INV-2701009", "12/01/2027", "Seller", "S1.",
        `S${lines}.`, "Buyer", "B1.", `B${lines}.`,
      ]) {
        expect(page, `${text} on ${index + 1}`).toContain(text);
      }
      expect(page.split("0-0000-00000-00-0")).toHaveLength(3);
      // The totals and the signatures are on the last one, and both of them.
      const isLast = (index + 1) % each === 0;

      expect([page.includes("Subtotal"), page.includes("Authorised by")]).toEqual([isLast, isLast]);
    }
  });

  it("has an Administrator's signature when they ask for it, and never for the accountant", async () => {
    const service = createServiceClient();
    const path = `${its.orgId}/signatures/${its.ownerId}/${crypto.randomUUID()}.png`;
    const put = await service.storage
      .from("papers")
      .upload(path, dot, { contentType: "image/png" });
    const signed = await service
      .from("signatures")
      .insert({ org_id: its.orgId, user_id: its.ownerId, storage_path: path });

    expect([put.error, signed.error]).toEqual([null, null]);

    try {
      const { signMark } = (await loadIssued(invoice, its.owner))!;
      const pictureOn = async (asked: string) =>
        Buffer.from(await (await download(its.owner, asked)).arrayBuffer()).includes("/Subtype /Image");

      expect(await pictureOn(`sign=${signMark}`)).toBe(true);
      expect(await pictureOn("")).toBe(false);

      const theirs = (await loadIssued(invoice, its.accountant))!;

      expect(theirs).toMatchObject({ maySign: false, pictures: { signature: null, stamp: null } });
      for (const mark of [signMark, theirs.signMark]) {
        expect((await download(its.accountant, `sign=${mark}`)).status).toBe(403);
      }
    } finally {
      await service.from("signatures").delete().eq("storage_path", path);
      await service.storage.from("papers").remove([path]);
    }
  });

  it("is there for nobody else", async () => {
    for (const store of [its.colleague, its.stranger]) {
      expect((await download(store)).status).toBe(404);
    }
  });
});
