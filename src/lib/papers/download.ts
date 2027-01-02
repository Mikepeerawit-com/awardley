import "server-only";

import { paperFile } from "./file";
import type { Paper } from "./paper";
import { pictureBytes, type PagePictures } from "./pictures";

/**
 * A finished paper as a download, named by its number and by nothing else. `sign` names the
 * signature and stamp that were on the page when the box was ticked, and puts them on this one
 * file. It is never kept: the next download asks again.
 */
export async function paperDownload(
  paper: Paper | null,
  {
    on,
    sign,
    refusal,
  }: {
    /** The pictures of the page as it is now. */
    on: PagePictures;
    sign: string | null;
    refusal: (why?: "changed") => string;
  },
): Promise<Response> {
  if (sign !== null && sign !== on.signMark) return refusedDownload(409, refusal("changed"));
  if (paper === null || paper.number === null || paper.lines.length === 0) {
    return refusedDownload(409, refusal());
  }

  const isMissing = on.isLogoMissing || (sign !== null && on.isSignatureOrStampMissing);
  const pictures = isMissing ? null : await pictureBytes(on.pictures, sign !== null);

  if (pictures === null) return refusedDownload(500, refusal());

  const file = await paperFile(paper, pictures).catch((cause: unknown) => {
    // Such as a logo that is no picture inside. What it was, and nothing of what the paper says.
    console.error(`${paper.title.en || paper.title.th}: the PDF could not be made.`, {
      cause: cause instanceof Error ? cause.message : cause,
    });

    return null;
  });

  if (file === null) return refusedDownload(500, refusal());

  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nameOf(paper.number)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** A number may be typed by hand, with letters that a header cannot carry. */
const nameOf = (number: string) => number.replaceAll(/[^\w.-]+/g, "-");

/** One sentence, on a page with nothing else on it. */
export function refusedDownload(status: number, sentence: string): Response {
  return new Response(sentence, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
