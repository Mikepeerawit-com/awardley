import { xlsGrid } from "./read-xls";

/** Reads one old workbook beside the page, which can then stop it. See `old-workbook.ts`. */
addEventListener("message", ({ data }: MessageEvent<Uint8Array>) => {
  postMessage(xlsGrid(data));
});
