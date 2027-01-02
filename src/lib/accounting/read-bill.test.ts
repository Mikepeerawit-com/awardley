import { describe, expect, it } from "vitest";

import { billWords, etaxPdf, etaxXml, sampleBuyer, sampleSeller, somebodyElse, textPdf } from "@/test/sample-bill";
import { jumbledPdf } from "@/test/sample-po";
import { row, workbook } from "@/test/workbook";

import { openBill } from "./open-bill";
import { isWhole, orderNamed, readBill, type BillContext, type BillSays } from "./read-bill";

/** What a supplier's file is taken to say, and what is left for a person (ADR-0052). */

const context: BillContext = { supplierTaxNumbers: ["0-0000-00000-01-9"] };

async function read(file: Uint8Array | Promise<Uint8Array>, more: Partial<BillContext> = {}) {
  const opened = await openBill(await file);

  return "unread" in opened ? { read: null, unread: opened.unread } : readBill(opened.says, { ...context, ...more });
}
const ofXml = (xml: string) => readBill({ rows: [], xml: [xml] }, context);

describe("an e-Tax PDF", () => {
  it("is read whole from the XML inside it", async () => {
    const answer = await read(etaxPdf());

    expect(answer).toEqual({
      unread: null,
      read: {
        from: "etax", number: "RB-2612/0091", billedOn: "2026-12-20", dueOn: "2027-01-19",
        sellerName: sampleSeller.name, sellerTaxNumber: sampleSeller.taxNumber, sellerBranch: "00000", knownTaxNumber: "",
        buyerName: sampleBuyer.name, buyerTaxNumber: sampleBuyer.taxNumber,
        beforeVat: "6460.00", vatBase: "6460.00", vat: "452.20", total: "6912.20", taxInvoice: "full", orderNumber: "",
      },
    });
    expect(isWhole(answer.read!)).toBe(true);
  });

  it("gives the VAT base of a part of the amount, from its tax line", () => {
    expect(ofXml(etaxXml({ base: "1000.00", vat: "70.00", before: "1500.00", total: "1570.00" })).read).toMatchObject({
      beforeVat: "1500.00", vatBase: "1000.00", vat: "70.00", total: "1570.00",
    });
  });

  it("says whom it was made out to, also when that is somebody else", () => {
    expect(ofXml(etaxXml({ buyer: somebodyElse })).read).toMatchObject({
      buyerName: somebodyElse.name, buyerTaxNumber: somebodyElse.taxNumber,
    });
  });

  it("leaves out amounts that do not add up, and is no bill as a credit note or in other money", () => {
    expect(ofXml(etaxXml({ total: "6912.21" })).read).toMatchObject({ beforeVat: "", vatBase: "", vat: "", total: "6912.21" });
    expect(ofXml(etaxXml({ code: "81" }))).toEqual({ read: null, unread: "other_paper" });
    expect(ofXml(etaxXml({ currency: "USD" }))).toEqual({ read: null, unread: "other_currency" });
    // Late on the 19th in London is the 20th here.
    expect(ofXml(etaxXml({ day: "2026-12-19T18:00:00Z" })).read).toMatchObject({ billedOn: "2026-12-20" });
  });

  it("is one of the papers of the e-Tax standard, and not a note or the invoice of another one", () => {
    const named = (root: string, code: string, name?: string, purpose?: string) =>
      ofXml(etaxXml({ root: `${root}CrossIndustryInvoice`, code, name, purpose }));

    for (const [root, code, name, taxInvoice] of [
      ["Invoice_", "380", "ใบแจ้งหนี้", "none"], ["Receipt_", "T01", "ใบเสร็จรับเงิน", "none"],
      ["TaxInvoice_", "388", "Tax Invoice", "full"], ["TaxInvoice_", "T02", "ใบแจ้งหนี้/ใบกำกับภาษี", "full"],
      ["TaxInvoice_", "T03", "ต้นฉบับ ใบเสร็จรับเงิน / ใบกํากับภาษี", "full"], ["TaxInvoice_", "T03", "ใบกำกับภาษี/ใบเสร็จรับเงิน", "full"],
      ["TaxInvoice_", "T04", "Delivery order/ Tax Invoice", "full"],
      ["AbbreviatedTaxInvoice_", "T05", "ใบกำกับภาษีอย่างย่อ", "short"], ["AbbreviatedTaxInvoice_", "T06", "Receipt/Abbreviated Tax Invoice", "short"],
    ]) {
      expect(named(root, code, name).read, name).toMatchObject({ total: "6912.20", taxInvoice });
    }
    for (const [root, code] of [
      ["", "381"], ["", "383"], ["TaxInvoice_", "381"], ["DebitCreditNote_", "388"], ["CancellationNote_", ""],
    ]) {
      expect(named(root, code), `${root} ${code}`).toEqual({ read: null, unread: "other_paper" });
    }
    for (const [root, code] of [["", "380"], ["", "388"], ["TaxInvoice_", ""], ["TaxInvoice_", "999"]]) {
      expect(named(root, code), `${root} ${code}`).toEqual({ read: null, unread: "nothing_certain" });
    }
    // One of the things in it that say what it is says that it is a note.
    for (const [name, purpose] of [
      ["ใบลดหนี้"], ["ใบเพิ่มหนี้/ใบกำกับภาษี"], ["Credit Note"], ["ใบแจ้งยกเลิก"], ["Cancellation note"], ["ใบกำกับภาษี", "CDNS03"], ["ใบกำกับภาษี", "DBNG01"],
    ]) {
      expect(named("TaxInvoice_", "388", name, purpose), `${name} ${purpose}`).toEqual({ read: null, unread: "other_paper" });
    }
    // They name two bills, or one that the standard does not have.
    for (const [root, code, name] of [
      ["AbbreviatedTaxInvoice_", "388", "ใบกำกับภาษี"], ["AbbreviatedTaxInvoice_", "388", "ใบกำกับภาษีอย่างย่อ"], ["TaxInvoice_", "T05", "ใบกำกับภาษี"],
      ["TaxInvoice_", "388", "ใบกำกับภาษีอย่างย่อ"], ["TaxInvoice_", "388", "ใบเสร็จรับเงิน"], ["TaxInvoice_", "388", ""], ["TaxInvoice_", "388", "ใบเสนอราคา"],
      ["Receipt_", "T01", "ใบกำกับภาษี"], ["Invoice_", "380", "Proforma invoice"],
    ]) {
      expect(named(root, code, name), `${root} ${code} ${name}`).toEqual({ read: null, unread: "nothing_certain" });
    }
    expect(ofXml(etaxXml().replace(
      "<rsm:SupplyChainTradeTransaction>", "<rsm:ExchangedDocument><ram:TypeCode>81</ram:TypeCode></rsm:ExchangedDocument>$&",
    ))).toEqual({ read: null, unread: "nothing_certain" });
    // Its paper says something else than its XML, so one of them is wrong.
    expect(readBill({ rows: ["CREDIT NOTE", "Total 6,912.20"], xml: [etaxXml()] }, context)).toEqual({ read: null, unread: "other_paper" });
  });

  it("has the name that goes with its code, and with that of no other bill", () => {
    const bills = [
      ["Invoice", "380", "ใบแจ้งหนี้", "Invoice"], ["Receipt", "T01", "ใบรับ", "Receipt"], ["TaxInvoice", "388", "ใบกำกับภาษี", "Tax Invoice"],
      ["TaxInvoice", "T02", "ใบแจ้งหนี้/ใบกำกับภาษี", "Invoice/ Tax Invoice"], ["TaxInvoice", "T03", "ใบเสร็จรับเงิน/ใบกำกับภาษี", "Receipt/ Tax Invoice"],
      ["TaxInvoice", "T04", "ใบส่งของ/ใบกำกับภาษี", "Delivery order/ Tax Invoice"],
      ["AbbreviatedTaxInvoice", "T05", "ใบกำกับภาษีอย่างย่อ", "Abbreviated Tax Invoice"],
      ["AbbreviatedTaxInvoice", "T06", "ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ", "Receipt/Abbreviated Tax Invoice"],
    ];

    for (const [xml, code] of bills) {
      for (const [, other, ...names] of bills) {
        for (const name of names) {
          const { read } = ofXml(etaxXml({ root: `${xml}_CrossIndustryInvoice`, code, name }));

          expect(read?.total ?? null, `${code} ${name}`).toBe(code === other ? "6912.20" : null);
        }
      }
    }
  });

  it("is not read from XML that declares something, is not well formed or never ends", () => {
    const whole = etaxXml();
    const body = whole.slice(whole.indexOf("<rsm:TaxInvoice"));

    for (const xml of [
      `<!DOCTYPE x [<!ENTITY a "1">]>${body}`, body.replace("6912.20", "&a;"), body.replace("</ram:ID>", "</ram:Id>"),
      body.slice(0, -5), `${body}${body}`, "<a>".repeat(100) + "</a>".repeat(100), `<a>${"<b/>".repeat(20_001)}</a>`,
      `${body}${" ".repeat(2 * 1024 * 1024)}`,
    ]) {
      expect(ofXml(xml), xml.slice(0, 60)).toEqual({ read: null, unread: "nothing_certain" });
    }
  });
});

describe("the text of a PDF", () => {
  it("gives no amount, however well they add up, where the same bill as an e-Tax file gives all of them", async () => {
    const [{ read: words }, { read: etax }] = [await read(textPdf()), await read(etaxPdf())];

    // The supplier that the company knows stands in it, and the rest is asked.
    expect(words).toEqual({
      from: "text", number: "", billedOn: "", dueOn: "", sellerName: "", sellerTaxNumber: "", sellerBranch: "",
      buyerName: "", buyerTaxNumber: "", knownTaxNumber: sampleSeller.taxNumber,
      beforeVat: "", vatBase: "", vat: "", total: "", taxInvoice: "", orderNumber: "",
    });
    expect(isWhole(words!)).toBe(false);
    expect(etax).toMatchObject({ beforeVat: "6460.00", vatBase: "6460.00", vat: "452.20", total: "6912.20" });
  });

  it.each(["Please see our credit note CN-2612/0004", "Credit notes are issued only on return of goods."])(
    "is a bill where it only says %j",
    async (said) => {
      expect((await read(textPdf(said))).read).toMatchObject({ knownTaxNumber: sampleSeller.taxNumber });
    },
  );

  it.each([
    "Credit Note CN-2612/0004", "(Original) DEBIT NOTE", "ต้นฉบับใบลดหนี้ / Credit note", "ใบเพิ่มหนี้",
    "CREDIT-NOTE", "CREDIT\nNOTE", "Rayong Bolts\tCREDIT NOTE",
  ])(
    "is no bill when it is headed %j",
    (head) => {
      const rows = [...head.split("\n"), `${sampleSeller.name} ${sampleSeller.taxNumber}`, "Amount (THB) 1,000.00", "VAT 7% 70.00", "Total 1,070.00"];

      expect(readBill({ rows, xml: [] }, context)).toEqual({ read: null, unread: "other_paper" });
    },
  );

  it("takes no tax number whose last digit is wrong, and does not guess whose the others are", async () => {
    const words = (said: string) => jumbledPdf([["SAMPLE", 260, 20], [said, 40, 50]]);

    expect(await read(words("Tax ID 0000000000018"))).toEqual({ read: null, unread: "nothing_certain" });
    expect(await read(words(`Tax ID ${somebodyElse.taxNumber}`))).toEqual({ read: null, unread: "nothing_certain" });
    expect((await read(words(`Tax ID ${sampleSeller.taxNumber} To ${somebodyElse.taxNumber}`))).read).toMatchObject({
      sellerTaxNumber: "", buyerTaxNumber: "", knownTaxNumber: sampleSeller.taxNumber,
    });
    // The company may have sold to them, and its own number says so as little.
    expect((await read(words(`Seller ${sampleBuyer.taxNumber} Buyer ${sampleSeller.taxNumber}`))).read).toMatchObject({
      sellerTaxNumber: "", buyerTaxNumber: "", knownTaxNumber: sampleSeller.taxNumber,
    });
  });

  it("does not turn the company's own invoice to somebody else into a bill of theirs", () => {
    const rows = [
      `Seller ${sampleBuyer.nameEn} Tax ID ${sampleBuyer.taxNumber}`, `Buyer ${somebodyElse.name} Tax ID ${somebodyElse.taxNumber}`,
      "Amount (THB) 6,460.00", "VAT 7% 452.20", "Total 6,912.20",
    ];

    expect(readBill({ rows, xml: [] }, context)).toEqual({ read: null, unread: "nothing_certain" });
  });

  it("names the company's own order only where its number stands as it is", () => {
    const says = (row: string): BillSays => ({ rows: [row], xml: [] });
    const orders = ["PO-2700001", "PO-2700002"];

    expect(orderNamed(says("Your order po-2700001, thank you"), orders)).toBe("PO-2700001");
    for (const row of ["PO-27000011", "PO-2700001 PO-2700002", "2700001"]) expect(orderNamed(says(row), orders), row).toBe("");
  });
});

describe("a file that nothing is read from", () => {
  it("has a reason: a photo, a workbook, one that is damaged, one with a password, and one without words", async () => {
    const reason = async (file: Uint8Array | Promise<Uint8Array>) => (await read(file)).unread;

    expect(await reason(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("photo");
    expect(await reason(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("photo");
    // It may have several bills in it, so none of it is taken for one.
    const sheet = workbook([{ data: row(["Amount (THB)", 1000, "VAT 7%", 70, "Total", 1070]) }]);

    expect(await reason(sheet)).toBe("sheet");
    // The names inside it are the same in capitals.
    expect(await reason(Buffer.from(Buffer.from(sheet).toString("latin1").replaceAll("xl/workbook.xml", "xl/Workbook.xml"), "latin1"))).toBe("sheet");
    expect(await reason(new TextEncoder().encode("%PDF-1.4 and no more"))).toBe("damaged");
    expect(await reason(new TextEncoder().encode("<html>"))).toBe("damaged");
    expect(await reason(jumbledPdf(billWords(), { password: "sample" }))).toBe("locked");
    expect(await reason(jumbledPdf([]))).toBe("no_words");
  });
});
