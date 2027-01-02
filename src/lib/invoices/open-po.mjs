/**
 * Opens one PDF and hands back its words and where they stand. It is a thread of its own, started by
 * `po-words.ts`, so that a file which never comes to an end can be stopped, and so that one which
 * asks for all the memory there is takes none of the app's.
 *
 * Nothing is fetched: the file comes as bytes, and the character maps and the standard fonts are
 * PDF.js's own, read from the package.
 */
import { parentPort, workerData } from "node:worker_threads";

// Put where PDF.js looks first, so that it does not go looking for it by a name at run time.
globalThis.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
const { getDocument, Util } = await import("pdfjs-dist/legacy/build/pdf.mjs");

const { bytes, packageFolder, maxPages, maxWords } = workerData;

parentPort.postMessage(await words());

async function words() {
  let file;

  try {
    file = await getDocument({
      data: bytes,
      // Without them a font that the file names and does not include has no letters at all.
      cMapUrl: `${packageFolder}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${packageFolder}/standard_fonts/`,
      useSystemFonts: false,
      useWasm: false,
      verbosity: 0,
    }).promise;
  } catch (error) {
    return { ok: false, reason: error?.name === "PasswordException" ? "locked" : "damaged" };
  }

  if (file.numPages > maxPages) return { ok: false, reason: "too_long" };

  const found = [];

  try {
    for (let number = 1; number <= file.numPages; number += 1) {
      const page = await file.getPage(number);
      const { transform } = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();

      for (const item of items) {
        if (!item.str?.trim()) continue;

        const [a, b, , , x, y] = Util.transform(transform, item.transform);
        // Sideways writing is no part of a line of the order.
        if (Math.abs(b) > Math.abs(a)) continue;

        // A piece may hold several words. Each stands as far along it as its letters do.
        for (const word of item.str.matchAll(/\S+/gu)) {
          found.push({
            page: number,
            text: word[0],
            left: x + (item.width * word.index) / item.str.length,
            right: x + (item.width * (word.index + word[0].length)) / item.str.length,
            top: y - item.height,
          });
        }

        if (found.length > maxWords) return { ok: false, reason: "too_long" };
      }

      page.cleanup();
    }
  } catch {
    return { ok: false, reason: "damaged" };
  }

  return found.length === 0 ? { ok: false, reason: "no_words" } : { ok: true, words: found };
}
