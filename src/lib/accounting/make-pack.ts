import { Zip, ZipDeflate } from "fflate";

import { hashOf } from "./bill-file";
import type { MonthPapers } from "./month";
import { monthWorkbook } from "./month-workbook";
import { listName, packedFiles, type PackedFile } from "./pack-names";

/**
 * **The pack of a month, put together in the browser** (ADR-0053). A few files are fetched at a time
 * and go into the zip as they are, so that no more than those few are ever in memory. A file that
 * cannot be had leaves no pack at all: one that looks whole and is not is worse than none.
 */

/** What is known of the files of suppliers' bills, by their id. */
export type PackLinks = Record<
  string,
  { address: string | null; sha256: string; /** Null where the file is gone. */ size: number | null }
>;

/** What a phone can still hold, and what can be fetched while the links are good. */
export const packLimit = { files: 1_000, megabytes: 500 };

const atOnce = 4;
/** For one file. Without an end to it, one that never comes would hold up all the others. */
const longestWait = 120_000;

export const packName = (month: string) => `สิ้นเดือน ${month.slice(0, 7)}.zip`;

type Size = { files: number; megabytes: number };

/**
 * Whether it is more than can be made, asked before anything is fetched. How big our own PDFs are is
 * only known once they are made, so that is asked again as they come.
 */
export function isTooBig(files: PackedFile[], links: PackLinks): Size | null {
  return overLimit(files.length, files.reduce((sum, { fileId }) => sum + (links[fileId]?.size ?? 0), 0));
}

function overLimit(files: number, bytes: number, limit: Size = packLimit): Size | null {
  const megabytes = Math.ceil(bytes / 1024 / 1024);

  return files > limit.files || megabytes > limit.megabytes ? { files, megabytes } : null;
}

export type Pack =
  | { ok: true; name: string; file: Blob }
  /** The files that could not be had, or how big it was when it was more than can be made. */
  | { ok: false; missing: PackedFile[]; tooBig: Size | null };

export async function makePack(
  { papers, month, links }: { papers: MonthPapers; month: string; links: PackLinks },
  {
    onFile = () => {},
    signal,
    get = fetch,
    limit = packLimit,
  }: { onFile?: (done: number) => void; signal?: AbortSignal; get?: typeof fetch; limit?: Size } = {},
): Promise<Pack> {
  const files = packedFiles(papers, month);
  const gone = files.filter(({ of, fileId }) => of === "bill" && !isThere(links[fileId]));

  if (gone.length > 0) return { ok: false, missing: gone, tooBig: null };

  const zip = zipInParts();
  const missing = new Set<PackedFile>();
  const waiting = [...files];
  const full = new AbortController();
  const stop = signal ? AbortSignal.any([signal, full.signal]) : full.signal;
  let tooBig: Size | null = null;
  let size = 0;
  let done = 0;

  function add(name: string, bytes: Uint8Array) {
    size += bytes.length;
    tooBig ??= overLimit(files.length, size, limit);

    if (tooBig) full.abort();
    else zip.add(name, bytes);
  }

  add(listName(month), monthWorkbook(papers, month));

  async function work() {
    for (let file = waiting.shift(); file !== undefined; file = waiting.shift()) {
      const bytes = await fetched(file, links[file.fileId], get, stop);

      signal?.throwIfAborted();
      // Nothing more is fetched for a pack that there will not be.
      if (full.signal.aborted) return;
      if (bytes === null) missing.add(file);
      else add(file.name, bytes);
      onFile((done += 1));
    }
  }

  await Promise.all(Array.from({ length: atOnce }, work));

  if (tooBig === null && missing.size === 0) {
    const file = zip.end();

    // With the names and sums that a zip has of each, which are some hundred bytes more.
    tooBig = overLimit(files.length, file.size, limit);

    if (tooBig === null) return { ok: true, name: packName(month), file };
  }

  return { ok: false, missing: files.filter((file) => missing.has(file)), tooBig };
}

const isThere = (link: PackLinks[string] | undefined) =>
  link !== undefined && link.address !== null && link.size !== null;

/** Its bytes, once they are known to be the file and not a page that says something about it. */
async function fetched(
  { of, paperId }: PackedFile,
  link: PackLinks[string] | undefined,
  get: typeof fetch,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const address = of === "invoice" ? `/tax-invoices/${paperId}/pdf` : link!.address!;

  // Once more for one that did not come, since a phone loses its connection for a moment.
  for (let time = 0; time < 2 && !signal?.aborted; time += 1) {
    try {
      const late = AbortSignal.timeout(longestWait);
      const answer = await get(address, {
        cache: "no-store", signal: signal ? AbortSignal.any([signal, late]) : late,
      });

      if (!answer.ok) continue;

      const bytes = new Uint8Array(await answer.arrayBuffer());

      if (of === "invoice" ? isPdf(bytes) : (await hashOf(bytes)) === link!.sha256) return bytes;
    } catch {
      // It did not come, for whatever reason.
    }
  }

  return null;
}

const isPdf = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";

/**
 * A zip whose finished parts go to the browser, which may keep them on disk. Nothing is packed
 * smaller, since a PDF or a photo would not get any. "Deflate" without packing is what every
 * program can open that reads a zip from its start.
 */
function zipInParts() {
  const parts: Blob[] = [];
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;

    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const keep = () => {
    parts.push(new Blob(chunks));
    chunks = [];
  };

  return {
    add(name: string, bytes: Uint8Array) {
      const file = new ZipDeflate(name, { level: 0 });

      zip.add(file);
      file.push(bytes, true);
      keep();
    },
    end(): Blob {
      zip.end();
      keep();

      return new Blob(parts, { type: "application/zip" });
    },
  };
}
