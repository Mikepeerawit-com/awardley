import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { desk, drawWideLetters, expectNoSidewaysScroll, phone, undersized } from "@/test/layout";
import { locales, Screen, screens } from "@/test/screens";

/**
 * **Where the panel of a price stands, and that its button is always in sight** (ADR-0045).
 *
 * What every screen owes (no sideways scroll, contrast, tap size, focus) is held by the suites
 * that walk `@/test/screens`, which draws all of these. This holds what is only true of a panel.
 */
const server = vi.hoisted(() => ({ waiting: [] as ((answer: object) => void)[] }));

/** Answers when its test ends: an action left waiting would hold up every later one here. */
const later = vi.hoisted(
  () => () => new Promise<object>((answer) => void server.waiting.push(answer)),
);

vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: async () => ({ error: "no_rate" }),
  updateQuoteAction: later,
  deleteQuoteAction: later,
  recordNoSupplierFoundAction: later,
  clearNoSupplierFoundAction: later,
  ruleOutQuoteAction: later,
  reopenQuoteAction: later,
}));
vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: later,
  recordQuotePhotosAction: later,
  removeQuotePhotoAction: later,
}));

afterEach(async () => {
  await act(async () => {
    for (const answer of server.waiting.splice(0)) answer({});
  });
  await page.viewport(phone.width, phone.height);
});

type Name = keyof ReturnType<typeof screens>;

function draw(name: Name, [locale, messages]: (typeof locales)[number] = locales[0]) {
  return render(
    <Screen locale={locale} messages={messages}>
      {screens(messages)[name].body}
    </Screen>,
  );
}

const panel = () => screen.getByRole("dialog");
const box = (element: Element) => element.getBoundingClientRect();

/** The panel's one main button: the last in its foot, whatever it is called. */
const main = () => [...panel().querySelectorAll("footer button")].at(-1)!;

describe("the panel of a price", () => {
  it("fills a phone, its button under the thumb and all of it in the window", () => {
    draw("adding a price, with everything open");

    const { x, y, width, height } = box(panel());

    expect([x, y, width, height]).toEqual([0, 0, phone.width, phone.height]);
    expect(box(panel().querySelector("footer")!).bottom).toBe(phone.height);
    expect(box(main()).width).toBe(phone.width - 32);
  });

  it("stands over the middle of the page on a computer, as high as what is in it", async () => {
    await page.viewport(desk.width, desk.height);
    draw("adding a price");

    const { left, right, top, bottom, width } = box(panel());

    expect(width).toBe(440);
    expect(left).toBe(desk.width - right);
    expect(top).toBe(128);
    expect(bottom).toBeLessThan(desk.height - 200);
  });

  it.each([
    [phone.width, 480],
    [1024, 500],
    [desk.width, 600],
  ])("keeps its button in sight in a window of %i×%i, and scrolls the fields", async (width, height) => {
    await page.viewport(width, height);
    draw("adding a price, with everything open");

    const fields = panel().querySelector("footer")!.previousElementSibling!;

    expect(fields.scrollHeight).toBeGreaterThan(fields.clientHeight);
    expect(box(main()).bottom).toBeLessThanOrEqual(height);
    expect(box(panel()).bottom).toBeLessThanOrEqual(height);
    // The page underneath stays where it was: a wheel over the panel does not move it.
    expect(getComputedStyle(document.documentElement).overflowY).toBe("hidden");
  });

  it("asks for nothing in letters a phone would zoom in on", () => {
    // Under 16px, Safari on an iPhone zooms the page to the field and leaves it there.
    draw("adding a price, with everything open");

    const fields = [...panel().querySelectorAll("input, select, textarea")].filter(
      (field) => !field.matches("[type=hidden], [type=file], [type=radio], [type=checkbox]"),
    );

    expect(fields.length).toBeGreaterThan(6);
    for (const field of fields) {
      expect(Number.parseFloat(getComputedStyle(field).fontSize), field.id).toBeGreaterThanOrEqual(16);
    }
  });

  it("brings the reason it was not saved into sight, over a form longer than the phone", async () => {
    const user = userEvent.setup();

    draw("adding a price, with everything open");
    await user.type(screen.getByLabelText("Supplier"), "Ace Medical");
    await user.type(screen.getByLabelText(/^Price for one/), "118");
    await user.type(screen.getByLabelText("What the supplier offers"), "Latex glove");
    await user.click(main());

    const why = box(await screen.findByRole("alert"));

    expect(why.top).toBeGreaterThanOrEqual(0);
    expect(why.bottom).toBeLessThanOrEqual(box(panel().querySelector("footer")!).top);
  });
});

/**
 * **A press that is no submit says what it is doing as well.** `pending.layout.test.tsx` walks
 * the submit buttons of every screen; these stand in the form of a price, which has one
 * already, and so are pressed here.
 */
describe.each(locales)("a second button in the panel, read in %s", (...language) => {
  const words = language[1].quotes;

  it.each([
    [
      "adding a price from My work, after finding no supplier",
      words.noSupplier.clear,
      words.noSupplier.clearing,
    ],
    [
      "correcting a price",
      words.photos.removeConfirm,
      words.photos.removing,
      // Removing a photo asks first, and what works is the answer.
      words.photos.removeNumbered.replace("{position}", "1"),
    ],
    ["deleting the price that was chosen", words.deleteConfirm, words.deleting],
  ])("says what it is doing on %s", async (name, before, after, asks?: string) => {
    const user = userEvent.setup();

    draw(name as Parameters<typeof draw>[0], language);
    if (asks) await user.click(screen.getByRole("button", { name: asks }));
    await user.click(screen.getByRole("button", { name: before }));

    const pressed = screen.getByRole<HTMLButtonElement>("button", { name: after });

    expect(pressed.ariaDisabled).toBe("true");
    // `disabled` would take the keyboard off it in the same moment.
    expect(document.activeElement).toBe(pressed);
    expect(undersized(pressed)).toBeNull();
    expectNoSidewaysScroll();
  });
});

/**
 * **The same rows where letters are wider.** The face behind Inter is the phone's own, and a row
 * that fits on one machine by a few pixels takes two lines on another.
 */
describe.each(locales)("the rows of the panel in wider letters, in %s", (...language) => {
  const { quotes } = language[1];

  /** On how many lines the words of an element stand. */
  function linesOf(element: Element): number {
    const words = document.createRange();
    const tops: number[] = [];

    words.selectNodeContents(element);
    for (const { top, height, width } of words.getClientRects()) {
      // Two sizes of letter on one line do not start at the same height.
      if (width > 1 && !tops.some((other) => Math.abs(other - top) < height / 2)) tops.push(top);
    }

    return tops.length;
  }

  const sizes = [360, phone.width, 1024];
  const names = [
    "adding a price, with everything open",
    "adding a price in another currency",
    "adding a price from My work, after finding no supplier",
    "no supplier found",
    "correcting a price",
    "deleting the price that was chosen",
  ] as const;

  it.each(sizes)("keeps each of them on its line at %i px", async (width) => {
    await page.viewport(width, phone.height);

    for (const name of names) {
      const { unmount } = draw(name, language);

      drawWideLetters(panel());
      drawWideLetters(panel(), { latin: 0.6, of: "fieldset label" });

      const where = `${name} at ${width}`;
      // The face that is put away is there too, and not drawn.
      const foot = [...panel().querySelectorAll("footer button")].filter((button) =>
        button.checkVisibility(),
      );

      for (const button of foot) expect(linesOf(button), `${where}: ${button.textContent}`).toBe(1);
      // Beside each other on a computer, and under each other on a phone.
      expect(new Set(foot.map((button) => Math.round(box(button).bottom))).size, where).toBe(
        width < 1024 ? foot.length : 1,
      );

      const photos = [quotes.photos.take, quotes.photos.choose].flatMap((words) =>
        screen.queryAllByRole("button", { name: words, hidden: true }),
      );

      expect(photos, where).toHaveLength(2);
      if (photos[0].checkVisibility()) {
        expect(photos.map(linesOf), where).toEqual([1, 1]);
        expect(box(photos[1]).top, where).toBe(box(photos[0]).top);
      }

      const strip = [...panel().querySelectorAll("fieldset label")].filter((choice) =>
        choice.checkVisibility(),
      );
      const price = panel().querySelector<HTMLInputElement>("#unitPrice")!;

      if (strip.length > 0) {
        expect(new Set(strip.map((choice) => box(choice).top)).size, where).toBe(1);
        expect(box(strip.at(-1)!).right, where).toBeLessThanOrEqual(box(panel()).right - 16);
        // A long price is still read whole beside it.
        price.value = "88888.88";
        expect(price.scrollWidth, where).toBeLessThanOrEqual(price.clientWidth);
      }

      const fields = panel().querySelector("[data-panel-body]")!;

      expect(fields.scrollWidth, where).toBeLessThanOrEqual(fields.clientWidth);
      expectNoSidewaysScroll();
      unmount();
    }
  });
});
