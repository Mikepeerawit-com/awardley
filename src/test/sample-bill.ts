import { jumbledPdf, type Word } from "@/test/sample-po";

/**
 * Made-up bills of a made-up supplier to the made-up company, each marked as a sample. Their tax
 * numbers are nobody's: all zeros but for the last digits, which are right.
 */

export const sampleSeller = { name: "Rayong Bolts Co., Ltd.", taxNumber: "0000000000019" };
export const sampleBuyer = { name: "บริษัท ตัวอย่างการค้า จำกัด", nameEn: "Sample Trading Co., Ltd.", taxNumber: "0000000000001" };
/** Somebody else, whom a bill may be made out to by mistake. */
export const somebodyElse = { name: "บริษัท คนอื่น จำกัด", taxNumber: "0000000000108" };

type Said = {
  /** What the XML is called, and the paper in it. */
  root?: string; name?: string; purpose?: string; number?: string; day?: string; due?: string; buyer?: { name: string; taxNumber: string }; code?: string; currency?: string;
  base?: string; vat?: string; before?: string; total?: string;
};

/** What is inside an e-Tax invoice: 6,460.00 before VAT unless it says otherwise. */
export function etaxXml({
  root = "TaxInvoice_CrossIndustryInvoice", name = "ใบกำกับภาษี", purpose = "", number = "RB-2612/0091", day = "2026-12-20T00:00:00.0", due = "2027-01-19T00:00:00.0", buyer = sampleBuyer, code = "388",
  currency = "THB", base = "6460.00", vat = "452.20", before = "6460.00", total = "6912.20",
}: Said = {}): string {
  const party = (of: string, { name, taxNumber }: { name: string; taxNumber: string }) => `<ram:${of}TradeParty>
    <ram:Name>${name.replaceAll("&", "&amp;")}</ram:Name>
    <ram:SpecifiedTaxRegistration><ram:ID schemeID="TXID">${taxNumber}00000</ram:ID></ram:SpecifiedTaxRegistration>
  </ram:${of}TradeParty>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- SAMPLE -->
<rsm:${root} xmlns:rsm="urn:sample:rsm" xmlns:ram="urn:sample:ram">
  <rsm:ExchangedDocument>
    <ram:ID>${number}</ram:ID><ram:Name>${name}</ram:Name><ram:TypeCode>${code}</ram:TypeCode>
    <ram:IssueDateTime>${day}</ram:IssueDateTime><ram:PurposeCode>${purpose}</ram:PurposeCode>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>${party("Seller", sampleSeller)}${party("Buyer", buyer)}</ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode listID="ISO 4217 3A">${currency}</ram:InvoiceCurrencyCode>
      <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CalculatedRate>7</ram:CalculatedRate>
        <ram:BasisAmount>${base}</ram:BasisAmount><ram:CalculatedAmount>${vat}</ram:CalculatedAmount></ram:ApplicableTradeTax>
      <ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime>${due}</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${before}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${base}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount>${vat}</ram:TaxTotalAmount><ram:GrandTotalAmount>${total}</ram:GrandTotalAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:${root}>`;
}

/** The same bill in words, with the same amounts under them. */
export const billWords = (...more: string[]): Word[] => [
  ["SAMPLE", 260, 20, 16],
  ["Tax invoice RB-2612/0091 Date 20/12/2026", 40, 50],
  [`${sampleSeller.name} Tax ID 0-0000-00000-01-9`, 40, 70],
  [`To ${sampleBuyer.nameEn} Tax ID ${sampleBuyer.taxNumber}`, 40, 90],
  ...more.map((text, index): Word => [text, 40, 110 + index * 14]),
  ["Amount (THB)", 330, 260], ["6,460.00", 430, 260], ["VAT 7%", 330, 274], ["452.20", 430, 274],
  ["Total", 330, 288], ["6,912.20", 430, 288],
];

export const etaxPdf = (said: Said = {}) =>
  jumbledPdf(billWords(), { inside: [{ name: "sample.xml", text: etaxXml(said) }] });
export const textPdf = (...more: string[]) => jumbledPdf(billWords(...more));
