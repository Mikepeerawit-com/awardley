import { bahtWords } from "./baht-words";
import { groupedMoney, type PaperFigures, type VatChoice } from "./figures";

/**
 * **A paper the company sends, finished**: every word and figure on it, in the order it is
 * read. The page beside the form and the file are both drawn from one of these and add nothing
 * of their own, so what its Owner looked at is what goes out.
 *
 * It leaves the organisation. There is no field here for a supplier, a cost, a Margin or a
 * colleague, and a paper is built by naming each field, never by spreading a row.
 */
export type Paper = {
  title: Words;
  /** Which copies there are of it, as each says over its title. A file has them all, in order. */
  copies?: Words[];
  /**
   * On every sheet but the last, where each has to say by itself what it is and who it is from
   * and to. Such a paper has all of its head on each.
   */
  goesOn?: Words;
  /** The words that every paper has, where this one has others. */
  words?: typeof paperWords;
  number: string | null;
  facts: { label: Words; value: string }[];
  company: PaperCompany;
  to: PaperParty & { label: Words };
  /**
   * A receipt lists the invoices it is for, and not goods: it has no quantity and no price, and
   * the day of each invoice stands where the unit does.
   */
  lists?: "invoices";
  lines: PaperLine[];
  totals: { label: Words; amount: string }[];
  total: { label: Words; amount: string };
  /** What the total is made of, under it. */
  madeOf?: { label: Words; amount: string }[];
  /** The total in Thai words. Null for anything but baht. */
  inWords: string | null;
  note: string;
  /** Where to pay, as the company's details have it. */
  payTo?: { label: Words; text: string };
  /**
   * From the left. The last signs for the company, and has the pictures where there are any. Two
   * each sign on behalf of somebody. Of three, the last alone does, and one stands where it would.
   */
  signers:
    | [PaperSigner]
    | [PaperSigner, PaperSigner]
    | [PaperSigner, PaperSigner, PaperSigner];
  /** Said across every page, of a paper that no longer holds. */
  across?: Words;
  /** Made-up data, and said so across the page. Only a test asks for it. */
  sample: boolean;
};

/** Thai first, and the English small beside or under it. */
/** Of the words across a paper that no longer holds. They are read, and what is under them too. */
export const acrossColor = "#ee6c66";

export type Words = { th: string; en: string };

export type PaperParty = {
  name: string;
  address: string;
  taxNumber: string;
  branch: string;
};

export type PaperCompany = {
  nameTh: string;
  nameEn: string;
  addressTh: string;
  addressEn: string;
  taxNumber: string;
  branch: string;
};

export type PaperLine = {
  /** Its place on the paper, or what the client calls it. */
  number: number | string;
  name: string;
  /** The client's own name for it, small under ours. */
  theirs?: string;
  /** The product offered in place of the one asked for. */
  instead: string | null;
  quantity: string;
  unit: string;
  price: string;
  amount: string;
};

export type PaperSigner = { onBehalfOf: string; role: Words };

/** The pictures on a paper, as an address on the page and as bytes in the file. */
export type PaperPictures<T> = {
  logo: T | null;
  signature: T | null;
  stamp: T | null;
};

export const paperWords: Record<
  | "number" | "date" | "taxNumber" | "line" | "item" | "quantity" | "unit" | "price" | "amount"
  | "instead" | "subtotal" | "discount" | "afterDiscount" | "total" | "note" | "onBehalfOf"
  | "page" | "sample",
  Words
> = {
  number: { th: "เลขที่", en: "No." },
  date: { th: "วันที่", en: "Date" },
  taxNumber: { th: "เลขประจำตัวผู้เสียภาษี", en: "Tax number" },
  line: { th: "#", en: "" },
  item: { th: "รายละเอียด", en: "Item" },
  quantity: { th: "จำนวน", en: "Quantity" },
  unit: { th: "หน่วย", en: "Unit" },
  price: { th: "ราคาต่อหน่วย", en: "Price each" },
  amount: { th: "ยอดรวม", en: "Amount" },
  instead: { th: "เสนอแทน", en: "Offered instead" },
  subtotal: { th: "รวมเป็นเงิน", en: "Subtotal" },
  discount: { th: "ส่วนลด", en: "Discount" },
  afterDiscount: { th: "หลังหักส่วนลด", en: "After discount" },
  total: { th: "รวมทั้งสิ้น", en: "Total" },
  note: { th: "หมายเหตุ", en: "Remarks" },
  onBehalfOf: { th: "ในนาม", en: "" },
  page: { th: "หน้า", en: "" },
  sample: { th: "ตัวอย่าง", en: "SAMPLE" },
};

/** The lines, the totals and the total in words, which every paper has alike. */
export function paperMoney(
  lines: {
    name: string;
    offeredInstead: string | null;
    quantity: number;
    unit: string;
    unitPrice: number;
  }[],
  figures: PaperFigures,
  { currency, vat, vatRate }: { currency: string; vat: VatChoice; vatRate: number },
): Pick<Paper, "lines" | "totals" | "total" | "inWords"> {
  const rate = `${vatRate / 100}%`;
  const discounted = figures.discount !== "0.00";

  return {
    lines: lines.map((line, index) => ({
      number: index + 1,
      name: line.name,
      instead: line.offeredInstead,
      quantity: quantityText(line.quantity),
      unit: line.unit,
      price: priceText(line.unitPrice),
      amount: groupedMoney(figures.amounts[index]),
    })),
    totals: [
      { label: paperWords.subtotal, amount: figures.subtotal },
      ...(discounted
        ? [
            { label: paperWords.discount, amount: figures.discount },
            { label: paperWords.afterDiscount, amount: figures.afterDiscount },
          ]
        : []),
      ...(figures.vat === null
        ? []
        : [
            {
              label:
                vat === "included"
                  ? {
                      th: `ภาษีมูลค่าเพิ่ม ${rate} (รวมในราคาแล้ว)`,
                      en: "VAT included",
                    }
                  : { th: `ภาษีมูลค่าเพิ่ม ${rate}`, en: "VAT" },
              amount: figures.vat,
            },
          ]),
    ].map(({ label, amount }) => ({ label, amount: groupedMoney(amount) })),
    total: {
      label: paperWords.total,
      amount:
        currency === "THB"
          ? `${groupedMoney(figures.total)} บาท`
          : `${currency} ${groupedMoney(figures.total)}`,
    },
    inWords: currency === "THB" ? bahtWords(figures.total) : null,
  };
}

/** `yyyy-mm-dd` as a Thai paper writes it, `dd/mm/yyyy`. */
export function paperDate(date: string): string {
  return date.split("-").reverse().join("/");
}

/** At least two decimals, and the four a price is stored with where it has them. */
export function priceText(price: number): string {
  return groupedMoney(price.toFixed(4).replace(/0{1,2}$/, ""));
}

export function quantityText(quantity: number): string {
  return quantity.toLocaleString("en", { maximumFractionDigits: 3 });
}
