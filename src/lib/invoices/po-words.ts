import "server-only";

import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";

import { maxPoPages } from "./po-file";
import type { PoWord } from "./read-po";

/**
 * The words of a client's PO, read on our own server by PDF.js (`open-po.mjs`), within a limit on
 * pages, words, time and memory. Nothing of the file leaves it.
 */

export const unopened = ["locked", "damaged", "too_long", "too_slow", "no_words"] as const;

export type PoWords =
  | { ok: true; words: PoWord[] }
  | { ok: false; reason: (typeof unopened)[number] };

const longestWait = 15_000;
const fromHere = createRequire(path.join(process.cwd(), "package.json"));

export function poWords(bytes: Uint8Array, { wait = longestWait } = {}): Promise<PoWords> {
  // The build takes the thread along. What PDF.js reads from its own folder is found at run time,
  // so `next.config.ts` names it for the built app.
  const worker = new Worker(path.join(process.cwd(), "src/lib/invoices/open-po.mjs"), {
    workerData: {
      bytes,
      packageFolder: path.dirname(fromHere.resolve("pdfjs-dist/package.json")),
      maxPages: maxPoPages,
      maxWords: 20_000,
    },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    // It is given the file and nothing else: none of the app's keys.
    env: {},
    // What PDF.js says of a strange file is for its own makers.
    stdout: true,
    stderr: true,
  });

  return new Promise<PoWords>((resolve) => {
    const tooSlow = setTimeout(() => done({ ok: false, reason: "too_slow" }), wait);

    function done(answer: PoWords) {
      clearTimeout(tooSlow);
      resolve(answer);
      void worker.terminate();
    }

    worker.once("message", done);
    worker.once("error", (error) => {
      console.error("po: a file could not be opened", error);
      done({ ok: false, reason: "damaged" });
    });
    worker.once("exit", () => done({ ok: false, reason: "damaged" }));
  });
}
