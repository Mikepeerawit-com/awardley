import { parseQuantity } from "@/lib/item-list/lines";
import { vatChoices } from "@/lib/papers/figures";

import { parseOrderPrice } from "./paper";

/** As it was typed. */
export type TypedOrder = {
  deliverBy: string;
  supplierReference: string;
  note: string;
  deliveryPlace: string;
  vat: string;
  lines: { itemId: string | null; quantity: string; unitPrice: string }[];
};

/** What is typed as it is kept, for the form and the server alike. Null where a figure is none. */
export function keptOrder(typed: TypedOrder) {
  return {
    deliverBy: typed.deliverBy,
    supplierReference: typed.supplierReference.trim(),
    note: typed.note.replaceAll("\r\n", "\n").trim(),
    deliveryPlace: typed.deliveryPlace.replaceAll("\r\n", "\n").trim(),
    vat: vatChoices.find((choice) => choice === typed.vat) ?? null,
    lines: typed.lines.map(({ itemId, quantity, unitPrice }) => ({
      itemId,
      quantity: parseQuantity(quantity),
      unitPrice: parseOrderPrice(unitPrice),
    })),
  };
}
