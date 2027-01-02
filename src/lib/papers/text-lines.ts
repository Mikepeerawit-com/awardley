/**
 * Text in lines that fit, broken between words. Thai and Chinese have no spaces to go by, so the
 * words are found by `Intl.Segmenter`, as a browser does it.
 */
export function linesOf(text: string, fits: (line: string) => boolean): string[] {
  return plain(text)
    .split("\n")
    .flatMap((paragraph) => {
      const lines: string[] = [];
      let line = "";

      for (const piece of pieces(paragraph)) {
        if (line === "" ? fits(piece.trimEnd()) : fits((line + piece).trimEnd())) {
          line += piece;
          continue;
        }

        if (line !== "") lines.push(line.trimEnd());
        line = piece;

        // One word wider than the line, such as a code: wherever it may be cut.
        while (!fits(line.trimEnd())) {
          const start = longestStart(line, fits);

          if (start === line) break;
          lines.push(start);
          line = line.slice(start.length);
        }
      }

      return [...lines, line.trimEnd()];
    });
}

/** What can be drawn: no tabs and nothing that has no width. */
function plain(text: string): string {
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/[^\S\n]/g, " ")
    .replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, "");
}

const words = new Intl.Segmenter("th", { granularity: "word" });
const letters = new Intl.Segmenter("th", { granularity: "grapheme" });

/** Words with the space and the marks that belong to them: a line may end after each. */
function pieces(text: string): string[] {
  const found: string[] = [];

  for (const { segment } of words.segment(text)) {
    const before = found.at(-1);

    if (before !== undefined && !mayBreak(before, segment)) {
      found[found.length - 1] = before + segment;
    } else {
      found.push(segment);
    }
  }

  return found;
}

const unspaced = /[\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function mayBreak(before: string, after: string): boolean {
  if (/^\s/.test(after) || !mayCut(before, after)) return false;
  if (/\s$/.test(before)) return true;

  const last = [...before].at(-1)!;

  // An opening mark goes with what follows it, and a closing one with what it follows.
  if (/[\p{Ps}\p{Pi}]/u.test(last) || /^[\p{Pe}\p{Pf}\p{Po}ๆฯ]/u.test(after)) return false;

  return (
    last === "-" || unspaced.test(last) || unspaced.test(after) || /[，。、；：]/.test(last)
  );
}

/** Never between a Thai letter and the vowel or mark that is read with it, before it or after. */
function mayCut(before: string, after: string): boolean {
  return !/[เแโใไ]$/.test(before) && !/^[\p{M}ะาำๅ]/u.test(after);
}

function longestStart(text: string, fits: (line: string) => boolean): string {
  let start = "";
  let good = "";

  for (const { segment } of letters.segment(text)) {
    if (start !== "" && mayCut(start, segment)) good = start;
    if (good !== "" && !fits(start + segment)) return good;
    start += segment;
  }

  return text;
}
