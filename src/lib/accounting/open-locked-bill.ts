import { cellsIn } from "@/lib/invoices/read-po";
import { wordsOfPdf } from "@/lib/papers/words-of-pdf.mjs";

import { billPdfLimits } from "./bill-file";
import type { OpenedByPage } from "./save-bills";

/**
 * **Opens a PDF that has a password, in the browser.** The password is used for this and is gone: it
 * is in no request, kept nowhere and written in no log. Only what the file says goes on to our server,
 * as it does for any other bill. Null is for a password that does not open it.
 */
export async function openLockedBill(
  bytes: Uint8Array,
  password: string,
): Promise<OpenedByPage | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.mjs",
    import.meta.url,
  ).toString();

  // In a thread of its own, so that one which never comes to an end can be stopped.
  const worker = new pdfjs.PDFWorker();
  let late: ReturnType<typeof setTimeout> | undefined;

  try {
    const says = await Promise.race([
      wordsOfPdf(
        pdfjs,
        { data: bytes, password, worker, useSystemFonts: false },
        { ...billPdfLimits, maxXmlBytes: mostXmlBytes },
      ),
      new Promise<null>((resolve) => {
        late = setTimeout(() => resolve(null), longestWait);
      }),
    ]);

    if (says === null) return { unread: "too_slow" };
    if (says.reason === "locked") return null;

    return says.reason !== null && says.xml.length === 0
      ? { unread: says.reason }
      : { says: { rows: cellsIn(says.words), xml: says.xml } };
  } finally {
    clearTimeout(late);
    worker.destroy();
  }
}

const longestWait = 20_000;

/** What an action of ours takes at once is less than what the server reads from a file by itself. */
const mostXmlBytes = 600_000;
