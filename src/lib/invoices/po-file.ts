/**
 * What both ends of the road of a client's PO have to agree on. Not `server-only`, for the reason
 * `@/lib/files/files` gives.
 */

/** A private bucket of its own, for these files alone. */
export const poBucket = "client-pos";

/** 10 MB, and the bucket's own `file_size_limit`. */
export const maxPoBytes = 10 * 1024 * 1024;

/** A PO is a few pages. One with more is typed in, with the file beside it. */
export const maxPoPages = 20;

/** Why a file is not taken at all. */
export type PoFileProblem = "not_pdf" | "too_large" | "empty";

/** The ending says what it is, because a phone often gives a PDF no type. */
export function poFileProblem(file: { name: string; size: number }): PoFileProblem | null {
  if (!/\.pdf$/i.test(file.name.trim())) return "not_pdf";
  if (file.size === 0) return "empty";

  return file.size > maxPoBytes ? "too_large" : null;
}
