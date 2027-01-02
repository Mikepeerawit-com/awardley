/** What a picture on a paper may be: for the browser before an upload and the server after it. */

export const papersBucket = "papers";

export const pictureKinds = ["logo", "stamp", "signature"] as const;

export type PictureKind = (typeof pictureKinds)[number];

export const pictureProblems = [
  "wrong_type",
  "too_large",
  "unreadable",
  "not_yours",
  "other_org",
  "failed",
] as const;

export type PictureProblem = (typeof pictureProblems)[number];

/** 5 MB. In step with the bucket in 20270101040000, and so are the two types. */
const largest = 5 * 1024 * 1024;

const extensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
};

export const pictureTypes = Object.keys(extensions).join(",");

export function paperPictureType({
  type,
  byteSize,
}: {
  type: string;
  byteSize: number;
}): { ok: true; extension: string } | { ok: false; reason: PictureProblem } {
  const extension = extensions[type];

  if (extension === undefined || byteSize === 0) return { ok: false, reason: "wrong_type" };

  return byteSize > largest ? { ok: false, reason: "too_large" } : { ok: true, extension };
}
