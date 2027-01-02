import { listLimits } from "./lines";
import { isOldWorkbook, oldWorkbookGrid } from "./old-workbook";
import type { GridResult } from "./sheet";

/** The first sheet of a workbook, old or new, read in the browser. */
export async function workbookGrid(file: Blob): Promise<GridResult> {
  if (file.size > listLimits.fileBytes) return { ok: false, problem: "file_too_big" };

  try {
    const data = new Uint8Array(await file.arrayBuffer());

    // By what is in it. Only an old one has the library loaded for it.
    return await (isOldWorkbook(data)
      ? oldWorkbookGrid(data)
      : (await import("./read-xlsx")).xlsxGrid(data));
  } catch {
    return { ok: false, problem: "unreadable_file" };
  }
}
