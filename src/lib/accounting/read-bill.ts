import { isCalendarDate } from "@/lib/calendar-date";
import { plainForms, withoutInvisibles } from "@/lib/item-list/lines";
import { readXml, type XmlElement } from "@/lib/papers/xml";
import { asMoney, type Money } from "@/lib/price-sheet/price-sheet";

import type { Unread } from "./bill-file";

/**
 * **What a supplier's bill says, by plain code** (ADR-0052). The XML of an e-Tax invoice names each
 * thing, so it is taken over as it was written. Nobody has looked at its signature: it was read and
 * not verified.
 *
 * Any other file is words on a page, and **no amount is taken from those**, whatever they say: a person
 * types it with the file beside them. Who sold and who bought is asked as well, since a page of words has
 * the numbers of both, and no order or heading that every bill keeps to.
 */

/** What was read, for a person to check. Blank is what the file did not say for sure. */
export type BillRead = {
  from: "etax" | "text";
  number: string;
  /** `yyyy-mm-dd`. */
  billedOn: string;
  dueOn: string;
  sellerName: string;
  sellerTaxNumber: string;
  /** Five digits, and `00000` is the head office. */
  sellerBranch: string;
  buyerName: string;
  buyerTaxNumber: string;
  /**
   * From a page of words: the tax number of the one supplier that the company knows and that stands in
   * it. Nobody is taken for the seller by that. A person is asked.
   */
  knownTaxNumber: string;
  /** This and the other amounts are from the XML of an e-Tax invoice, and blank for any other file. */
  beforeVat: Money | "";
  /** What the VAT was worked out on, which may be a part of the amount. */
  vatBase: Money | "";
  vat: Money | "";
  total: Money | "";
  taxInvoice: "full" | "short" | "none" | "";
  /** One of the company's own orders, found by its number. */
  orderNumber: string;
};

/** What the company knows, to hold the file against. */
export type BillContext = {
  /** Of every supplier, as they were typed. */
  supplierTaxNumbers: string[];
};

/** In a row a tab stands between what is set apart, as a name is from the heading beside it. */
export type BillSays = { rows: string[]; xml: string[] };

type Answer = { read: BillRead; unread: null } | { read: null; unread: Unread };

const nothingRead: BillRead = {
  from: "text", number: "", billedOn: "", dueOn: "", sellerName: "", sellerTaxNumber: "",
  sellerBranch: "", buyerName: "", buyerTaxNumber: "", knownTaxNumber: "", beforeVat: "", vatBase: "", vat: "", total: "",
  taxInvoice: "", orderNumber: "",
};
const unread = (reason: Unread) => ({ read: null, unread: reason }) as const;

export function readBill({ rows: written, xml }: BillSays, context: BillContext): Answer {
  const rows = written.map((row) =>
    row.split("\t").map((cell) => plainForms(withoutInvisibles(cell))).join("\t"),
  );
  const invoices = xml
    .map(readXml)
    .filter((root) => root !== null)
    .filter(({ name }) => name.endsWith("CrossIndustryInvoice"));
  // With two of them, nobody knows which one the paper is.
  const invoice = invoices.length === 1 ? invoices[0] : null;

  // The heading counts also where the XML says something else, since one of the two is wrong then.
  if (isHeadedNote(rows) || (invoice && isNote(invoice))) return unread("other_paper");

  const bill = invoice && etaxBillOf(invoice);

  return bill ? ofInvoice(invoice!, bill) : ofRows(rows, context);
}

/** Whether all that a bill is saved with was there. */
export const isWhole = (read: BillRead): boolean =>
  [read.number, read.billedOn, read.sellerName, read.beforeVat, read.total].every((each) => each !== "");

// ── The XML of an e-Tax invoice ─────────────────────────────────────────────────────

/**
 * The bills of ขมธอ. 3-2560 by their code: what the XML is called, and the papers that the name of this one
 * has to say, all of them and no other (8.3 and ข.2). An invoice by another standard is much the same inside
 * and is no e-Tax file.
 */
const etaxBills = {
  "380": { xml: "Invoice", papers: ["invoice"], taxInvoice: "none" },
  T01: { xml: "Receipt", papers: ["receipt"], taxInvoice: "none" },
  "388": { xml: "TaxInvoice", papers: ["full"], taxInvoice: "full" },
  T02: { xml: "TaxInvoice", papers: ["full", "invoice"], taxInvoice: "full" },
  T03: { xml: "TaxInvoice", papers: ["full", "receipt"], taxInvoice: "full" },
  T04: { xml: "TaxInvoice", papers: ["full", "delivery"], taxInvoice: "full" },
  T05: { xml: "AbbreviatedTaxInvoice", papers: ["short"], taxInvoice: "short" },
  T06: { xml: "AbbreviatedTaxInvoice", papers: ["short", "receipt"], taxInvoice: "short" },
} as const;
type EtaxBill = (typeof etaxBills)[keyof typeof etaxBills];

/** Their names there. One that has another inside it comes before that one. */
const paperNames = [
  ["short", "ใบกำกับภาษีอย่างย่อ|abbreviatedtaxinvoice"],
  ["full", "ใบกำกับภาษี|taxinvoice"],
  ["receipt", "ใบรับ|ใบเสร็จรับเงิน|receipt"],
  ["delivery", "ใบส่งของ|deliveryorder"],
  ["invoice", "ใบแจ้งหนี้|invoice"],
  // Which copy it is, and not what.
  [null, "ต้นฉบับ|สำเนา|original|copy"],
] as const;

/** Notes that change another paper, and ask for nothing by themselves. Their codes are those of the UN too. */
const notes = {
  xml: ["DebitCreditNote", "CancellationNote"],
  codes: ["80", "81", "T07", "83", "84", "261", "262", "381", "383", "396"],
  name: "ใบลดหนี้|ใบเพิ่มหนี้|ใบแจ้งยกเลิก|creditnote|debitnote|cancellationnote",
  /** Why one is made. Other papers have reasons of their own. */
  purpose: /^(?:CDN|DBN)/,
};

/** What a file says in each place that it is. */
function saidOf(root: XmlElement) {
  const paper = childOf(root, "ExchangedDocument");

  return {
    xml: root.name.replace(/_CrossIndustryInvoice$/, ""),
    code: textOf(paper, "TypeCode"),
    name: squashed(plainForms(withoutInvisibles(textOf(paper, "Name")))),
    purpose: textOf(paper, "PurposeCode"),
  };
}

/** One of them is enough: a bill says it nowhere. */
function isNote(root: XmlElement): boolean {
  const { xml, code, name, purpose } = saidOf(root);

  return (
    notes.xml.includes(xml) ||
    notes.codes.includes(code) ||
    new RegExp(bare(notes.name)).test(name) ||
    notes.purpose.test(purpose)
  );
}

/** The one that all of it says. Null where two of them differ, which leaves it to a person. */
function etaxBillOf(root: XmlElement): EtaxBill | null {
  const { xml, code, name } = saidOf(root);
  const bill = Object.entries(etaxBills).find(([each]) => each === code)?.[1];
  const papers = papersIn(name);

  return bill?.xml === xml &&
    papers?.size === bill.papers.length &&
    bill.papers.every((paper) => papers.has(paper))
    ? bill
    : null;
}

/** The papers that a name is made up of, in any order. Null for one with any other word in it. */
function papersIn(name: string): Set<string> | null {
  const papers = new Set<string>();
  let rest = name;

  for (const [paper, names] of paperNames) {
    const without = rest.replace(new RegExp(bare(names), "g"), " ");

    if (paper !== null && without !== rest) papers.add(paper);
    rest = without;
  }

  return rest.trim() === "" ? papers : null;
}

function ofInvoice(root: XmlElement, { taxInvoice }: EtaxBill): Answer {
  const paper = childOf(root, "ExchangedDocument");
  const deal = childOf(root, "SupplyChainTradeTransaction");
  const agreed = childOf(deal, "TradeAgreement");
  const settled = childOf(deal, "TradeSettlement");
  const sums = childOf(settled, "MonetarySummation");
  const currency = textOf(settled, "InvoiceCurrencyCode");

  if (currency !== "" && currency !== "THB") return unread("other_currency");

  // The lines with VAT on them. One without is a part of the amount that has none.
  const taxes = childrenOf(settled, "ApplicableTradeTax").filter(
    (tax) => Number(textOf(tax, "CalculatedRate")) > 0,
  );
  const base = added(taxes.map((tax) => amountOf(tax, "BasisAmount")));
  const vat = added(taxes.map((tax) => amountOf(tax, "CalculatedAmount")));
  const total = amountOf(sums, "GrandTotalAmount");
  // The one of these that the VAT makes the total of is the amount before it.
  const before = ["TaxBasisTotalAmount", "LineTotalAmount"]
    .map((name) => amountOf(sums, name))
    .find((amount) => amount !== null && total !== null && amount + (vat ?? none) === total);
  const isBaht = currency === "THB";
  const addsUp =
    isBaht && !!before && (taxes.length === 0 || (vat !== null && base !== null && base <= before));
  const [seller, buyer] = ["SellerTradeParty", "BuyerTradeParty"].map((name) => partyOf(childOf(agreed, name)));

  return {
    unread: null,
    read: {
      ...nothingRead,
      from: "etax",
      number: short(textOf(paper, "ID"), 60),
      billedOn: dayOf(textOf(paper, "IssueDateTime")),
      dueOn: dayOf(textOf(childOf(settled, "SpecifiedTradePaymentTerms"), "DueDateDateTime")),
      sellerName: seller.name,
      sellerTaxNumber: seller.taxNumber,
      sellerBranch: seller.branch,
      buyerName: buyer.name,
      buyerTaxNumber: buyer.taxNumber,
      beforeVat: addsUp ? asMoney(before!) : "",
      vatBase: addsUp && base !== null ? asMoney(base) : "",
      vat: addsUp && vat !== null ? asMoney(vat) : "",
      total: isBaht && total !== null ? asMoney(total) : "",
      taxInvoice,
    },
  };
}

const none = BigInt(0);

const childrenOf = (element: XmlElement | null, name: string) =>
  element?.children.filter((child) => child.name.endsWith(name)) ?? [];
/** The only one of this name. With two, nobody knows which one holds. */
function childOf(element: XmlElement | null, name: string): XmlElement | null {
  const found = childrenOf(element, name);

  return found.length === 1 ? found[0] : null;
}

/** What the one of this name says. Blank where there are two that differ. */
function textOf(element: XmlElement | null, name: string): string {
  const said = new Set(
    element?.children
      .filter((child) => child.name === name)
      .map(({ text }) => text.replace(/\s+/g, " ").trim()),
  );

  return said.size === 1 ? [...said][0] : "";
}

/** In satang. Null for none, and for one that is finer than that. */
function amountOf(element: XmlElement | null, name: string): bigint | null {
  const found = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(textOf(element, name));

  return found && BigInt(found[1] + (found[2] ?? "").padEnd(2, "0"));
}

const added = (amounts: (bigint | null)[]): bigint | null =>
  amounts.length === 0 || amounts.includes(null)
    ? null
    : amounts.reduce<bigint>((sum, amount) => sum + amount!, none);

function partyOf(party: XmlElement | null) {
  const registered = textOf(childOf(party, "SpecifiedTaxRegistration"), "ID").replace(/\D/g, "");
  const taxNumber = registered.slice(0, 13);

  return {
    name: short(textOf(party, "Name"), 200),
    taxNumber: isTaxNumber(taxNumber) ? taxNumber : "",
    branch: registered.length === 18 ? registered.slice(13) : "",
  };
}

/** The day in Thailand, where a time with its own zone may say the day before. */
function dayOf(written: string): string {
  const withZone = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(written);
  const moment = withZone ? new Date(written).getTime() : Number.NaN;
  const day = Number.isNaN(moment)
    ? written.slice(0, 10)
    : new Date(moment + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return isCalendarDate(day) ? day : "";
}

const short = (text: string, length: number) =>
  text.length <= length ? withoutInvisibles(text).replace(/\p{Cc}/gu, "") : "";

// ── Words on a page ─────────────────────────────────────────────────────────────────

/** A page with any of these and no baht is a bill in other money. */
const otherMoney = /(?<![A-Z])(?:CNY|RMB|USD|EUR|JPY|HKD|SGD|GBP)(?![A-Z])|[$€¥£]|人民币|美元/i;
const baht = /(?<![A-Z])(?:THB|BAHT)(?![A-Z])|บาท|฿|泰铢/i;

/**
 * Thai without the marks over and under its letters, which a PDF may leave out or put elsewhere, and
 * everything else in small letters.
 */
const bare = (text: string) =>
  text.replaceAll("\u0E33", "\u0E32").replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, "").toLowerCase();

/** All the letters and digits alone, so that no dash, gap or new line hides a word. */
const squashed = (text: string) => bare(text).replace(/[^\p{L}\p{N}]+/gu, "");

const thaiNote = bare("ใบลดหนี้|ใบเพิ่มหนี้");
const aNote = new RegExp(`(?:credit|debit)note|${thaiNote}`);
/** The name of one paper, and beside it only which copy it is, its number and its day. */
const onlyItsName = new RegExp(
  `^(?:(?:credit|debit)note(?!s)|${thaiNote}|original|copy|no|number|date|${bare("ต้นฉบับ|สำเนา|เลขที่|วันที่")})+$`,
);

/**
 * Whether the page is headed as a credit or debit note, in one row or in two. The heading ends at the
 * first row with a price, and the price itself is not looked at.
 */
function isHeadedNote(rows: string[]): boolean {
  const first = rows.findIndex((row) => /(?<![\d.])[\d,]+\.\d{2}(?![\d.])/.test(row));
  const over = first < 0 ? rows : rows.slice(0, first);

  return over
    .flatMap((row, index) => [row, ...row.split("\t"), `${row} ${over[index + 1] ?? ""}`])
    .map((head) => squashed(head.replace(/\S*\d\S*/g, " ")))
    .some((head) => aNote.test(head) && onlyItsName.test(head));
}

function ofRows(rows: string[], { supplierTaxNumbers }: BillContext): Answer {
  if (rows.some((row) => otherMoney.test(row)) && !rows.some((row) => baht.test(row))) {
    return unread("other_currency");
  }

  const suppliers = new Set(supplierTaxNumbers.map(digitsOf));
  const known = taxNumbersIn(rows).filter((number) => suppliers.has(number));

  return known.length === 1
    ? { read: { ...nothingRead, knownTaxNumber: known[0] }, unread: null }
    : unread("nothing_certain");
}

const digitsOf = (number: string) => number.replace(/\D/g, "");

/** For whether two names are written the same, however a file spaces them and where it puts its dots. */
export const nameKey = (name: string) =>
  plainForms(withoutInvisibles(name)).normalize("NFKC").toLowerCase().replace(/[\s.,]+/g, "");

/** Thirteen digits of which the last follows from the others. */
export function isTaxNumber(number: string): boolean {
  if (!/^\d{13}$/.test(number)) return false;

  const digits = Array.from(number, Number);
  const sum = digits.slice(0, 12).reduce((all, digit, index) => all + digit * (13 - index), 0);

  return (11 - (sum % 11)) % 10 === digits[12];
}

const taxNumbersIn = (rows: string[]): string[] => [
  ...new Set(
    rows
      .flatMap((row) => row.match(/(?<![\d.,-])\d(?:[ -]?\d){12}(?![ -]?\d)/g) ?? [])
      .map(digitsOf)
      .filter(isTaxNumber),
  ),
];

// ── The order it is for ─────────────────────────────────────────────────────────────

/** The one of these orders whose number stands in the file as it is, or blank. */
export function orderNamed({ rows, xml }: BillSays, orders: string[]): string {
  const said = [...rows, ...xml].map((row) => plainForms(withoutInvisibles(row)));
  const named = orders.filter((number) => {
    const exactly = new RegExp(`(?<![\\w-])${number.replace(/[^\w]/g, "\\$&")}(?![\\w-])`, "i");

    return said.some((row) => exactly.test(row));
  });

  return named.length === 1 ? named[0] : "";
}
