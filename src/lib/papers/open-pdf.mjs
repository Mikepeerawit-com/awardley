/**
 * Opens one PDF and hands back what `words-of-pdf.mjs` finds in it. It is a thread of its own, started
 * by `pdf-words.ts`, so that a file which never comes to an end can be stopped, and so that one which
 * asks for all the memory there is takes none of the app's.
 *
 * Nothing is fetched: the file comes as bytes, and the character maps and the standard fonts are
 * PDF.js's own, read from the package.
 */
import { parentPort, workerData } from "node:worker_threads";

import { wordsOfPdf } from "./words-of-pdf.mjs";

// Put where PDF.js looks first, so that it does not go looking for it by a name at run time.
globalThis.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

const { bytes, packageFolder, limits } = workerData;

parentPort.postMessage(
  await wordsOfPdf(
    pdfjs,
    {
      data: bytes,
      // Without them a font that the file names and does not include has no letters at all.
      cMapUrl: `${packageFolder}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${packageFolder}/standard_fonts/`,
      useSystemFonts: false,
      useWasm: false,
    },
    limits,
  ),
);
