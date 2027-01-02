import { digits, look, text, writeWorkbook, type Cell } from "@/lib/files/write-workbook";

import type { PriceSheet, PriceSheetLine } from "./price-sheet";
import type { PriceSheetWords } from "./words";

/** A {@link PriceSheet} as an .xlsx file. */
export function writePriceSheet(sheet: PriceSheet, words: PriceSheetWords): Uint8Array {
  const all = columns(sheet, words);
  const label = (name: string, value: string): Cell[] => [{ text: name, look: look.label }, text(value)];

  return writeWorkbook([
    {
      name: words.sheet,
      widths: all.map(({ width }) => width),
      rows: [
        label(words.client, sheet.clientName),
        label(words.reference, sheet.reference),
        label(words.date, sheet.date),
        label(words.currency, sheet.currency),
        [],
        all.map(({ heading, figures }) => ({
          text: heading,
          look: figures ? look.figureHeading : look.heading,
        })),
        ...sheet.lines.map((line) => all.map(({ cell }) => cell(line))),
        all.map(({ total }) => total ?? null),
      ],
    },
  ]);
}

type Column = {
  heading: string;
  width: number;
  /** Its heading stands over the figures, on the right. */
  figures?: true;
  cell: (line: PriceSheetLine) => Cell;
  /** What stands under this column on the last row. */
  total?: Cell;
};

function columns({ lines, totals }: PriceSheet, words: PriceSheetWords): Column[] {
  const offered: Column = {
    heading: words.offeredInstead,
    width: 28,
    cell: (line) => text(line.offeredInstead),
  };

  return [
    { heading: words.number, width: 14, cell: (line) => ({ figure: String(line.number), look: look.position }) },
    { heading: words.name, width: 32, cell: (line) => text(line.name) },
    { heading: words.specification, width: 36, cell: (line) => text(line.specification) },
    ...(lines.some((line) => line.offeredInstead !== null) ? [offered] : []),
    { heading: words.materialCode, width: 16, cell: (line) => text(line.materialCode) },
    { heading: words.clientRequestNumber, width: 16, cell: (line) => text(line.clientRequestNumber) },
    { heading: words.quantity, width: 11, figures: true, cell: (line) => quantity(line.quantity) },
    { heading: words.unit, width: 12, cell: (line) => text(line.unit) },
    {
      heading: words.unitPrice,
      width: 15,
      figures: true,
      cell: ({ unitPrice }) =>
        unitPrice === null ? null : { figure: digits(unitPrice, 4), look: look.price },
      total: { text: words.total, look: look.label },
    },
    ...(["net", "vat", "gross"] as const).map((part) => ({
      heading: words[part],
      width: 17,
      figures: true as const,
      cell: ({ amounts }: PriceSheetLine): Cell =>
        amounts === null ? null : { figure: amounts[part], look: look.money },
      total: { figure: totals[part], look: look.total },
    })),
  ];
}

function quantity(value: number): Cell {
  return { figure: digits(value, 3), look: Number.isInteger(value) ? look.whole : look.decimal };
}
