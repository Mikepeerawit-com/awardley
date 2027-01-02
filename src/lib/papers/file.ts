import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import PDFDocument from "pdfkit";

import {
  paperWords,
  type Paper,
  type PaperPictures,
  type PaperSigner,
  type Words,
} from "./paper";
import { putPicture } from "./put-picture";
import { linesOf } from "./text-lines";

/**
 * **The one place a finished paper becomes a PDF**, for every kind of paper: its words and
 * figures go in, its bytes come out. It adds nothing up and looks nothing up.
 *
 * It is the page beside the form (`components/papers/paper-page.tsx`) on A4: the same order, the
 * same measures in `em`, the same words. What only a file has is its second page. The column heads
 * stand again on each, at least one line goes with the totals, and the totals and the signatures
 * are never parted. A note too long to stand between those two goes before them.
 */
export async function paperFile(
  paper: Paper,
  pictures: PaperPictures<Uint8Array>,
): Promise<Uint8Array> {
  const [regular, bold] = await Promise.all([
    font("Sarabun-Regular.ttf"),
    font("Sarabun-Bold.ttf"),
  ]);
  const title = [paper.title.en, paper.number].filter(Boolean).join(" ");
  const doc = new PDFDocument({
    size: [sheet.width, sheet.height],
    margin: 0,
    bufferPages: true,
    autoFirstPage: false,
    lang: "th",
    displayTitle: true,
    // A title, and no name: it goes to somebody else's computer.
    info: { Title: title, Producer: "Awardley", Creator: "Awardley" },
  });
  const parts: Buffer[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(parts))));
    doc.on("error", reject);
  });

  doc.registerFont("regular", regular);
  doc.registerFont("bold", bold);

  const has = { regular: coverOf(doc, "regular"), bold: coverOf(doc, "bold") };

  // 8 MB, so only for a paper with a character that the first one has no shape for.
  if ([...wordsOf(paper)].some((letter) => !has.regular(letter))) {
    doc.registerFont("other", await font("NotoSansSC-Regular.otf"));
    draw(doc, paper, pictures, has, coverOf(doc, "other"));
  } else {
    draw(doc, paper, pictures, has, () => false);
  }

  doc.end();

  return done;
}

type Doc = PDFKit.PDFDocument;
type Has = (letter: string) => boolean;
type Look = { size?: number; bold?: boolean; color?: string };
type Line = { text: string; look: Look };

const sheet = { width: 595.28, height: 841.89 };
/** The page's own text size, 1.52% of its width, which every other length is told in. */
const em = sheet.width * 0.0152;
const edge = 5 * em;
const leading = 1.55;
const inner = sheet.width - 2 * edge;
const right = edge + inner;
/** The number and the page stand under this, on every page. */
const foot = sheet.height - edge - 2.2 * em;

const ink = "#1d1d1f";
const quiet = "#6b6b70";

function draw(
  doc: Doc,
  paper: Paper,
  pictures: PaperPictures<Uint8Array>,
  has: { regular: Has; bold: Has },
  otherHas: Has,
) {
  let y = edge;

  /** The text in stretches of one font each. One that no font has a shape for stays, as a box. */
  function runs(text: string, { size = 1, bold = false }: Look) {
    const own = bold ? "bold" : "regular";
    const found: { font: string; text: string; width: number }[] = [];

    for (const letter of text) {
      const name = has[own](letter) || !otherHas(letter) ? own : "other";
      const last = found.at(-1);

      if (last?.font === name) last.text += letter;
      else found.push({ font: name, text: letter, width: 0 });
    }

    for (const run of found) {
      run.width = doc
        .font(run.font)
        .fontSize(size * em)
        .widthOfString(run.text);
    }

    return found;
  }

  const widthOf = (text: string, look: Look = {}) =>
    runs(text, look).reduce((sum, { width }) => sum + width, 0);

  const wrapped = (text: string, width: number, look: Look = {}): Line[] =>
    linesOf(text, (part) => widthOf(part, look) <= width).map((line) => ({ text: line, look }));

  const heightOf = (lines: Line[]) =>
    lines.reduce((sum, { look }) => sum + (look.size ?? 1) * em * leading, 0);

  /** One line, its top at `top`. */
  function put(text: string, x: number, top: number, look: Look = {}, align = "left") {
    const size = (look.size ?? 1) * em;
    const all = runs(text, look);
    const width = all.reduce((sum, run) => sum + run.width, 0);
    let at = align === "right" ? x - width : align === "center" ? x - width / 2 : x;

    for (const run of all) {
      doc
        .font(run.font)
        .fontSize(size)
        .fillColor(look.color ?? ink)
        // On one baseline, whichever font it is in.
        .text(run.text, at, top + size * (leading / 2 + 0.34), {
          lineBreak: false,
          baseline: "alphabetic",
        });
      at += run.width;
    }

    return at;
  }

  function putAll(lines: Line[], x: number, top: number, align = "left") {
    for (const line of lines) {
      put(line.text, x, top, line.look, align);
      top += heightOf([line]);
    }

    return top;
  }

  function rule(x: number, to: number, at: number, color: string, width = 0.75) {
    doc.moveTo(x, at).lineTo(to, at).lineWidth(width).strokeColor(color).stroke();
  }

  function newPage() {
    doc.addPage();
    y = edge;

    if (!paper.sample) return;

    doc.save().rotate(-28, { origin: [sheet.width / 2, sheet.height / 2] });
    put(paperWords.sample.th, sheet.width / 2, sheet.height / 2 - 12 * em, mark, "center");
    put(paperWords.sample.en, sheet.width / 2, sheet.height / 2 - 1 * em, mark, "center");
    doc.restore();
  }

  function head() {
    const split = edge + 0.62 * inner;
    const leftWidth = split - edge - 5 * em;
    const { company, to } = paper;

    if (pictures.logo) {
      putPicture(doc, pictures.logo, edge, y, leftWidth, 6 * em);
      y += 7.5 * em;
    }

    function party(name: string, branch: string) {
      const lines = wrapped(name, leftWidth, { bold: true });
      const last = lines.pop();

      y = putAll(lines, edge, y);
      if (last === undefined) return;

      const aside = branch === "" ? "" : ` (${branch})`;

      if (widthOf(last.text, last.look) + widthOf(aside) <= leftWidth) {
        put(aside, put(last.text, edge, y, last.look), y);
        y += heightOf([last]);
      } else {
        y = putAll([last, ...wrapped(aside.trim(), leftWidth)], edge, y);
      }
    }
    const say = (text: string, look: Look = {}) => {
      if (text !== "") y = putAll(wrapped(text, leftWidth, look), edge, y);
    };
    const taxNumber = (number: string) =>
      say(number === "" ? "" : `${paperWords.taxNumber.th} ${number}`);

    party(company.nameTh || company.nameEn, company.branch);
    if (company.nameTh && company.nameEn) say(company.nameEn, small);
    say(company.addressTh || company.addressEn);
    if (company.addressTh && company.addressEn) say(company.addressEn, small);
    taxNumber(company.taxNumber);
    y += 1.5 * em;
    say(both(to.label), { color: quiet });
    party(to.name, to.branch);
    say(to.address);
    taxNumber(to.taxNumber);

    const facts = [
      { label: paperWords.number, value: paper.number ?? "–" },
      ...paper.facts,
    ].map(({ label, value }) => ({ label: both(label), value }));
    const labels = Math.max(...facts.map(({ label }) => widthOf(label))) + 1.5 * em;
    let top = edge;

    put(paper.title.th, split, top, { size: 2.1, bold: true });
    top += 2.1 * 1.35 * em;
    put(paper.title.en, split, top, { size: 1.1, color: quiet });
    top += (1.1 * leading + 0.7) * em;
    rule(split, right, top, ink);
    top += 0.7 * em;

    for (const { label, value } of facts) {
      put(label, split, top, { color: quiet });
      top = putAll(wrapped(value, right - split - labels), split + labels, top);
    }

    y = Math.max(y, top) + 2 * em;
  }

  const columns = measure();

  function measure() {
    const widest = (of: (line: Paper["lines"][number]) => string, words: Words) =>
      Math.max(
        widthOf(words.th, { bold: true }),
        widthOf(words.en, { size: 0.85 }),
        ...paper.lines.map((line) => widthOf(of(line))),
      );
    const gap = 1.2 * em;
    const amount = Math.max(
      0.16 * inner,
      widest((line) => line.amount, paperWords.amount) + gap,
    );
    const price = Math.max(0.15 * inner, widest((line) => line.price, paperWords.price) + gap);
    const unit = Math.min(
      0.16 * inner,
      Math.max(0.1 * inner, widest((line) => line.unit, paperWords.unit) + gap),
    );
    const quantity = Math.max(
      0.08 * inner,
      widest((line) => line.quantity, paperWords.quantity),
    );
    const number = Math.max(0.05 * inner, widthOf(String(paper.lines.length)) + gap);
    const priceRight = right - amount;
    const unitLeft = priceRight - price - unit + gap;
    const quantityRight = unitLeft - 0.8 * em;

    return {
      name: edge + number,
      nameWidth: quantityRight - quantity - gap - edge - number,
      quantityRight,
      unitLeft,
      unitWidth: unit - gap,
      priceRight,
    };
  }

  const headsHeight = (1 + 0.5 + 0.5) * em + 0.85 * leading * em + 0.55 * em;

  function heads() {
    const top = y + 0.5 * em;
    const under = top + leading * em;
    const one = (words: Words, x: number, align = "left") => {
      put(words.th, x, top, { bold: true }, align);
      put(words.en, x, under, { size: 0.85, color: quiet }, align);
    };

    rule(edge, right, y, ink);
    put("#", edge, under - 0.1 * em, { bold: true });
    one(paperWords.item, columns.name);
    one(paperWords.quantity, columns.quantityRight, "right");
    one(paperWords.unit, columns.unitLeft);
    one(paperWords.price, columns.priceRight, "right");
    one(paperWords.amount, right, "right");
    y += headsHeight;
    rule(edge, right, y, "#b9b9bf");
  }

  const rows = paper.lines.map((line) => {
    const name = [
      ...wrapped(line.name, columns.nameWidth),
      ...(line.instead === null
        ? []
        : wrapped(`${both(paperWords.instead)}: ${line.instead}`, columns.nameWidth, small)),
    ];
    const unit = wrapped(line.unit, columns.unitWidth);

    return {
      line,
      name,
      unit,
      height: Math.max(heightOf(name), heightOf(unit)),
    };
  });
  /** Over and under each line. Closer when it takes more than one page. */
  let air = 0.6 * em;

  function row({ line, name, unit, height }: (typeof rows)[number]) {
    let top = y + air;
    let rest = name;

    put(String(line.number), edge, top);
    put(line.quantity, columns.quantityRight, top, {}, "right");
    putAll(unit, columns.unitLeft, top);
    put(line.price, columns.priceRight, top, {}, "right");
    put(line.amount, right, top, {}, "right");

    // Longer than a whole page, and only then, a name goes on overleaf.
    while (top + heightOf(rest) + air > foot && height + 2 * air > fresh) {
      const fits = Math.max(1, Math.floor((foot - air - top) / (leading * em)));

      putAll(rest.slice(0, fits), columns.name, top);
      rest = rest.slice(fits);
      newPage();
      heads();
      top = y + air;
      height = heightOf(rest);
    }

    putAll(rest, columns.name, top);
    y = top + height + air;
    rule(edge, right, y, "#dfdfe3", 0.5);
  }

  // What stands under the lines, measured before any of it is drawn.
  const half = (inner - 8 * em) / 2;
  const totalsWidth = Math.max(
    0.47 * inner,
    ...paper.totals.map(
      ({ label, amount }) => widthOf(`${label.th} ${label.en}`) + 2 * em + widthOf(amount),
    ),
  );
  const totalsLeft = right - totalsWidth;
  const words =
    paper.inWords === null ? [] : wrapped(`(${paper.inWords})`, inner - totalsWidth - 2 * em);
  const note = paper.note === "" ? [] : wrapped(paper.note, inner);
  const noteHeight = note.length === 0 ? 0 : 2 * em + leading * em + heightOf(note);
  const onBehalf = paper.signers.map(({ onBehalfOf }) =>
    wrapped(`${paperWords.onBehalfOf.th} ${onBehalfOf}`, half),
  );
  const totalRow = (leading + 0.5) * em;
  const totalsHeight =
    1.5 * em +
    paper.totals.length * totalRow +
    0.5 * em +
    Math.max(1.1 * leading * em, heightOf(words));
  const signersHeight = Math.max(...onBehalf.map(heightOf)) + (7 + 0.4 + 0.9 * leading) * em;
  /** The totals and the signatures, which are never parted. */
  const closing = totalsHeight + 3 * em + signersHeight;
  const fresh = foot - edge - headsHeight;
  const lastRow = (rows.at(-1)?.height ?? 0) + 2 * air;
  const noteFirst = closing + noteHeight + lastRow > fresh;
  const after = closing + (noteFirst ? 0 : noteHeight);

  /** What is over and under the lines, for where they begin. */
  function space() {
    const begin = y + headsHeight + closing + noteHeight;

    air = 0.6 * em;
    if (rows.reduce((sum, { height }) => sum + height + 2 * air, begin) > foot) air = 0.3 * em;
  }

  /** Whether a line that would begin at `top` goes on the next page. */
  function isOverleaf(index: number, top: number) {
    if (rows.length === 0) return false;

    const own = rows[index].height + 2 * air;
    // The last line goes with the totals, so that no page has them alone.
    const under = index === rows.length - 1 && !noteFirst ? after : 0;

    return top + own + under > foot && own <= fresh;
  }

  function noteHere() {
    if (note.length === 0) return;

    if (y + (2 + 2 * leading) * em > foot) newPage();
    else y += 2 * em;
    put(both(paperWords.note), edge, y, { color: quiet });
    y += leading * em;

    for (const line of note) {
      if (y + heightOf([line]) > foot) newPage();
      y = putAll([line], edge, y);
    }
  }

  function totals() {
    y += 1.5 * em;

    for (const { label, amount } of paper.totals) {
      put(` ${label.en}`, put(label.th, totalsLeft, y), y, { color: quiet });
      put(amount, right, y, {}, "right");
      y += totalRow;
    }

    rule(totalsLeft, right, y, ink);
    y += 0.5 * em;

    const { label, amount } = paper.total;
    const after = put(label.th, totalsLeft, y, { size: 1.1, bold: true });

    put(` ${label.en}`, after, y, { size: 1.1, color: quiet });
    put(amount, right, y, { size: 1.1, bold: true }, "right");
    putAll(words, edge, y + 0.07 * em);
    y += Math.max(1.1 * leading * em, heightOf(words));
  }

  function signer({ role }: PaperSigner, behalf: Line[], x: number, signs: boolean) {
    const line = foot - (0.4 + 0.9 * leading) * em;
    const each = (half - 2 * em) / 2;

    putAll(behalf, x, foot - signersHeight);

    if (signs && pictures.signature) {
      putPicture(doc, pictures.signature, x, line - 5 * em, each, 5 * em);
    }
    if (signs && pictures.stamp) {
      putPicture(
        doc,
        pictures.stamp,
        x + 0.3 * half,
        line - 6.5 * em,
        half / 2,
        6.5 * em,
        "right",
      );
    }

    for (const [at, label] of [
      [x, role],
      [x + each + 2 * em, paperWords.date],
    ] as const) {
      rule(at, at + each, line, "#85858c");
      put(both(label), at + each / 2, line + 0.4 * em, { size: 0.9 }, "center");
    }
  }

  newPage();
  head();
  space();
  // The heads go with the first line, so that no page has them alone.
  if (y + headsHeight + 4 * em > foot || isOverleaf(0, y + headsHeight)) {
    newPage();
    space();
  }
  heads();

  rows.forEach((each, index) => {
    if (isOverleaf(index, y)) {
      newPage();
      heads();
    }
    row(each);
  });

  if (noteFirst) noteHere();
  if (y + after > foot) newPage();
  totals();
  if (!noteFirst) noteHere();
  signer(paper.signers[0], onBehalf[0], edge, false);
  signer(paper.signers[1], onBehalf[1], edge + half + 8 * em, true);

  const { count } = doc.bufferedPageRange();

  for (let page = 0; page < count; page++) {
    doc.switchToPage(page);

    const place = `${paperWords.page.th} ${page + 1}/${count}`;

    put(
      paper.number === null ? place : `${paper.number}, ${place}`,
      right,
      sheet.height - edge - 0.9 * leading * em,
      { size: 0.9, color: quiet },
      "right",
    );
  }
}

const small: Look = { size: 0.9, color: quiet };
const mark: Look = { size: 9, bold: true, color: "#ebecef" };

const both = ({ th, en }: Words) => (en === "" ? th : `${th} / ${en}`);

/** Whether a font has a shape for a letter. PDFKit knows and has no word for it. */
function coverOf(doc: Doc, name: string): Has {
  const { _font } = doc.font(name) as unknown as {
    _font: { font: { hasGlyphForCodePoint(codePoint: number): boolean } };
  };

  return (letter) => _font.font.hasGlyphForCodePoint(letter.codePointAt(0)!);
}

/** Every letter on a paper, as it is drawn. */
function wordsOf(paper: Paper): Set<string> {
  const letters = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      for (const line of linesOf(value, () => true))
        for (const letter of line) letters.add(letter);
    } else if (value !== null && typeof value === "object") Object.values(value).forEach(visit);
  };

  visit(paper);

  return letters;
}

const read = new Map<string, Promise<Buffer>>();

/** Kept once read. `next.config.ts` says that the files go along to the server. */
function font(name: string): Promise<Buffer> {
  const known = read.get(name);

  if (known) return known;

  const reading = readFile(path.join(process.cwd(), "src/lib/papers/fonts", name));

  read.set(name, reading);
  reading.catch(() => read.delete(name));

  return reading;
}
