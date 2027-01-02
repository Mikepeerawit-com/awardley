import "server-only";

import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";

import type { PdfSays } from "./words-of-pdf.mjs";

/**
 * What a PDF says, read on our own server by PDF.js (`open-pdf.mjs`), within a limit on pages, words,
 * time and memory. Nothing of the file leaves it.
 */

export type ReadPdf = Omit<PdfSays, "reason"> & { reason: PdfSays["reason"] | "too_slow" };

export type PdfLimits = { maxPages: number; maxWords: number; maxXmlBytes?: number };

const longestWait = 15_000;
const fromHere = createRequire(path.join(process.cwd(), "package.json"));

export function readPdf(
  bytes: Uint8Array,
  { wait = longestWait, ...limits }: PdfLimits & { wait?: number },
): Promise<ReadPdf> {
  // The build takes the thread along. What PDF.js reads from its own folder is found at run time,
  // so `next.config.ts` names it for the built app.
  const worker = new Worker(path.join(process.cwd(), "src/lib/papers/open-pdf.mjs"), {
    workerData: {
      bytes,
      packageFolder: path.dirname(fromHere.resolve("pdfjs-dist/package.json")),
      limits,
    },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    // It is given the file and nothing else: none of the app's keys.
    env: {},
    // What PDF.js says of a strange file is for its own makers.
    stdout: true,
    stderr: true,
  });

  return new Promise<ReadPdf>((resolve) => {
    const nothing = { words: [], xml: [] };
    const tooSlow = setTimeout(() => done({ ...nothing, reason: "too_slow" }), wait);

    function done(answer: ReadPdf) {
      clearTimeout(tooSlow);
      resolve(answer);
      void worker.terminate();
    }

    worker.once("message", done);
    worker.once("error", (error) => {
      console.error("pdf: a file could not be opened", error);
      done({ ...nothing, reason: "damaged" });
    });
    worker.once("exit", () => done({ ...nothing, reason: "damaged" }));
  });
}
