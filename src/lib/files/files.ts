/**
 * What both ends of the file path have to agree on: PDF, Excel and Word files on a Tender.
 *
 * Not `server-only` and holding no client, for the reason `@/lib/images/images` gives: the
 * picker refuses in the browser, the signing refuses on the server, and both must be
 * reading the same rule.
 */

/** A private bucket of its own. Images keep theirs. */
export const filesBucket = "files";

/** 20 MB, and the bucket's own `file_size_limit`. */
export const maxFileBytes = 20 * 1024 * 1024;

/** How many files one drop may carry. Signing is a round trip per file. */
export const maxFilesAtOnce = 10;

/** The longest name kept, in characters, and the table's own check. */
const longestName = 255;

/**
 * The type is read off the ending of the name, because phones often give `.doc` and `.xls`
 * an empty type or a general one. What the browser does say is only ever a reason to
 * refuse: see {@link contradicts}. The bucket's `allowed_mime_types` is this list, kept in
 * step by hand.
 */
const contentTypes = new Map([
  ["pdf", "application/pdf"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["xls", "application/vnd.ms-excel"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["doc", "application/msword"],
]);

/** The file input's `accept`. A hint to the picker, and never the gate. */
export const fileAccept = [...contentTypes.keys()].map((ending) => `.${ending}`).join(",");

/** What kind of file a name says it is, or null for one this app does not take. */
export function fileKind(name: string): { extension: string; contentType: string } | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
  const contentType = contentTypes.get(extension);

  return contentType === undefined ? null : { extension, contentType };
}

/** What a browser says when it does not know. */
const unknownTypes = ["", "application/octet-stream", "binary/octet-stream"];

/**
 * Other names for the same files: what each format is packed in, older names, and what a
 * computer with WPS Office installed calls them.
 */
const otherTypes: Record<string, string[]> = {
  pdf: ["application/x-pdf"],
  xlsx: ["application/zip", "application/x-zip-compressed", "application/kset"],
  xls: ["application/msexcel", "application/x-msexcel", "application/x-ole-storage", "application/kset"],
  docx: ["application/zip", "application/x-zip-compressed", "application/kswps"],
  doc: ["application/x-ole-storage", "application/kswps"],
};

/** Does the browser say outright that this is something other than its name says? */
function contradicts(
  reportedType: string,
  { extension, contentType }: { extension: string; contentType: string },
): boolean {
  const reported = reportedType.split(";")[0].trim().toLowerCase();

  return ![
    ...unknownTypes,
    contentType,
    `application/wps-office.${extension}`,
    ...otherTypes[extension],
  ].includes(reported);
}

/**
 * What the person's file was called, as text safe to keep and show.
 *
 * Control and formatting characters go, because the ones that turn text around can make a
 * name read as though it ended in something else. A name too long loses its middle and
 * keeps its ending, which is what says what the file is.
 */
export function cleanFileName(name: string): string {
  const cleaned = (name.split(/[/\\]/).pop() ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, "")
    .trim();
  const characters = [...cleaned];

  if (characters.length <= longestName) return cleaned;

  const ending = [...(/\.[a-z0-9]+$/i.exec(cleaned)?.[0] ?? "")].slice(-10);

  return [...characters.slice(0, longestName - ending.length), ...ending].join("");
}

/** One file as the browser knows it, before anything is uploaded. */
export type PendingFile = {
  name: string;
  byteSize: number;
  /** What the browser says it is, as given. Often blank. */
  reportedType: string;
};

/** One signed upload: where the object goes, and the token that lets it. */
export type FileUpload = { storagePath: string; token: string };

/** One object that landed, and what its file was called. */
export type UploadedFile = { storagePath: string; name: string };

/** One file as a screen shows it. No path and no link: opening asks for one. */
export type TenderFile = {
  id: string;
  name: string;
  byteSize: number;
  uploadedAt: string;
  uploadedByName: string;
  /** The person who added it, or the Tender's Owner. The database holds the same rule. */
  mayRemove: boolean;
};

/** Every way a file can be refused. `messages.test.ts` holds both languages to it. */
export const fileProblems = [
  "forbidden",
  "not_found",
  "no_files",
  "too_many",
  "too_large",
  "empty",
  "wrong_type",
  "not_uploaded",
  "not_yours",
  "not_removed",
  "failed",
] as const;

export type FileProblem = (typeof fileProblems)[number];

export type FileResult<T = Record<never, never>> =
  | ({ ok: true } & T)
  | { ok: false; reason: FileProblem };

/** Is this a batch worth signing? All or nothing, and asked before anything is sent. */
export function pendingFileProblem(files: PendingFile[]): FileProblem | null {
  if (files.length === 0) return "no_files";
  if (files.length > maxFilesAtOnce) return "too_many";

  for (const file of files) {
    const kind = fileKind(cleanFileName(file.name));

    if (kind === null || contradicts(file.reportedType, kind)) return "wrong_type";
    if (!Number.isFinite(file.byteSize) || file.byteSize < 1) return "empty";
    if (file.byteSize > maxFileBytes) return "too_large";
  }

  return null;
}
