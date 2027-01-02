import { cleanFileName } from "@/lib/files/files";

import { goesAlong, type MonthPapers } from "./month";

/**
 * What the files of a month's pack are called (ADR-0053): each by the number of its paper, so that
 * the accountant finds it from the list. The page counts them, the Excel file names them and the zip
 * has them, all from here.
 */

export type PackedFile = {
  name: string;
  of: "invoice" | "bill";
  paperId: string;
  fileId: string;
  /** Whose paper it is, to say which one it was that could not be had. */
  party: string;
};

export const listName = (month: string) => `รายการ ${month.slice(0, 7)}.xlsx`;

/** Our own invoices that count, and every file of the bills that go along. */
export function packedFiles({ sales, purchases }: MonthPapers, month: string): PackedFile[] {
  const given = namesIn([listName(month)]);

  return [
    ...sales
      .filter(({ state, isImported }) => state === "counted" && !isImported)
      .map(({ id, number, party }) => ({
        name: given(number, "pdf"), of: "invoice" as const, paperId: id, fileId: id, party,
      })),
    ...purchases.filter(goesAlong).flatMap(({ id, number, party, files }) =>
      files.map((file) => ({
        name: given(number, file.kind), of: "bill" as const, paperId: id, fileId: file.id, party,
      })),
    ),
  ];
}

/** Gives each name once. Windows and the Mac take `a.pdf` and `A.pdf` for the same file. */
function namesIn(taken: string[]) {
  const names = new Set(taken.map(asOne));

  return (number: string, ending: string) => {
    const base = safeName(number);

    for (let count = 1; ; count += 1) {
      const name = `${base}${count === 1 ? "" : ` (${count})`}.${ending}`;

      if (names.has(asOne(name))) continue;

      names.add(asOne(name));

      return name;
    }
  };
}

const asOne = (name: string) => name.normalize("NFKC").toLowerCase();

/** In Thai a letter is three bytes, and no system takes a name of more than 255. */
const longest = 60;

/** Names that Windows keeps for its devices, whatever ending they have. */
const kept = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;

/** A paper's number as a file name on any system, with no folder in it. */
function safeName(number: string): string {
  // What stands for a folder goes first, since nothing before it may be lost.
  const name = [...cleanFileName(number.replace(/[<>:"/\\|?*]/g, "-"))]
    .slice(0, longest)
    .join("")
    .replace(/^[\s.]+|[\s.]+$/g, "");

  return name === "" ? "-" : name.replace(kept, "_$1");
}
