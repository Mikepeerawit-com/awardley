import { startsWith, type GridResult } from "./sheet";

/** Whether it is a workbook from before .xlsx, by what is in it and not by its name. */
export const isOldWorkbook = (data: Uint8Array) => startsWith(data, [0xd0, 0xcf, 0x11, 0xe0]);

/** A file made to be slow would hold the page up for good. */
const timeLimit = 10_000;

/** Its first sheet with something on it. It is read beside the page, and not for longer than that. */
export function oldWorkbookGrid(data: Uint8Array): Promise<GridResult> {
  const worker = new Worker(new URL("./xls-worker.ts", import.meta.url), { type: "module" });
  let timer: ReturnType<typeof setTimeout>;

  return new Promise<GridResult>((resolve) => {
    const refuse = () => resolve({ ok: false, problem: "unreadable_file" });

    timer = setTimeout(refuse, timeLimit);
    worker.addEventListener("message", ({ data }: MessageEvent<GridResult>) => resolve(data));
    worker.addEventListener("error", refuse);
    worker.postMessage(data);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}
