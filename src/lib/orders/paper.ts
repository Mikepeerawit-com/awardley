import { plainForms } from "@/lib/item-list/lines";
import { paperFigures, parseMoney, type PaperFigures, type VatChoice } from "@/lib/papers/figures";
import {
  paperDate,
  paperMoney,
  paperWords,
  type Paper,
  type PaperCompany,
  type PaperParty,
} from "@/lib/papers/paper";

/** Who a Purchase Order is from and to. */
export type OrderSays = {
  buyer: string;
  supplier: PaperParty;
  company: PaperCompany;
};

export type OrderLine = {
  /** Null once the Item it was made from is deleted. */
  itemId: string | null;
  /** What the supplier offered, which is not always what the client asked for. */
  name: string;
  unit: string;
  /** What the client asked for, where the supplier's price is for another unit. */
  asked: { quantity: number; unit: string } | null;
  offered: number;
  /** In `unit`. Null until it is typed, where the client's is a count of something else. */
  quantity: number | null;
  unitPrice: number;
};

/** What its Owner types, beside the lines. */
export type OrderTerms = {
  /** `yyyy-mm-dd`, or blank. */
  deliverBy: string;
  supplierReference: string;
  note: string;
  deliveryPlace: string;
  vat: VatChoice;
};

type OrderedLine = Pick<OrderLine, "name" | "unit" | "unitPrice"> & { quantity: number };

/** Every line says how many. One in another unit than the client's does not, until it is typed. */
export function isFilledIn<T extends { quantity: number | null }>(
  lines: T[],
): lines is (T & { quantity: number })[] {
  return lines.every(({ quantity }) => quantity !== null);
}

/** An order has no discount: a lower price is typed on its line. */
export function orderFigures(
  lines: Pick<OrderedLine, "quantity" | "unitPrice">[],
  { vat, vatRate }: { vat: VatChoice; vatRate: number },
): PaperFigures {
  return paperFigures(lines, { discount: "0.00", vat, vatRate })!;
}

/**
 * The paper the supplier gets. Nothing of the client or the request is handed in, and each
 * field is named, so neither can end up on it.
 */
export function orderPaper(
  says: OrderSays,
  lines: OrderedLine[],
  terms: OrderTerms,
  head: { number: string | null; date: string; currency: string; vatRate: number },
  sample = false,
): Paper {
  const place = terms.deliveryPlace.trim();

  return {
    title: { th: "ใบสั่งซื้อ", en: "Purchase order" },
    number: head.number,
    facts: [
      { label: paperWords.date, value: paperDate(head.date) },
      ...(terms.deliverBy === ""
        ? []
        : [{ label: { th: "ส่งภายใน", en: "Deliver by" }, value: paperDate(terms.deliverBy) }]),
      { label: { th: "ผู้สั่งซื้อ", en: "Buyer" }, value: says.buyer },
      ...(terms.supplierReference.trim() === ""
        ? []
        : [{ label: { th: "อ้างอิง", en: "Your ref." }, value: terms.supplierReference.trim() }]),
    ],
    company: says.company,
    to: { ...says.supplier, label: { th: "ผู้จำหน่าย", en: "Supplier" } },
    ...paperMoney(
      lines.map(({ name, unit, quantity, unitPrice }) => ({
        name, unit, quantity, unitPrice, offeredInstead: null,
      })),
      orderFigures(lines, { vat: terms.vat, vatRate: head.vatRate }),
      { currency: head.currency, vat: terms.vat, vatRate: head.vatRate },
    ),
    note: [place === "" ? "" : `ส่งที่ / Deliver to: ${place}`, terms.note]
      .filter((part) => part !== "")
      .join("\n"),
    signers: [
      { onBehalfOf: says.supplier.name, role: { th: "ผู้ขาย", en: "Seller" } },
      {
        onBehalfOf: says.company.nameTh || says.company.nameEn,
        role: { th: "ผู้อนุมัติ", en: "Approved by" },
      },
    ],
    sample,
  };
}

/** What was typed as a price each, or null where it is blank or not one. Nothing is a price. */
export function parseOrderPrice(typed: string): number | null {
  const money = typed.trim() === "" ? null : parseMoney(typed, 4);

  // `numeric(14,4)` holds ten digits before the point.
  return money === null || Number(money) >= 10 ** 10 ? null : Number(money);
}

/** Whether words for the supplier hold one of the client's names, however it is spaced or cased. */
export function namesTheClient(words: string, names: string[]): boolean {
  const plain = (text: string) =>
    plainForms(text).toLowerCase().replaceAll(/\s+/g, " ").trim();
  const said = plain(words);

  return names.map(plain).some((name) => name !== "" && said.includes(name));
}
