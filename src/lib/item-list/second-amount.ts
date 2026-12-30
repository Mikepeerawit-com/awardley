import { fieldLimits, plainForms } from "./lines";
import { isUnit, unitKind } from "./words";

/**
 * Whether a line that says how many goes on to say it again. **One question, and it only ever
 * marks a line**: no answer given here changes which number the reader takes.
 */

/** An amount with no figure in it: `ten boxes`, `十盒`, `TBC`. */
export const amountInWords =
  /^(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|dozen|several|few|some|a|to|or|and|tb[acd])\b[\s-]*|[一二两兩三四五六七八九十百千几幾至到或]+|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่|ร้อย|พัน|ถึง|หรือ)+|若干|待定|\?+)+/i;

/** What joins a second count to the first in a line that starts with them. */
const joined = /^\s*\(?\s*(?:(?:or|and|plus)(?![a-z])|[+&/]|或者?|和|及|加|หรือ|และ|กับ|บวก)\s*/i;

/** "10 boxes or 20 of gloves", "10 boxes (or two packs) of gloves": what follows the first unit. */
export function goesOnCounting(rest: string): boolean {
  const joint = joined.exec(rest)?.[0];

  if (joint === undefined) return false;

  const next = rest.slice(joint.length);

  return /^\d[\d,.]*\s*(?:$|\)|of(?![a-z]))/i.test(next) || unitOfAmountInWords(next) !== null;
}

/** What joins two amounts: one or the other, the two together, or a stroke, which may be either. */
const joints = [
  { joint: "or", words: /(?<![a-z])or(?![a-z])|或者?|หรือ/g },
  { joint: "and", words: /(?<![a-z])(?:and|plus|then)(?![a-z])|[+&]|和|及|加|และ|กับ|บวก/g },
  { joint: "stroke", words: /\//g },
] as const;

/** The same, right before a figure and without the stroke. */
const joinedTo = /(?:(?<![a-z])(?:or|and|plus|then)|[+&]|或者?|和|及|加|หรือ|และ|กับ|บวก)\s*$/;

/** Right before a figure that stands in the place of another. */
const eitherOr = /(?:(?<![a-z])or|\/|或者?|หรือ)\s*$/;

/** Where a unit ends that is written against the next word: `50个或20盒`, `50 ชิ้นหรือ`. */
const unitEnd = /[+&=×*]|或|和|及|加|每|共|หรือ|และ|กับ|(?<![a-z])(?:or|and|plus|then|to|x)(?![a-z])/;

/** `size 7 or 8`, `尺码7或8`, `REF 1204 or 1205`: figures that say which one, and not how many. */
const sizes =
  /(?:(?<![a-z])(?:sizes?|nos?|numbers?|types?|models?|grades?|gauges?|class|ref|code|item|cat|lot)(?![a-z])|尺[码碼寸]|[型规規货貨编編批][号號格]|เบอร์|ขนาด|ไซ[สซ]์|รุ่น|รหัส)[.:;]?\s*(?:\d[\d.]*(?![\d.])[\s,;/&-]*(?:(?:or|and|或|和|หรือ|และ)\s*)?)*$/;

/** `3 or 4 ply`, `14 or 16 Fr`: what a grade is counted in, and never goods. */
const grade = /^(?:ply|fr|ga|gauge|mil|mesh|[层層号號码碼寸]|ชั้น|เบอร์|%)/;

/** Before a count, what makes it a part of a pack: `box of 50 pcs`, `每盒50个`. */
const perPackBefore =
  /(?:(?<![a-z])(?:of|per|each|every|in|with|containing|pack(?:ed|ing|aging)?(?: size)?|inner)[.:;]?|[=@]|包[装裝][:;]?|每[^\s\d]?|(?<!แ)ละ|ต่อ|มี|บรรจุ|含|内|[装裝])\s*$/;

/** After a count, the same: `50 pcs/box`, `20 boxes per carton`, `20盒一箱`. */
const perPackAfter =
  /^\s*(?:\/\s*(?:(?!\s|\d|x*[sml](?![a-z]))|1\s*(?=[^\s\d.,]))|(?:x|per|each|ea|every|an?|in)(?![a-z])|[×*=]|[一每装裝]|ต่อ)/;

/** Between two figures of one pack size, `10 x 50`, `50-60`, or before the sum of them. */
const samePack = /(?:(?<![a-z])(?:to|by|x|total)|[×*~(-]|至|到|共|ถึง|รวม)\s*$/;

/** A figure and the word that follows it: one count, in the text of a pack size. */
type Count = { value: number; unit: string; before: string; after: string };

function countsIn(text: string): Count[] {
  return [...text.matchAll(/(?<![a-wyz\d.])\d(?:[\d,.]*\d)?/g)].map(({ 0: figure, index }) => {
    const rest = text.slice(index + figure.length);
    const written = /^\s*([^\s\d,;:/()]*)/.exec(rest);
    const before = text.slice(0, index);
    // "or 20 small packs".
    const described = eitherOr.test(before) ? /^\s*[a-z]+\s+([a-z]+)/.exec(rest)?.[1] : undefined;
    const next = (written?.[1] ?? "").split(unitEnd)[0];
    const unit =
      described !== undefined &&
      !isUnit(next, { measures: true }) &&
      !grade.test(next) &&
      isUnit(described, { measures: false })
        ? described
        : next;

    return {
      value: Number(figure.replace(/,/g, "")),
      unit,
      before,
      after: rest.slice(rest.indexOf(unit) + unit.length),
    };
  });
}

/** Whether a count says how many go in something else: `100 boxes (20 boxes per carton)`. */
function isPerPack({ unit, before, after }: Count): boolean {
  if (perPackBefore.test(before) || perPackAfter.test(after)) return true;

  // "box 50 pcs", "1箱20盒", "50 pcs box". With a figure of its own it is another count.
  const holds = (word: string) =>
    isUnit(word, { measures: false }) && unitKind(word) !== unitKind(unit);
  const [, container = "", stroke = ""] =
    /([^\s\d,;:/()+&]+)\s*(\/?)[:;]?\s*$/.exec(before) ?? [];
  const own = /\d[\d.,]*$/.exec(before.slice(0, before.lastIndexOf(container)).trimEnd())?.[0];

  if ((own === "1" || (own === undefined && stroke === "")) && holds(container.replace(/^一/, ""))) {
    return true;
  }

  return holds(/^\s+([^\s\d,;:/()+&]+)/.exec(after)?.[1] ?? "");
}

/** `twenty boxes`, `二十盒`: the unit of an amount in words, or null where there is none. */
function unitOfAmountInWords(text: string): string | null {
  const words = amountInWords.exec(text)?.[0] ?? "";
  const unit = /^[^\s\d,;:/()]*/.exec(text.slice(words.length).trim())?.[0] ?? "";

  return words !== "" && isUnit(unit, { measures: false }) ? unit : null;
}

/**
 * Whether what follows a quantity names a second amount to order, as `boxes of 50 or 20
 * boxes` and `盒（50个/20盒）` do. Which of the two is meant is not for this app to choose.
 *
 * What is in the pack is not one: `boxes of 50 pcs`, `sets (1 gown + 2 vials)`, `boxes (size
 * 7 or 8)`. Where the words can be taken both ways, it is taken for a second amount.
 */
export function namesAnotherAmount(quantity: string, unit: string): boolean {
  const plain = plainForms(unit)
    .toLowerCase()
    // `、` lists, as it does in a plain line, and `1 000 pcs` is one number.
    .replace(/、/g, ";")
    .replace(/(?<=\d) (?=\d{3}(?!\d))/g, "");
  const [, word = "", after, inside] =
    /^([^\s\d,;:()/]+)(?:\s+of\s+(\d[^,;]*)|\s*\(([^)]*)\))/.exec(plain) ?? [];
  // Past any length a field can be saved with, the line is marked for that.
  const pack = (after ?? inside ?? "").slice(0, fieldLimits.productName).trim();

  if (pack === "") return false;

  const inBrackets = after === undefined;
  const ordered = unitKind(word);
  const counts = countsIn(pack);
  const isCounted = (name: string) => isUnit(name, { measures: false });
  const isMeasured = (name: string) => !isCounted(name) && isUnit(name, { measures: true });

  // 1. Counted in the unit that is ordered: "10 boxes (50 pcs / 20 boxes)".
  const rivals = counts.filter((count, index) => {
    if (unitKind(count.unit) !== ordered || isPerPack(count)) return false;
    if (joinedTo.test(count.before)) return true;
    // "50 pcs/1 box" and "1盒50个" say what one of them holds; "10 m (1.5 m wide)" is a size.
    if ((count.value === 1 && counts.length > 1) || isMeasured(count.unit)) {
      return /[^\s\d]\s*\/\s*$/.test(count.before) && count.value !== 1;
    }

    return inBrackets || index > 0;
  });

  if (rivals.length > 0 && !addsUp(Number(quantity.replace(/[, ]/g, "")), rivals, counts)) {
    return true;
  }

  // 2. Joined to another figure in the pack: "10 boxes of 50 and 5 packs".
  for (const { joint, words } of joints) {
    for (const { 0: said, index } of pack.matchAll(words)) {
      const before = pack.slice(0, index);
      const rest = pack.slice(index + said.length).trimStart();
      const last = countsIn(before).at(-1);
      const next = counts.find((count) => count.before.length === pack.length - rest.length);

      if (next === undefined) {
        const inWords = joint === "stroke" ? null : unitOfAmountInWords(rest);

        // "or twenty boxes". "or equivalent" is no amount.
        if (inWords !== null && (last || unitKind(inWords) === ordered)) return true;
        continue;
      }

      const kind = unitKind(next.unit);

      if (kind === ordered || isMeasured(next.unit) || grade.test(next.unit)) continue;
      // "size 7 or 8", "2-0 or 3-0", "50 pcs/box or 100 pcs/box".
      if (sizes.test(before) || next.unit.startsWith("-") || isPerPack(next)) continue;

      // "7.5 or 8" is two sizes: nobody counts in halves.
      const inHalves = [last, next].some((count) => count && !Number.isInteger(count.value));

      if (inBrackets && inHalves && next.unit === "") continue;

      if (joint === "or") {
        if (last && (!inBrackets || next.unit === "" || isCounted(next.unit))) return true;
      } else if (joint === "and") {
        // What is in a set is a list of counts. After "sets of 50" it is not.
        if (ordered === "set" && last?.unit !== "") continue;
        if (!inBrackets) return true;
        if (!isCounted(next.unit)) continue;
        if (!last || last.unit === "") return true;
        if (unitKind(last.unit) === "piece" && kind !== "piece") return true;
      } else if (last && !inBrackets && last.unit === "" && next.unit === "") {
        return true;
      } else if (last && isCounted(next.unit) && !/[x×*]\s*[\d.]+\s*$/.test(before)) {
        if (last.unit === "" || unitKind(last.unit) === kind) return true;
        if (isCounted(last.unit) && !sameContents(last, next)) return true;
      }
    }
  }

  // 3. Beside the pack size with nothing between: "10 boxes of 50 20 packs".
  return (
    !inBrackets &&
    counts.some((count, index) => {
      if (index === 0 || !isCounted(count.unit) || unitKind(count.unit) === "piece") return false;
      if (isMeasured(counts[index - 1].unit) || isPerPack(count)) return false;

      return (
        unitKind(count.unit) !== ordered &&
        !samePack.test(count.before) &&
        !joinedTo.test(count.before) &&
        !/\/\s*$/.test(count.before)
      );
    })
  );
}

/**
 * Whether counts in the ordered unit only say the order over again: `100 pcs (M 60 pcs, L
 * 40 pcs)`, `1000 pcs (20 boxes x 50 pcs)`.
 */
function addsUp(quantity: number, rivals: Count[], counts: Count[]): boolean {
  const sum = (of: Count[]) => of.reduce((total, { value }) => total + value, 0);
  const others = counts.filter((count) => !rivals.includes(count));

  return (
    rivals.every(({ value }) => value === quantity) ||
    sum(rivals) === quantity ||
    (others.every(({ unit }) => unit === "") && sum(counts) === quantity) ||
    (rivals.length === 1 &&
      others.some(
        ({ value, unit }) => unitKind(unit) !== "piece" && value * rivals[0].value === quantity,
      ))
  );
}

/** Whether two counts can be one content: 500 pcs in 10 boxes, and not 50 pcs in 20 packs. */
function sameContents(one: Count, other: Count): boolean {
  const [pieces, packs] =
    unitKind(one.unit) === "piece" || (unitKind(other.unit) !== "piece" && one.value > other.value)
      ? [one, other]
      : [other, one];

  return pieces.value % packs.value === 0;
}
