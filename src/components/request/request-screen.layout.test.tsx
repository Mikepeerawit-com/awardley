import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { RequestScreen } from "@/components/request/request-screen";
import { desk, drawWideLetters, expectNoSidewaysScroll, phone } from "@/test/layout";
import { anan, anItem, aPrice, colleaguesView, gaveUp, mali, ownersView, ploy } from "@/test/requests";
import { locales, Screen, screens } from "@/test/screens";

/**
 * **The columns of a client request's page.** The heading, each item and each price under it
 * are separate grids that have to agree, and a column of money is only one if its decimal
 * points stand under each other (ADR-0045).
 */
const widths = [{ width: 360, height: 780 }, phone, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1240, height: 800 }, desk];

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(phone.width, phone.height);
});

describe.each(locales)("a client request, in %s", (locale, messages) => {
  function draw(name: string) {
    const { at, body } = screens(messages)[name as "a tender"];

    return render(
      <Screen locale={locale} messages={messages} at={at}>
        {body}
      </Screen>,
    );
  }

  it("keeps a long name, \"you\" and how they stand apart in the box for every item, at 360 px", async () => {
    await page.viewport(360, 780);
    draw("a tender, picking among fifteen people for every item");
    await expect.poll(() => document.querySelectorAll("[role=checkbox]").length).toBe(15);

    const popup = document.querySelector("[role=dialog]")!;
    const { left, right } = popup.getBoundingClientRect();

    expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
    for (const row of document.querySelectorAll("[role=checkbox]")) {
      const [, name, stands] = [...row.children].map((cell) => cell.getBoundingClientRect());

      expect(name.left).toBeGreaterThan(left);
      expect(name.right).toBeLessThanOrEqual(stands.left);
      expect(stands.right).toBeLessThan(right);
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    }
  });

  it.each(widths)("keeps the decimal points in line at $width px", async ({ width, height }) => {
    await page.viewport(width, height);
    const { container } = draw("a tender, everything open");
    const amounts = [...container.querySelectorAll<HTMLElement>(".item-row > .c-price .money, .price-row > .c-price .money")];

    // Which digits are how wide is the font's to answer, and the app's is not on this machine
    // (ADR-0019). So the page is asked to want digits of one width, and is then given them.
    for (const amount of amounts) {
      expect(getComputedStyle(amount).fontVariantNumeric).toContain("tabular-nums");
      amount.textContent = amount.textContent!.replace(/\d/g, "0");
    }

    const points = amounts.flatMap(pointOf);

    // Enough of them, and of more than one length, or this proves nothing.
    expect(points.length).toBeGreaterThan(5);
    expect(new Set(amounts.map((amount) => amount.textContent!.length)).size).toBeGreaterThan(1);
    expect(Math.max(...points) - Math.min(...points)).toBeLessThan(1);
  });

  // Four decimals are stored: a page with one such price gives every price the room for it.
  it.each(widths)("shows prices of up to four decimals in one line and whole at $width px", async ({ width, height }) => {
    await page.viewport(width, height);
    const priced = (id: string, unitPrice: number, currency = "THB") =>
      aPrice({
        id,
        supplierName: `Laem Chabang Medical ${id}`,
        unitPrice,
        currency,
        unitPriceReporting: unitPrice * 5.012345,
      });
    const quotes = [
      priced("a", 0.004),
      priced("b", 0.0041, "CNY"),
      priced("c", 12345678.5, "CNY"),
      priced("d", 1200, "JPY"),
    ];
    const { container } = render(
      <Screen locale={locale} messages={messages} at="requests">
        <RequestScreen
          view={ownersView([
            anItem({
              id: "one",
              quantity: 1000,
              quotes,
              assignees: [anan, ploy],
              selectedQuoteId: "b",
              landedCostPerUnit: 0.0205,
              sellingPricePerUnit: 0.0305,
            }),
            anItem({
              id: "two",
              quotes: [priced("e", 640)],
              assignees: [anan, ploy],
              selectedQuoteId: "e",
            }),
          ])}
          readerId={mali.id}
          asked={{ item: "one", people: null }}
          today="2026-08-12"
        />
      </Screen>,
    );
    const amounts = [...container.querySelectorAll<HTMLElement>(".c-price .money")].filter(
      (amount) => amount.getClientRects().length > 0,
    );

    expect(amounts.map((amount) => amount.textContent)).toEqual(
      expect.arrayContaining(["0.004", "0.0041", "12,345,678.50", "1,200", "640.00"]),
    );
    // In digits of one width, as above.
    for (const amount of amounts) amount.textContent = amount.textContent!.replace(/\d/g, "0");

    const points = amounts.flatMap(pointOf);

    expect(points.length).toBeGreaterThan(4);
    expect(Math.max(...points) - Math.min(...points)).toBeLessThan(1);

    for (const wide of [false, true]) {
      // On a computer the columns are measured in the digits themselves, whatever their width.
      if (wide) drawWideLetters(container, { of: `h3 button, .c-supplier, .c-means${width < 1024 ? ", .c-price > span" : ""}` });

      for (const row of container.querySelectorAll(".item-row, .price-row")) {
        const [price, amount, name] = [".c-price", ".c-price .money", ".c-name, .c-supplier"].map(
          (cell) => row.querySelector(cell)!.getBoundingClientRect(),
        );

        // On one line, on the screen, and beside the name instead of over it.
        expect(price.height).toBeLessThanOrEqual(24);
        expect(amount.right).toBeLessThanOrEqual(width);
        expect(row.querySelector(".c-price")!.scrollWidth).toBeLessThanOrEqual(
          row.querySelector(".c-price")!.clientWidth,
        );
        expect(name.width).toBeGreaterThan(80);
        expect(name.right).toBeLessThanOrEqual(price.left + 0.5);
      }
      expectNoSidewaysScroll();
    }
  });

  // A price for a box is not a price for a piece, on a phone as little as on a computer.
  it.each(widths)("shows a unit that is not the Item's beside its price at $width px", async ({ width, height }) => {
    await page.viewport(width, height);
    const { container } = draw("a tender, ready to send");
    const price = [...container.querySelectorAll(".item-row > .c-price")].find((cell) =>
      cell.textContent!.includes("540"),
    )!;
    const unit = price.lastElementChild!;
    const amount = price.querySelector(".money")!.getBoundingClientRect();
    const box = unit.getBoundingClientRect();

    expect(unit.textContent).toContain("box of 100");
    expect(box.height).toBeGreaterThan(0);
    expect(box.top).toBeGreaterThanOrEqual(amount.bottom - 2);
    expect(box.left).toBeLessThanOrEqual(amount.right);
    expect(box.right).toBeLessThanOrEqual(width);
  });

  it.each(widths)("keeps More clear of a long unit and of the item's own key at $width px", async ({ width, height }) => {
    await page.viewport(width, height);
    const quotes = [
      aPrice({ id: "a", unitPrice: 1234.5, quotedUnit: "carton of 24 boxes of 100 pieces each" }),
    ];
    const item = anItem({ id: "one", quotes, selectedQuoteId: "a", outcome: "won" });
    const { container } = render(
      <Screen locale={locale} messages={messages} at="requests">
        <RequestScreen
          view={ownersView([item, { ...item, id: "two", productName: "W".repeat(60) }])}
          readerId={mali.id}
          asked={{ item: "one", people: null }}
          today="2026-08-12"
        />
      </Screen>,
    );

    await userEvent.click(container.querySelector<HTMLElement>("#item-two h3 button")!);

    for (const row of container.querySelectorAll(".item")) {
      const more = row.querySelector(".c-more button")!.getBoundingClientRect();
      const others = [".c-price", ".c-price > :last-child", ".c-key", "h3 button", ".c-line"]
        .flatMap((cell) => [...row.querySelectorAll(`.item-row ${cell}`)])
        .flatMap((cell) => [...cell.getClientRects()]);

      expect(more.height).toBeGreaterThan(0);
      expect(others.length).toBeGreaterThan(3);
      for (const other of others) {
        const across = Math.min(more.right, other.right) - Math.max(more.left, other.left);
        // The press is 44px on a phone and the dots in it 16px: what is read must clear the dots.
        const dots = more.top + (more.height - 16) / 2;
        const down = Math.min(dots + 16, other.bottom) - Math.max(dots, other.top);

        expect(across > 0.5 && down > 0.5).toBe(false);
      }
      expect(more.right).toBeLessThanOrEqual(width);
    }
  });

  it.each([360, 390, 768, 1024, 1100, 1240, 1241, desk.width])(
    "keeps “No supplier found” clear of the key that takes it back at %i px",
    async (width) => {
      await page.viewport(width, 800);
      const { container } = render(
        <Screen locale={locale} messages={messages} at="requests">
          <RequestScreen
            view={colleaguesView([anItem({ id: "one", noSupplierFound: [gaveUp(anan)] })], anan.id)}
            readerId={anan.id}
            asked={{ item: null, people: null }}
            today="2026-08-12"
          />
        </Screen>,
      );
      const words = document.createRange();

      words.selectNodeContents(container.querySelector(".item-row > .c-price")!);

      const key = container.querySelector(".item-row > .c-key button")!.getBoundingClientRect();
      const who = container.querySelector(".item-row .c-who")!.getBoundingClientRect();

      expect(words.toString()).toBe(messages.tenders.request.words.no_supplier);
      expect(key.right).toBeLessThanOrEqual(width);
      for (const line of words.getClientRects()) {
        const isBeside = line.top < key.bottom && line.bottom > key.top;

        if (isBeside) expect(key.left - line.right).toBeGreaterThanOrEqual(8);
        if (width >= 1024) expect(line.left).toBeGreaterThanOrEqual(who.right);
      }
      expectNoSidewaysScroll();
    },
  );

  it.each([phone.width, desk.width])("keeps a menu that tells of no connection on the screen at %i px", async (width) => {
    await page.viewport(width, 800);
    render(
      <Screen locale={locale} messages={messages} at="requests">
        <RequestScreen
          view={ownersView([anItem({ id: "one", quotes: [aPrice({ id: "p" })] })])}
          readerId={mali.id}
          asked={{ item: "one", people: null }}
          today="2026-08-12"
        />
      </Screen>,
    );
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    const more = messages.tenders.request.morePrice.replace("{supplier}", aPrice({ id: "p" }).supplierName);

    await page.getByRole("button", { name: more }).click();
    await page.getByRole("button", { name: messages.comparison.quote.ruleOut, exact: true }).click();

    const said = page.getByText(messages.tenders.request.notSaved.offline);

    await expect.element(said).toBeVisible();

    // Grown by the sentence, it is put in its place again a moment later.
    await vi.waitFor(() => {
      const menu = said.element().closest("[role=dialog]")!.getBoundingClientRect();

      expect(menu.left).toBeGreaterThanOrEqual(0);
      expect(menu.right).toBeLessThanOrEqual(width);
    });
  });

  // The face behind Inter is the phone's own, and may be wider than this machine's.
  it.each([360, phone.width])("leaves names their room beside the keys of a phone at %ipx, in wider letters too", async (width) => {
    await page.viewport(width, phone.height);
    const { container } = draw("a tender somebody else owns");
    const linesOf = (element: Element) => {
      const words = document.createRange();

      words.selectNodeContents(element);

      return new Set([...words.getClientRects()].map(({ top }) => Math.round(top))).size;
    };

    container.querySelector("details")!.open = true;
    for (const wide of [false, true]) {
      if (wide) drawWideLetters(container);

      const pictures = [...container.querySelectorAll("#pictures-title ~ ul > li > button > :last-child")];

      expect(pictures).toHaveLength(2);
      expect(pictures.map(linesOf)).toEqual([1, 1]);
      // The key that takes "No supplier found" back is the longest a row has. On the narrowest
      // phone it has a line of its own, and takes no width from the name above it.
      if (width === 360) {
        const item = container.querySelector(".item-row:has([data-wide])")!;
        const [words, key] = [".c-price", ".c-key button"].map((cell) =>
          item.querySelector(cell)!.getBoundingClientRect(),
        );

        expect(words.width).toBeLessThan(key.width);
      }
      expectNoSidewaysScroll();
    }
  });

  // What tells two Items apart, or two colleagues, is often the end of a name.
  it.each(widths)("cuts no name and no unit short at $width px", async ({ width, height }) => {
    await page.viewport(width, height);

    for (const name of [
      "a tender, the client's answers with unbroken names",
      "a tender, prices found by an unbroken name, in an unbroken unit",
      "a tender, picking among people with unbroken names",
      "a tender somebody else owns, in an unbroken unit",
    ]) {
      const { container, unmount } = draw(name);
      const cut = [...document.body.querySelectorAll<HTMLElement>("main *, [role=dialog] *")].filter(
        (element) => {
          const { overflowX, overflowY } = getComputedStyle(element);

          return (
            !element.closest(".sr-only, select, input") &&
            [overflowX, overflowY].some((overflow) => overflow === "hidden" || overflow === "clip") &&
            (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight)
          );
        },
      );

      expect(container.textContent).toContain("22230CCKW33C3-RIGHT");
      expect(cut.map((element) => element.textContent), name).toEqual([]);
      expectNoSidewaysScroll();
      unmount();
    }
  });

  // The longest heading takes a second line where the letters are wider, as the price's does.
  it.each([1024, 1240, desk.width])("keeps every heading in its column at %ipx, in wider letters too", async (width) => {
    await page.viewport(width, 900);
    const { container } = draw("a tender, everything open");
    const row = container.querySelector(".item-cols")!;

    // The headings are of the regular weight, which is narrower than a key's.
    drawWideLetters(container, { latin: 0.55, of: ".item-cols > span" });

    const { bottom, top } = row.getBoundingClientRect();

    // The supplier's heading isn't drawn on the narrower widths.
    for (const heading of [...row.children].filter((heading) => heading.getClientRects().length > 0)) {
      const box = heading.getBoundingClientRect();

      expect(heading.scrollWidth, heading.textContent!).toBeLessThanOrEqual(heading.clientWidth);
      expect(box.top).toBeGreaterThanOrEqual(top);
      expect(box.bottom).toBeLessThanOrEqual(bottom);
    }
    expectNoSidewaysScroll();
  });

  // The columns are counted in the font's own "0", and digits of one width are a little wider
  // than that in the app's font. 100 on two lines reads as 10.
  it.each(widths)("writes every quantity on one line at $width px", async ({ width, height }) => {
    for (const quantities of [[100, 50], [888, 7], [1000, 100], [1234567.5, 100]]) {
      await page.viewport(width, height);
      const { container, unmount } = render(
        <Screen locale={locale} messages={messages} at="requests">
          <RequestScreen
            view={ownersView(quantities.map((quantity, index) => anItem({ id: `item-${index}`, quantity })))}
            readerId={mali.id}
            asked={{ item: null, people: null }}
            today="2026-08-12"
          />
        </Screen>,
      );
      const numbers = [...container.querySelectorAll<HTMLElement>(".item-row .c-quantity > .tabular-nums")];

      expect(numbers).toHaveLength(quantities.length);
      for (const number of numbers) {
        const line = document.createRange();

        number.style.letterSpacing = "0.02em";
        line.selectNodeContents(number);
        expect(line.getClientRects(), number.textContent!).toHaveLength(1);
        // A computer has a column for it, and it stays inside.
        if (width >= 1024) expect(number.scrollWidth).toBeLessThanOrEqual(number.clientWidth);
      }
      unmount();
    }
  });

  it.each([1024, 1240, desk.width])("holds every heading over its column at %ipx", async (width) => {
    await page.viewport(width, 900);
    const { container } = draw("a tender, everything open");
    const at = (from: Element, selector: string) =>
      from.querySelector(selector)?.getBoundingClientRect();
    const [, quantity, people, price] = [...container.querySelectorAll(".item-cols > *")].map(
      (heading) => heading.getBoundingClientRect(),
    );

    for (const row of container.querySelectorAll(".item-row")) {
      expect(at(row, ".c-quantity")!.left).toBeCloseTo(quantity.left, 0);
      expect(at(row, ".c-who")!.left).toBeCloseTo(people.left, 0);
    }
    for (const row of container.querySelectorAll(".price-row")) {
      expect(at(row, ".c-who")!.left).toBeCloseTo(people.left, 0);
      expect(at(row, ".c-price")!.right).toBeCloseTo(price.right, 0);
    }
  });
});

/** Where the decimal point of an amount stands, or nothing for a currency without one. */
function pointOf(amount: HTMLElement): number[] {
  const words = document.createTreeWalker(amount, NodeFilter.SHOW_TEXT).nextNode();
  const at = words?.textContent?.indexOf(".") ?? -1;

  if (!words || at < 0) return [];

  const point = document.createRange();

  point.setStart(words, at);
  point.setEnd(words, at + 1);

  return [point.getBoundingClientRect().left];
}
