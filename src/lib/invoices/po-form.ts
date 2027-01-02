import { isCalendarDate } from "@/lib/calendar-date";
import { parseQuantity } from "@/lib/item-list/lines";
import { parseOrderPrice } from "@/lib/orders/paper";
import { paperFigures, parseMoney, type PaperFigures } from "@/lib/papers/figures";
import type { PaperParty } from "@/lib/papers/paper";
import { asMoney, vatPercent, type Money } from "@/lib/price-sheet/price-sheet";

/**
 * A client's PO as it stands on the screen, read from a file or typed, and the one opinion about
 * whether it can be saved. The screen asks it as somebody types and the server before it writes.
 */

export type InvoiceClient = PaperParty & {
  id: string;
  /** Then an invoice needs their tax number and branch. So it is until somebody says otherwise. */
  isVatRegistered: boolean;
  /** Null where nobody has said how long they take. */
  paymentDays: number | null;
  version: number;
};

/** One line, every figure as it was written. */
export type PoFormLine = {
  /** Null for one that is not saved yet. */
  id: string | null;
  /** The client's own number for it: 10, 20, 30. */
  label: string;
  poName: string;
  nameTh: string;
  nameEn: string;
  quantity: string;
  unit: string;
  unitPrice: string;
};

export type TypedPo = {
  clientId: string;
  number: string;
  /** `yyyy-mm-dd`, or blank. */
  orderedOn: string;
  /** Blank where the PO did not say one that can be taken over. */
  vat: "7" | "0" | "";
  /** The name of its file in the store, without its folder. */
  fileId: string | null;
  lines: PoFormLine[];
  /** What the client's PO itself comes to, with VAT, as a person typed it. Never filled in. */
  total: string;
};

export const blankLine: PoFormLine = {
  id: null, label: "", poName: "", nameTh: "", nameEn: "", quantity: "", unit: "", unitPrice: "",
};

/** A line that nobody has written on is no line. */
export function isBlank(line: PoFormLine): boolean {
  return [line.poName, line.nameTh, line.nameEn, line.quantity, line.unit, line.unitPrice].every(
    (written) => written.trim() === "",
  );
}

export const poFields = ["nameTh", "quantity", "unit", "unitPrice"] as const;
export type PoField = (typeof poFields)[number];

/** Which boxes of a line cannot be saved as they are. */
export function lineWrong(line: PoFormLine): PoField[] {
  return poFields.filter((field) =>
    field === "quantity"
      ? parseQuantity(line.quantity) === null
      : field === "unitPrice"
        ? parseOrderPrice(line.unitPrice) === null
        : line[field].trim() === "",
  );
}

export const poProblems = [
  "no_client",
  "no_number",
  "no_date",
  "no_vat",
  "no_lines",
  "line_incomplete",
  "too_many_lines",
  "no_total",
  "total_differs",
] as const;

export type PoProblem = (typeof poProblems)[number];

/** More than any PO has, and few enough to go to the server in one piece. */
export const mostPoLines = 200;

/**
 * Whether a person has to type what the client's PO comes to: where its lines came out of a file, and
 * where a `saved` PO is changed in them, because where those came from is not kept. Otherwise somebody
 * typed each of them.
 */
export function needsTotal(po: TypedPo, saved: TypedPo | null): boolean {
  return saved === null ? po.fileId !== null : standingOf(po) !== standingOf(saved);
}

/** What there is to pay, for which lines and off which file. */
const standingOf = ({ vat, fileId, lines }: TypedPo) =>
  JSON.stringify([
    vat,
    fileId,
    ...lines
      .filter((line) => !isBlank(line))
      .map(({ id, quantity, unitPrice }) => [
        id, parseQuantity(quantity), parseOrderPrice(unitPrice),
      ]),
  ]);

export type TotalCheck = { said: Money; worked: Money; apart: Money };

/**
 * **The total on the client's PO against what the invoice comes to**, both with VAT and to the satang:
 * otherwise the invoice would say something else than the PO. Null where none is typed that can be
 * read, or no rate of VAT is chosen.
 */
export function totalCheck(po: Pick<TypedPo, "lines" | "vat" | "total">): TotalCheck | null {
  const said = po.total.trim() === "" ? null : parseMoney(po.total);

  if (said === null || po.vat === "") return null;

  const worked = poFigures(po.lines, po.vat).total;
  const apart = BigInt(said.replace(".", "")) - BigInt(worked.replace(".", ""));

  return { said, worked, apart: asMoney(apart < BigInt(0) ? -apart : apart) };
}

/** What is in the way of saving it, the first thing first. `saved` is the PO as it stands, if it does. */
export function poProblem(po: TypedPo, saved: TypedPo | null): PoProblem | null {
  const lines = po.lines.filter((line) => !isBlank(line));

  if (po.clientId === "") return "no_client";
  if (po.number.trim() === "") return "no_number";
  if (!isCalendarDate(po.orderedOn)) return "no_date";
  if (po.vat === "") return "no_vat";
  if (lines.length === 0) return "no_lines";
  if (lines.length > mostPoLines) return "too_many_lines";

  if (lines.some((line) => lineWrong(line).length > 0)) return "line_incomplete";
  if (!needsTotal(po, saved)) return null;

  const check = totalCheck(po);

  return check === null ? "no_total" : check.said === check.worked ? null : "total_differs";
}

/** The figures of the lines that can be read, and no more: one that is half typed counts for nothing. */
export function poFigures(
  lines: Pick<PoFormLine, "quantity" | "unitPrice">[],
  vat: TypedPo["vat"],
): PaperFigures {
  return paperFigures(
    lines.map(({ quantity, unitPrice }) => ({
      quantity: parseQuantity(quantity) ?? 0,
      unitPrice: parseOrderPrice(unitPrice) ?? 0,
    })),
    { discount: "0.00", vat: "before", vatRate: vat === "" ? 0 : Number(vat) * 100 },
  )!;
}

/** `700` as the switch has it. */
export const vatOf = (rate: number): "7" | "0" => (vatPercent(rate) === "0" ? "0" : "7");

/** Blank and zero are none of it. Null is for what is no quantity. */
export function quantityNow(written: string): number | null {
  return /^[0๐.\s]*$/.test(written) ? 0 : parseQuantity(written);
}
