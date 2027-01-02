import { branchIn, companyIn } from "@/lib/invoices/paper";
import { bahtWords } from "@/lib/papers/baht-words";
import { groupedMoney } from "@/lib/papers/figures";
import {
  paperDate,
  paperWords,
  type Paper,
  type PaperCompany,
  type PaperParty,
  type Words,
} from "@/lib/papers/paper";
import type { Money } from "@/lib/price-sheet/price-sheet";

import { less, sumOf, type PaidPart } from "./money-in";

/**
 * **What is still to be decided of a receipt**, each in one place (ADR-0051). One more, that the
 * count starts again each year, is `receipt_series_key` in the database.
 */
const undecided = {
  /** Who signs it. One person, and on nobody else's behalf. */
  signer: { th: "ผู้รับเงิน", en: "Collector" },
  /** How it was paid: what the page asks for is what came into the bank. */
  paidBy: { th: "โอนเงิน", en: "Transfer" },
} satisfies Record<string, Words>;

/** What a receipt says. Frozen when it is made, and what the page shows before that. */
export type ReceiptSays = {
  receivedOn: string;
  /** The money and the tax held back together, and how much of it was held back. */
  amount: Money;
  withheld: Money;
  /** Only when each invoice is paid whole. */
  vat: { before: Money; amount: Money; rate: number | null } | null;
  lines: { number: string; invoicedOn: string; amount: Money }[];
  client: PaperParty;
  company: PaperCompany;
};

/** What a receipt of this payment would say, as `save_payment` freezes it. */
export function receiptOf(
  parts: PaidPart[],
  {
    receivedOn,
    withheld,
    client,
    company,
  }: Pick<ReceiptSays, "receivedOn" | "withheld" | "client" | "company">,
): ReceiptSays {
  const inOrder = [...parts].sort(
    ({ invoice: a }, { invoice: b }) =>
      a.invoicedOn.localeCompare(b.invoicedOn) ||
      a.number.toLowerCase().localeCompare(b.number.toLowerCase()),
  );
  const amount = sumOf(parts.map((part) => part.amount));
  const before = sumOf(parts.map(({ invoice }) => invoice.beforeVat));
  const rates = new Set(parts.map(({ invoice }) => invoice.vatRate));
  const isWhole = parts.every(({ invoice, amount }) => amount === invoice.total);

  return {
    receivedOn,
    amount,
    withheld,
    vat: isWhole
      ? { before, amount: less(amount, before), rate: rates.size === 1 ? [...rates][0] : null }
      : null,
    lines: inOrder.map(({ invoice, amount }) => ({
      number: invoice.number,
      invoicedOn: invoice.invoicedOn,
      amount,
    })),
    client,
    company,
  };
}

/** The paper the client gets, as an original and a copy. Thai, with the English beside it. */
export function receiptPaper(
  says: ReceiptSays,
  number: string | null,
  { isCancelled = false }: { isCancelled?: boolean } = {},
): Paper {
  const { vat, withheld } = says;

  return {
    title: { th: "ใบเสร็จรับเงิน", en: "Receipt" },
    copies: [
      { th: "ต้นฉบับ", en: "Original" },
      { th: "สำเนา", en: "Copy" },
    ],
    words: receiptWords,
    number,
    facts: [
      { label: paperWords.date, value: says.receivedOn === "" ? "–" : paperDate(says.receivedOn) },
      {
        label: { th: "รับเงินโดย", en: "Paid by" },
        value: `${undecided.paidBy.th} / ${undecided.paidBy.en}`,
      },
    ],
    company: companyIn("th", says.company),
    to: {
      ...says.client,
      branch: branchIn("th", says.client.branch),
      label: { th: "ลูกค้า", en: "Customer" },
    },
    lists: "invoices",
    lines: says.lines.map((line, index) => ({
      number: index + 1,
      name: line.number,
      instead: null,
      quantity: "",
      unit: paperDate(line.invoicedOn),
      price: "",
      amount: groupedMoney(line.amount),
    })),
    totals:
      vat === null || vat.rate === 0
        ? []
        : [
            { label: { th: "มูลค่าก่อนภาษี", en: "Before VAT" }, amount: groupedMoney(vat.before) },
            {
              label: {
                th: `ภาษีมูลค่าเพิ่ม${vat.rate === null ? "" : ` ${vat.rate / 100}%`}`,
                en: "VAT",
              },
              amount: groupedMoney(vat.amount),
            },
          ],
    total: { label: { th: "รับเงินทั้งสิ้น", en: "" }, amount: `${groupedMoney(says.amount)} บาท` },
    ...(withheld === "0.00"
      ? {}
      : {
          madeOf: [
            {
              label: { th: "หักภาษี ณ ที่จ่าย", en: "Tax held back" },
              amount: groupedMoney(withheld),
            },
            {
              label: { th: "เงินเข้าบัญชี", en: "Transferred" },
              amount: groupedMoney(less(says.amount, withheld)),
            },
          ],
        }),
    inWords: bahtWords(says.amount),
    note: "",
    signers: [{ role: undecided.signer, onBehalfOf: "" }],
    ...(isCancelled ? { across: { th: "ยกเลิก", en: "CANCELLED" } } : {}),
    sample: false,
  };
}

const receiptWords = {
  ...paperWords,
  line: { th: "ลำดับ", en: "No." },
  item: { th: "ชำระค่าใบกำกับภาษี", en: "Payment for tax invoice" },
  unit: { th: "วันที่ใบ", en: "Invoice date" },
  amount: { th: "จำนวนเงิน", en: "Amount" },
};
