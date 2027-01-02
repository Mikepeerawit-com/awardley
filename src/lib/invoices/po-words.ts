import "server-only";

import { readPdf } from "@/lib/papers/pdf-words";

import { maxPoPages } from "./po-file";
import type { PoWord } from "./read-po";

/** The words of a client's PO. Nothing of the file leaves our own server. */

export const unopened = ["locked", "damaged", "too_long", "too_slow", "no_words"] as const;

export type PoWords =
  | { ok: true; words: PoWord[] }
  | { ok: false; reason: (typeof unopened)[number] };

export async function poWords(bytes: Uint8Array, more: { wait?: number } = {}): Promise<PoWords> {
  const { words, reason } = await readPdf(bytes, {
    maxPages: maxPoPages,
    maxWords: 20_000,
    ...more,
  });

  return reason === null ? { ok: true, words } : { ok: false, reason };
}
