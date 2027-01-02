import type { Money } from "@/lib/price-sheet/price-sheet";
import { paperFigures, type VatChoice } from "@/lib/papers/figures";
import {
  paperDate,
  paperMoney,
  paperWords,
  type Paper,
  type PaperCompany,
  type PaperParty,
} from "@/lib/papers/paper";

/** What a quotation says that its Owner does not type on it. */
export type QuotationSays = {
  seller: string;
  client: PaperParty;
  company: PaperCompany;
  lines: {
    name: string;
    offeredInstead: string | null;
    quantity: number;
    unit: string;
    unitPrice: number;
  }[];
};

/** What its Owner types. */
export type QuotationTerms = {
  discount: Money;
  /** `yyyy-mm-dd`. */
  goodUntil: string;
  note: string;
  vat: VatChoice;
};

/** Null when the discount is larger than what there is to take it off. */
export function quotationPaper(
  says: QuotationSays,
  terms: QuotationTerms,
  head: {
    number: string | null;
    date: string;
    currency: string;
    vatRate: number;
  },
  sample = false,
): Paper | null {
  const figures = paperFigures(says.lines, { ...terms, vatRate: head.vatRate });

  if (figures === null) return null;

  return {
    title: { th: "ใบเสนอราคา", en: "Quotation" },
    number: head.number,
    facts: [
      { label: paperWords.date, value: paperDate(head.date) },
      {
        label: { th: "ยืนราคาถึง", en: "Valid until" },
        value: paperDate(terms.goodUntil),
      },
      { label: { th: "ผู้ขาย", en: "Seller" }, value: says.seller },
    ],
    company: says.company,
    to: { ...says.client, label: { th: "ลูกค้า", en: "Client" } },
    ...paperMoney(says.lines, figures, {
      currency: head.currency,
      vat: terms.vat,
      vatRate: head.vatRate,
    }),
    note: terms.note,
    signers: [
      {
        onBehalfOf: says.client.name,
        role: { th: "ผู้สั่งซื้อสินค้า", en: "Ordered by" },
      },
      {
        onBehalfOf: says.company.nameTh || says.company.nameEn,
        role: { th: "ผู้อนุมัติ", en: "Approved by" },
      },
    ],
    sample,
  };
}
