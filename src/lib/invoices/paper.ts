import { bahtWordsInEnglish } from "@/lib/papers/baht-words";
import { groupedMoney, paperFigures, type PaperFigures } from "@/lib/papers/figures";
import {
  paperDate,
  paperMoney,
  paperWords,
  type Paper,
  type PaperCompany,
  type PaperParty,
  type Words,
} from "@/lib/papers/paper";

import { unitInEnglish } from "./units";

/**
 * **What is still to be decided**, each in one place (ADR-0049). Two more are in the database: that
 * the count starts again each month is `invoice_series_key`, and which details an invoice cannot go
 * without is `missing_on_tax_invoice`.
 */
const undecided = {
  /** What an invoice with 0% VAT says of it, under the totals. */
  zeroRate: { th: "", en: "" },
  /** A line of words that every one of these papers carries. */
  onEveryPaper: { th: "", en: "" },
  /** The invoice has the date of the delivery: one box on the screen, and one date on the paper. */
  date: { th: "วันที่", en: "Date" },
  /** One of several sheets has the whole head, its place, and that another follows it. */
  sheet: { th: "แผ่นที่", en: "page" },
  goesOn: { th: "มีต่อแผ่นถัดไป", en: "Continued on the next page" },
} satisfies Record<string, Words>;

/** Whether the client's own names stand under the items until somebody takes them off. */
export const withPoNamesAtFirst = true;

/** Who a tax invoice is from and to, what it is for and where it is paid. */
export type InvoiceSays = {
  poNumber: string;
  vatRate: number;
  client: PaperParty;
  company: PaperCompany;
  bankTh: string;
  bankEn: string;
};

export type InvoiceLine = {
  /** The client's own number for it. */
  label: string;
  /** Where it stands on the PO, for one without a number. */
  place: number;
  poName: string;
  nameTh: string;
  nameEn: string;
  unit: string;
  unitPrice: number;
  /** On this invoice. */
  quantity: number;
};

export type InvoiceLanguage = "th" | "en";

export type InvoiceTerms = {
  /** `yyyy-mm-dd`. */
  invoicedOn: string;
  /** `yyyy-mm-dd`, or blank while nobody has said. */
  dueOn: string;
  language: InvoiceLanguage;
  withPoNames: boolean;
};

/** VAT once, on the subtotal. */
export function invoiceFigures(
  lines: Pick<InvoiceLine, "quantity" | "unitPrice">[],
  vatRate: number,
): PaperFigures {
  return paperFigures(lines, { discount: "0.00", vat: "before", vatRate })!;
}

/**
 * The paper the client gets: one paper with three titles, once as the original and once as the
 * copy. In Thai with the English small beside it, or all in English. In baht.
 *
 * Each field is named and none is of a supplier, a cost or a client request.
 */
export function invoicePaper(
  says: InvoiceSays,
  lines: InvoiceLine[],
  terms: InvoiceTerms,
  number: string | null,
  sample = false,
): Paper {
  const isEnglish = terms.language === "en";
  /** In English alone, or Thai first. */
  const say = (words: Words): Words => (isEnglish ? { th: words.en, en: "" } : words);
  const delivered = lines.filter(({ quantity }) => quantity > 0);
  const figures = invoiceFigures(delivered, says.vatRate);
  const money = paperMoney(
    delivered.map((line) => ({
      name: isEnglish ? line.nameEn : line.nameTh,
      unit: isEnglish ? unitInEnglish(line.unit) : line.unit,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      offeredInstead: null,
    })),
    figures,
    { currency: "THB", vat: "before", vatRate: says.vatRate },
  );
  const company = companyIn(terms.language, says.company);
  const bank = isEnglish ? says.bankEn : says.bankTh || says.bankEn;
  const signer = (th: string, en: string, onBehalfOf = "") => ({ role: say({ th, en }), onBehalfOf });

  return {
    title: say({
      th: "ใบส่งของ / ใบแจ้งหนี้ / ใบกำกับภาษี",
      // On its own it is large, and takes two lines.
      en: `Delivery order / Invoice /${isEnglish ? "\n" : " "}Tax invoice`,
    }),
    copies: [say({ th: "ต้นฉบับ", en: "Original" }), say({ th: "สำเนา", en: "Copy" })],
    goesOn: say(undecided.goesOn),
    words: isEnglish ? englishWords : thaiWords,
    number,
    facts: [
      { label: say(undecided.date), value: paperDate(terms.invoicedOn) },
      { label: say({ th: "เลขที่ PO", en: "PO no." }), value: says.poNumber },
      {
        label: say({ th: "ครบกำหนดชำระ", en: "Due" }),
        value: terms.dueOn === "" ? "–" : paperDate(terms.dueOn),
      },
    ],
    company,
    to: {
      name: says.client.name,
      address: says.client.address,
      taxNumber: says.client.taxNumber,
      branch: branchIn(terms.language, says.client.branch),
      label: say({ th: "ลูกค้า", en: "Customer" }),
    },
    lines: money.lines.map((line, index) => ({
      ...line,
      // Of the PO and not of this paper, which may have only some of them.
      number: delivered[index].label || delivered[index].place,
      theirs: terms.withPoNames ? delivered[index].poName : "",
    })),
    totals: money.totals.map(({ label, amount }) => ({
      amount,
      label: !isEnglish
        ? label
        : { th: label.en === "VAT" ? `VAT ${says.vatRate / 100}%` : label.en, en: "" },
    })),
    total: isEnglish
      ? { label: say(paperWords.total), amount: `${groupedMoney(figures.total)} THB` }
      : { ...money.total, label: { ...money.total.label, en: "" } },
    inWords: isEnglish ? bahtWordsInEnglish(figures.total) : money.inWords,
    note: [says.vatRate === 0 ? undecided.zeroRate : null, undecided.onEveryPaper]
      .map((words) => (words === null ? "" : say(words).th))
      .filter((words) => words !== "")
      .join("\n"),
    ...(bank === ""
      ? {}
      : { payTo: { label: say({ th: "ชำระเงินโดยโอนเข้าบัญชี", en: "Pay by transfer to" }), text: bank } }),
    signers: [
      signer("ผู้รับสินค้า", "Received by"),
      signer("ผู้ส่งสินค้า", "Delivered by"),
      signer("ผู้มีอำนาจลงนาม", "Authorised by", company.nameTh || company.nameEn),
    ],
    sample,
  };
}

/** The company in one language. What is missing in Thai is said in English, and not the other way. */
export function companyIn(language: InvoiceLanguage, company: PaperCompany): PaperCompany {
  const isEnglish = language === "en";

  return {
    nameTh: isEnglish ? "" : company.nameTh,
    nameEn: isEnglish || company.nameTh === "" ? company.nameEn : "",
    addressTh: isEnglish ? "" : company.addressTh,
    addressEn: isEnglish || company.addressTh === "" ? company.addressEn : "",
    taxNumber: company.taxNumber,
    branch: branchIn(language, company.branch),
  };
}

const headOffice = /^(สำนักงานใหญ่|สนญ\.?|head ?office|总部|总公司)$/i;
const branchNumber = /^(?:สาขา(?:ที่)?|branch(?: no\.?)?)\s*(\d+)$/i;

/** The two ways a branch is written, in the language of the paper. Any other stays as it is. */
export function branchIn(language: InvoiceLanguage, branch: string): string {
  const written = branch.trim();
  const number = branchNumber.exec(written)?.[1];

  if (headOffice.test(written)) return language === "en" ? "Head office" : "สำนักงานใหญ่";
  if (number !== undefined) return language === "en" ? `Branch ${number}` : `สาขาที่ ${number}`;

  return written;
}

const thaiWords = {
  ...paperWords,
  line: { th: "ลำดับ", en: "PO line" },
  amount: { th: "จำนวนเงิน", en: "Amount" },
  page: { th: undecided.sheet.th, en: "" },
};

const englishWords = {
  ...(Object.fromEntries(
    Object.entries(thaiWords).map(([name, { en }]) => [name, { th: en, en: "" }]),
  ) as typeof paperWords),
  onBehalfOf: { th: "For", en: "" },
  page: { th: undecided.sheet.en, en: "" },
  sample: { th: "SAMPLE", en: "" },
};
