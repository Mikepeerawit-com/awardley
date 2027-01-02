import { describe, expect, it } from "vitest";

import { cutting } from "@/test/invoice-org";
import { jumbledPdf, namedFontPdf, poOne, poTwo } from "@/test/sample-po";

import { maxPoPages } from "./po-file";
import { poWords } from "./po-words";
import { readPo } from "./read-po";

async function read(bytes: Uint8Array) {
  const words = await poWords(bytes);

  if (!words.ok) throw new Error(words.reason);

  return readPo(words.words);
}

/** The second sample with one thing in it written otherwise, or every one that says the same. */
const swapped = (from: string, to: string, all = false) => {
  const first = poTwo.findIndex(([text]) => text === from);

  return poTwo.map((word, index) =>
    word[0] === from && (all || index === first) ? ([to, word[1], word[2]] as const) : word,
  );
};

describe("a client's PO", () => {
  it.each([
    ["whose font is only named", () => namedFontPdf(poOne)],
    ["whose words come in no order, with 100% in its terms", () => jumbledPdf(poTwo)],
  ])("is read from a file %s", async (_, file) => {
    const po = await read(await file());

    expect(po).toMatchObject({
      number: "8800001234",
      orderedOn: "2027-01-05",
      vatRate: 700,
      problem: null,
    });
    expect(
      po.lines.map(({ label, poName, unit, quantity, unitPrice }) => [
        label, poName, unit, Number(quantity), Number(unitPrice),
      ]),
    ).toEqual(
      cutting.map(([label, name, , , , quantity, price]) => [label, name, "个", quantity, price]),
    );
  });

  it("says what it cannot take over: two tax rates, another currency, no lines", async () => {
    const problemOf = async (words: typeof poTwo) => (await read(await jumbledPdf(words))).problem;

    expect(await problemOf(swapped("7%", "0%"))).toBe("mixed_vat");
    expect(await problemOf(swapped("7%", "13%", true))).toBe("other_rate");
    for (const currency of ["Currency CNY", "Currency MYR", "Currency: Sample dollars"]) {
      expect(await problemOf(swapped("Currency THB", currency)), currency).toBe("other_currency");
    }
    for (const currency of ["Currency Code: USD", "Currency: (USD)"]) {
      expect(await problemOf(swapped("Currency THB", currency)), currency).toBe("other_currency");
    }
    for (const currency of ["币别: 美元", "Currency: THB/USD", "Unit Price usd"]) {
      expect(await problemOf(swapped("Currency THB", currency)), currency).toBe("other_currency");
    }
    for (const currency of ["Currency: Thai baht", "Currency Code: (THB)", "Any currency risk is ours"]) {
      expect(await problemOf(swapped("Currency THB", currency)), currency).toBeNull();
    }
    // Nothing says which, and the total does.
    expect(
      await problemOf(
        swapped("Currency THB", "").map(([text, ...at]) => [text === "Grand total" ? "Grand total USD" : text, ...at]),
      ),
    ).toBe("other_currency");
    // With no lines found it is still said, for those that a person puts in instead.
    const noLines = async (currency: string) =>
      read(await jumbledPdf([...poTwo.slice(0, 5), [currency, 300, 110]]));

    for (const [currency, isInOtherMoney] of [["Currency: USD", true], ["Currency: THB", false]] as const) {
      expect(await noLines(currency), currency).toMatchObject({ problem: "no_lines", isInOtherMoney });
    }
  });

  it("makes no line of a total or a VAT row, and leaves no goods out that only sound like one", async () => {
    const file = await poWords(await jumbledPdf(poTwo));

    if (!file.ok) throw new Error(file.reason);

    const { page, top } = file.words.reduce((last, word) =>
      word.page > last.page || (word.page === last.page && word.top > last.top) ? word : last,
    );
    /** With one more row under all that is there. */
    const linesWith = (name: string) =>
      readPo([
        ...file.words,
        ...[name, "10", "5.00", "7%", "53.50"].map((text, at) => ({
          page, text, left: 40 + at * 90, right: 80 + at * 90, top: top + 40,
        })),
      ]).lines.length;
    const lines = readPo(file.words).lines.length;

    for (const sum of [
      "Subtotal", "Sub-total (excl. VAT)", "VAT amount", "Value Added Tax", "Grand total", "G. Total",
      "Amount Due", "Total (THB)", "Net amount payable", "รวมเงิน", "ภาษีมูลค่าเพิ่ม", "ยอดรวมทั้งสิ้น",
      "ยอดชำระสุทธิ", "小计", "合计", "税额", "价税合计", "应付总额", "总计",
    ]) {
      expect(linesWith(sum), sum).toBe(lines);
    }
    for (const goods of ["Ruler", "Value pack", "Total station", "Tax invoice paper", "ชุดประแจรวม"]) {
      expect(linesWith(goods), goods).toBe(lines + 1);
    }
  });

  it("is refused in a word when it is locked, damaged, empty, too long or takes too long", async () => {
    const reasonOf = async (bytes: Uint8Array, more = {}) => {
      const answer = await poWords(bytes, more);

      return answer.ok ? "read" : answer.reason;
    };
    const whole = namedFontPdf(poOne);

    expect(await reasonOf(await jumbledPdf(poTwo, { password: "sample" }))).toBe("locked");
    expect(await reasonOf(new TextEncoder().encode("not a PDF at all"))).toBe("damaged");
    expect(await reasonOf(await jumbledPdf([]))).toBe("no_words");
    expect(await reasonOf(await jumbledPdf(poTwo, { pages: maxPoPages + 1 }))).toBe("too_long");
    expect(await reasonOf(whole, { wait: 1 })).toBe("too_slow");
  });
});
