import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import PDFDocument from "pdfkit";

import {
  acrossColor,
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
 * are never parted. A note too long to stand between those two goes before them. A paper that says
 * which copies there are of it is in the file once as each, with pages counted for itself. One that
 * says how it goes on has its whole head on every page, and those words on each but the last. Where
 * that head is too tall for it, who it is from and to goes across the page under the title, closer.
 */
export async function paperFile(
  paper: Paper,
  pictures: PaperPictures<Uint8Array>,
): Promise<Uint8Array> {
  const [regular, bold] = await Promise.all([
    font("Sarabun-Regular.ttf"),
    font("Sarabun-Bold.ttf"),
  ]);
  const isEnglish = paper.title.en === "";
  const title = [isEnglish ? paper.title.th.replace("\n", " ") : paper.title.en, paper.number]
    .filter(Boolean)
    .join(" ");
  const doc = new PDFDocument({
    size: [sheet.width, sheet.height],
    margin: 0,
    bufferPages: true,
    autoFirstPage: false,
    lang: isEnglish ? "en" : "th",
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

  let otherHas: Has = () => false;

  // 8 MB, so only for a paper with a character that the first one has no shape for.
  if ([...wordsOf(paper)].some((letter) => !has.regular(letter))) {
    doc.registerFont("other", await font("NotoSansSC-Regular.otf"));
    otherHas = coverOf(doc, "other");
  }

  for (const copy of paper.copies ?? [null]) draw(doc, paper, copy, pictures, has, otherHas);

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
  copy: Words | null,
  pictures: PaperPictures<Uint8Array>,
  has: { regular: Has; bold: Has },
  otherHas: Has,
) {
  const named = paper.words ?? paperWords;
  const before = doc.bufferedPageRange().count;
  let y = edge;
  /** How much of every page the head takes: none, where only the first has it. */
  let again = 0;
  /** The size of the text across the page, where the head is too tall as it is drawn otherwise. */
  let across: number | null = null;
  /** Nothing is drawn, only how far down it would come. */
  let isMeasuring = false;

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
      if (!isMeasuring) {
        doc
          .font(run.font)
          .fontSize(size)
          .fillColor(look.color ?? ink)
          // On one baseline, whichever font it is in.
          .text(run.text, at, top + size * (leading / 2 + 0.34), {
            lineBreak: false,
            baseline: "alphabetic",
          });
      }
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
    if (isMeasuring) return;

    doc.moveTo(x, at).lineTo(to, at).lineWidth(width).strokeColor(color).stroke();
  }

  function newPage() {
    doc.addPage();
    y = edge;

    const words = paper.across ?? (paper.sample ? named.sample : null);

    if (words !== null) {
      const look = { ...mark, color: paper.across ? acrossColor : mark.color };

      doc.save().rotate(-28, { origin: [sheet.width / 2, sheet.height / 2] });
      put(words.th, sheet.width / 2, sheet.height / 2 - 12 * em, look, "center");
      put(words.en, sheet.width / 2, sheet.height / 2 - 1 * em, look, "center");
      doc.restore();
    }
    if (again > 0) head();
  }

  function head() {
    const split = edge + (copy ? 0.56 : 0.62) * inner;
    const beside = split - edge - 5 * em;
    const leftWidth = across === null ? beside : inner;
    const size = across ?? 1;
    const { company, to } = paper;

    if (pictures.logo) {
      if (!isMeasuring) putPicture(doc, pictures.logo, edge, y, beside, 6 * em);
      y += 7.5 * em;
    }
    if (across !== null) y = Math.max(y, titleAndFacts(split)) + 1 * em;

    function party(name: string, branch: string) {
      const lines = wrapped(name, leftWidth, { bold: true, size });
      const last = lines.pop();

      y = putAll(lines, edge, y);
      if (last === undefined) return;

      const aside = branch === "" ? "" : ` (${branch})`;

      if (widthOf(last.text, last.look) + widthOf(aside, { size }) <= leftWidth) {
        put(aside, put(last.text, edge, y, last.look), y, { size });
        y += heightOf([last]);
      } else {
        y = putAll([last, ...wrapped(aside.trim(), leftWidth, { size })], edge, y);
      }
    }
    const say = (text: string, look: Look = {}) => {
      const said = across === null ? text : text.replace(/\s*\n\s*/g, " ");

      if (text === "") return;
      y = putAll(wrapped(said, leftWidth, { ...look, size: (look.size ?? 1) * size }), edge, y);
    };
    const taxNumber = (number: string) =>
      say(number === "" ? "" : `${named.taxNumber.th} ${number}`);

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
    if (across === null) y = Math.max(y, titleAndFacts(split));
    y += 2 * em;
  }

  /** At the top, from `split` to the right. Answers where it ends. */
  function titleAndFacts(split: number): number {
    const facts = [
      { label: named.number, value: paper.number ?? "–" },
      ...paper.facts,
    ].map(({ label, value }) => ({ label: both(label), value }));
    const labels = Math.max(...facts.map(({ label }) => widthOf(label))) + 1.5 * em;
    let top = edge;

    if (copy) {
      put(both(copy), right, top, { bold: true }, "right");
      top += leading * em;
    }

    // Three titles in one are smaller, and may still take two lines.
    const title = { size: copy ? 1.6 : 2.1, bold: true };

    for (const { text } of wrapped(paper.title.th, right - split, title)) {
      put(text, split, top, title);
      top += title.size * 1.35 * em;
    }
    if (paper.title.en !== "") {
      put(paper.title.en, split, top, { size: 1.1, color: quiet });
      top += 1.1 * leading * em;
    }
    top += 0.7 * em;
    rule(split, right, top, ink);
    top += 0.7 * em;

    for (const { label, value } of facts) {
      put(label, split, top, { color: quiet });
      top = putAll(wrapped(value, right - split - labels), split + labels, top);
    }

    return top;
  }

  const isOfInvoices = paper.lists === "invoices";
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
      widest((line) => line.amount, named.amount) + gap,
    );
    const price = isOfInvoices
      ? 0
      : Math.max(0.15 * inner, widest((line) => line.price, named.price) + gap);
    const unit = Math.min(
      0.16 * inner,
      Math.max(0.1 * inner, widest((line) => line.unit, named.unit) + gap),
    );
    const quantity = isOfInvoices
      ? 0
      : Math.max(
          0.08 * inner,
          widest((line) => line.quantity, named.quantity),
        );
    const number = paper.words
      ? Math.min(0.15 * inner, widest((line) => String(line.number), named.line) + gap)
      : Math.max(0.05 * inner, widthOf(String(paper.lines.length)) + gap);
    const priceRight = right - amount;
    const unitLeft = priceRight - price - unit + gap;
    const quantityRight = unitLeft - 0.8 * em;

    return {
      numberWidth: number - gap,
      name: edge + number,
      nameWidth: quantityRight - quantity - gap - edge - number,
      quantityRight,
      unitLeft,
      unitWidth: unit - gap,
      priceRight,
    };
  }

  const headsHeight =
    (1 + 0.5 + 0.5) * em + (named.item.en === "" ? 0 : 0.85 * leading * em) + 0.55 * em;

  function heads() {
    const top = y + 0.5 * em;
    const under = top + leading * em;
    const one = (words: Words, x: number, align = "left") => {
      put(words.th, x, top, { bold: true }, align);
      put(words.en, x, under, { size: 0.85, color: quiet }, align);
    };

    rule(edge, right, y, ink);
    if (paper.words) one(named.line, edge);
    else put(named.line.th, edge, under - 0.1 * em, { bold: true });
    one(named.item, columns.name);
    if (!isOfInvoices) one(named.quantity, columns.quantityRight, "right");
    if (isOfInvoices) one(named.unit, columns.priceRight, "right");
    else one(named.unit, columns.unitLeft);
    if (!isOfInvoices) one(named.price, columns.priceRight, "right");
    one(named.amount, right, "right");
    y += headsHeight;
    rule(edge, right, y, "#b9b9bf");
  }

  const rows = paper.lines.map((line) => {
    const name = [
      ...wrapped(line.name, columns.nameWidth),
      ...(line.theirs ? wrapped(line.theirs, columns.nameWidth, small) : []),
      ...(line.instead === null
        ? []
        : wrapped(`${both(named.instead)}: ${line.instead}`, columns.nameWidth, small)),
    ];
    const unit = wrapped(line.unit, columns.unitWidth);
    const number = paper.words
      ? wrapped(String(line.number), columns.numberWidth)
      : [{ text: String(line.number), look: {} }];

    return {
      line,
      number,
      name,
      unit,
      height: Math.max(heightOf(number), heightOf(name), heightOf(unit)),
    };
  });
  /** Over and under each line. Closer when it takes more than one page. */
  let air = 0.6 * em;

  function row({ line, number, name, unit, height }: (typeof rows)[number]) {
    let top = y + air;
    let rest = name;

    putAll(number, edge, top);
    put(line.quantity, columns.quantityRight, top, {}, "right");
    if (!isOfInvoices) putAll(unit, columns.unitLeft, top);
    put(isOfInvoices ? line.unit : line.price, columns.priceRight, top, {}, "right");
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
  const isThree = paper.signers.length !== 2;
  const places = isThree ? 3 : 2;
  const between = isThree ? 3.5 * em : 8 * em;
  /** As wide as each signs. */
  const each = (inner - between * (places - 1)) / places;
  const totalsWidth = Math.max(
    0.47 * inner,
    ...[...paper.totals, ...(paper.madeOf ?? [])].map(
      ({ label, amount }) => widthOf(`${label.th} ${label.en}`) + 2 * em + widthOf(amount),
    ),
  );
  const totalsLeft = right - totalsWidth;
  const words =
    paper.inWords === null ? [] : wrapped(`(${paper.inWords})`, inner - totalsWidth - 2 * em);
  const notes = [
    ...(paper.payTo ? [paper.payTo] : []),
    ...(paper.note === "" ? [] : [{ label: named.note, text: paper.note }]),
  ].map(({ label, text }) => ({ label, lines: wrapped(text, inner) }));
  const noteHeight = notes.reduce(
    (sum, { lines }) => sum + 2 * em + leading * em + heightOf(lines),
    0,
  );
  const onBehalf = paper.signers.map(({ onBehalfOf }) =>
    onBehalfOf === ""
      ? []
      : wrapped(`${named.onBehalfOf.th} ${onBehalfOf}`, isThree ? inner / 2 : each),
  );
  const totalRow = (leading + 0.5) * em;
  const madeOf = paper.madeOf ?? [];
  const totalsHeight =
    1.5 * em +
    paper.totals.length * totalRow +
    0.5 * em +
    Math.max(1.1 * leading * em, heightOf(words)) +
    madeOf.length * totalRow;
  /** Under the line somebody signs on: who, and for three the day as well. */
  const underLine = (0.4 + (isThree ? 2 : 1) * 0.9 * leading) * em;
  const signersHeight = Math.max(...onBehalf.map(heightOf)) + 7 * em + underLine;
  /** The totals and the signatures, which are never parted. */
  const closing = totalsHeight + 3 * em + signersHeight;

  const lastRow = (rows.at(-1)?.height ?? 0) + 2 * air;

  /** Whether the head leaves a page room for the totals, the signatures and `more`. */
  function leavesRoom(size: number | null, more: number): boolean {
    isMeasuring = true;
    across = size;
    y = edge;
    head();
    isMeasuring = false;

    return y + headsHeight + closing + more <= foot;
  }

  // With the last line and the note if it can be, and otherwise with one line. At the smallest of
  // these there is room for the longest names and addresses that can be saved.
  if (paper.goesOn && ![null, 1].some((size) => leavesRoom(size, lastRow + noteHeight))) {
    [null, 1, 0.9, 0.8, 0.7, 0.6].some((size) => leavesRoom(size, 4 * em));
  }

  newPage();
  head();
  if (paper.goesOn) again = y - edge;

  const fresh = foot - edge - again - headsHeight;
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

  function notesHere() {
    for (const { label, lines } of notes) {
      if (y + (2 + 2 * leading) * em > foot) newPage();
      else y += 2 * em;
      put(both(label), edge, y, { color: quiet });
      y += leading * em;

      for (const line of lines) {
        if (y + heightOf([line]) > foot) newPage();
        y = putAll([line], edge, y);
      }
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

    for (const { label, amount } of madeOf) {
      y += totalRow - leading * em;
      put(` ${label.en}`, put(label.th, totalsLeft, y), y, { color: quiet });
      put(amount, right, y, {}, "right");
      y += leading * em;
    }
  }

  function signer({ role }: PaperSigner, index: number) {
    const x = edge + (places - paper.signers.length + index) * (each + between);
    const line = foot - underLine;
    const signs = index === paper.signers.length - 1;
    const width = (each - 2 * em) / 2;

    if (isThree) putAll(onBehalf[index], right, foot - signersHeight, "right");
    else putAll(onBehalf[index], x, foot - signersHeight);

    if (signs && pictures.signature) {
      putPicture(doc, pictures.signature, x, line - 5 * em, width, 5 * em);
    }
    if (signs && pictures.stamp) {
      putPicture(
        doc,
        pictures.stamp,
        x + 0.3 * each,
        line - 6.5 * em,
        each / 2,
        6.5 * em,
        "right",
      );
    }

    if (isThree) {
      const middle = x + each / 2;
      const day = `${both(named.date)} ......../......../........`;

      rule(x, x + each, line, "#85858c");
      put(both(role), middle, line + 0.4 * em, { size: 0.9 }, "center");
      put(day, middle, line + (0.4 + 0.9 * leading) * em, { size: 0.9 }, "center");

      return;
    }

    for (const [at, label] of [
      [x, role],
      [x + width + 2 * em, named.date],
    ] as const) {
      rule(at, at + width, line, "#85858c");
      put(both(label), at + width / 2, line + 0.4 * em, { size: 0.9 }, "center");
    }
  }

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

  if (noteFirst) notesHere();
  if (y + after > foot) newPage();
  totals();
  if (!noteFirst) notesHere();
  paper.signers.forEach(signer);

  const count = doc.bufferedPageRange().count - before;

  for (let page = 0; page < count; page++) {
    doc.switchToPage(before + page);

    const place = `${named.page.th} ${page + 1}/${count}`;
    const under = sheet.height - edge - 0.9 * leading * em;

    put(
      paper.number === null ? place : `${paper.number}, ${place}`,
      right,
      under,
      { size: 0.9, color: quiet },
      "right",
    );
    if (paper.goesOn && page + 1 < count) put(both(paper.goesOn), edge, under, { size: 0.9 });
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
