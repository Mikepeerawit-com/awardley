/**
 * The words of a PDF and where they stand, and the XML files inside it when they are asked for. Our own
 * server and, for a file with a password, the page both open one with this, each with its own PDF.js.
 *
 * @param {Pick<typeof import("pdfjs-dist"), "getDocument" | "Util">} pdfjs
 * @param {import("pdfjs-dist/types/src/display/api").DocumentInitParameters} source
 * @param {{ maxPages: number, maxWords: number, maxXmlBytes?: number }} limits
 * @returns {Promise<PdfSays>}
 *
 * @typedef {{ page: number, text: string, left: number, right: number, top: number }} PdfWord In points
 *   from the top left of its page.
 * @typedef {"locked" | "damaged" | "too_long" | "no_words"} Unopened
 * @typedef {{ words: PdfWord[], xml: string[], reason: Unopened | null }} PdfSays
 */
export async function wordsOfPdf(pdfjs, source, { maxPages, maxWords, maxXmlBytes = 0 }) {
  /** @type {string[]} */
  let xml = [];
  /** @param {Unopened} reason @returns {PdfSays} */
  const without = (reason) => ({ words: [], xml, reason });
  let file;

  try {
    file = await pdfjs.getDocument({ ...source, verbosity: 0 }).promise;
  } catch (error) {
    return without(
      /** @type {Error} */ (error)?.name === "PasswordException" ? "locked" : "damaged",
    );
  }

  /** @type {PdfWord[]} */
  const found = [];

  try {
    if (maxXmlBytes > 0) xml = await xmlIn(file, maxXmlBytes);
    if (file.numPages > maxPages) return without("too_long");

    for (let number = 1; number <= file.numPages; number += 1) {
      const page = await file.getPage(number);
      const { transform } = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();

      for (const item of items) {
        if (!("str" in item) || !item.str?.trim()) continue;

        const [a, b, , , x, y] = pdfjs.Util.transform(transform, item.transform);
        // Sideways writing is no part of a line of the order.
        if (Math.abs(b) > Math.abs(a)) continue;

        // A piece may hold several words. Each stands as far along it as its letters do.
        for (const word of item.str.matchAll(/\S+/gu)) {
          found.push({
            page: number,
            text: word[0],
            left: x + (item.width * word.index) / item.str.length,
            right: x + (item.width * (word.index + word[0].length)) / item.str.length,
            top: y - item.height,
          });
        }

        if (found.length > maxWords) return without("too_long");
      }

      page.cleanup();
    }
  } catch {
    return without("damaged");
  }

  return found.length === 0 ? without("no_words") : { words: found, xml, reason: null };
}

/**
 * The files inside it that are XML by what is in them, whatever they are called.
 *
 * @param {import("pdfjs-dist").PDFDocumentProxy} file
 * @param {number} most How many bytes of one are looked at.
 */
async function xmlIn(file, most) {
  const inside = (await file.getAttachments()) ?? new Map();
  const found = [];

  for (const [id, { content }] of [...inside].slice(0, 10)) {
    const bytes = content ?? (await file.getAttachmentContent(id));

    if (!bytes || bytes.length > most) continue;

    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

      if (text.trimStart().startsWith("<")) found.push(text);
    } catch {
      // Not text, so it is not XML either.
    }
  }

  return found;
}
