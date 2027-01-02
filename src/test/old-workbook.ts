import { CFB, utils, write, type CellObject } from "xlsx";

import { xlsGrid } from "@/lib/item-list/read-xls";

/** A small .xls, made in memory. A cell that is more than its value is given as SheetJS has it. */
export function oldWorkbook(
  rows: (string | number | null | CellObject)[][],
  { hiddenBefore, merged = [] }: { hiddenBefore?: string; merged?: string[] } = {},
): Uint8Array<ArrayBuffer> {
  const sheets = [
    ...(hiddenBefore === undefined ? [] : [utils.aoa_to_sheet([[hiddenBefore]])]),
    { ...utils.aoa_to_sheet(rows), "!merges": merged.map((area) => utils.decode_range(area)) },
  ];

  return new Uint8Array(
    write(
      {
        SheetNames: sheets.map((_sheet, index) => `S${index}`),
        Sheets: Object.fromEntries(sheets.map((sheet, index) => [`S${index}`, sheet])),
        Workbook: { Sheets: sheets.map((_sheet, index) => ({ Hidden: index < sheets.length - 1 ? 1 : 0 })) },
      },
      { bookType: "biff8", type: "array" },
    ),
  );
}

/** The container that Excel puts an .xlsx in when it is given a password. */
export function lockedWorkbook(): Uint8Array<ArrayBuffer> {
  const file = CFB.utils.cfb_new();

  CFB.utils.cfb_add(file, "EncryptedPackage", new Uint8Array(600));

  return new Uint8Array(CFB.write(file, { type: "array" }) as unknown as ArrayBuffer);
}

/** Stands in for the browser's own where there is none, and reads the file right here. */
export class WorkerHere extends EventTarget {
  postMessage(data: Uint8Array) {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: xlsGrid(data) })));
  }

  terminate() {}
}
