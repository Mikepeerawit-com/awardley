import { render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  administrator,
  Body,
  Ground,
  locales,
  type Messages,
  Screen,
  themes,
} from "@/test/screens";
import { contrast, flatten, backgrounds, groundUnder } from "@/test/colour";
import { controlRows, desk, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";

import { Frame } from "./frame";
import { TopLine, type Top } from "./top-line";

/**
 * **The frame, at the widths people have** (ADR-0045): the menu at the side from 1024px up,
 * the bar at the thumb below that, and never both.
 *
 * Both halves are asserted, and the widths on either side of the change are named: a suite
 * that only ever stood at 390px could not tell a working `lg:` rule from a missing one.
 */

// The layout project's viewport is the phone and every other suite in it depends on that.
afterEach(async () => {
  await page.viewport(phone.width, phone.height);
});

/** The two pieces of navigation, told apart by the order they are written in. */
function navigation(messages: Messages): { side: HTMLElement; bottom: HTMLElement } {
  const [side, bottom] = document.querySelectorAll<HTMLElement>(
    `nav[aria-label="${messages.nav.destinations}"]`,
  );

  return { side, bottom };
}

function rows(count: number) {
  return Array.from({ length: count }, (_, row) => (
    <p key={row} className="h-11">
      Row {row + 1}
    </p>
  ));
}

describe.each(locales)("the frame, in %s", (locale, messages) => {
  it.each([360, 390, 768, 1023])("is the bar at the thumb at %ipx", async (width) => {
    await page.viewport(width, 844);
    render(
      <Screen locale={locale} messages={messages}>
        <Body>{rows(60)}</Body>
      </Screen>,
    );

    const { side, bottom } = navigation(messages);

    expect(drawn(side)).toBe(false);
    expect(drawn(bottom)).toBe(true);
    expect(controlRows(bottom)).toBe(1);
    expectNoSidewaysScroll();

    // At the foot of the screen, over a page longer than it, whatever has been scrolled.
    for (const y of [0, 700]) {
      window.scrollTo(0, y);

      const box = bottom.getBoundingClientRect();

      expect(Math.round(box.bottom)).toBe(844);
      // One line of words in each: a tab that wrapped would be read as two.
      for (const tab of within(bottom).getAllByRole("link")) {
        expect(tab.scrollWidth).toBeLessThanOrEqual(tab.clientWidth);
        expect(tab.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    }

    // And the page's own name stays in sight at the top.
    expect(document.querySelector("header")!.getBoundingClientRect().top).toBe(0);
    window.scrollTo(0, 0);
  });

  // The tax invoices are a fifth tab, and the longest name in the bar is two words.
  it.each([360, 390])("keeps the words of five tabs on one line each at %ipx", async (width) => {
    const invoices = { label: "ใบกำกับภาษี", only: false };

    await page.viewport(width, 844);
    render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
        <Frame at={{ place: "suppliers", exactly: true }} account={{ ...administrator, invoices }}>
          <Body>{rows(3)}</Body>
        </Frame>
      </NextIntlClientProvider>,
    );

    const tabs = within(navigation(messages).bottom).getAllByRole("link");

    expect(tabs).toHaveLength(5);
    for (const tab of tabs) {
      const words = document.createRange();

      words.selectNodeContents(tab);
      expect(new Set([...words.getClientRects()].map(({ top }) => top)).size, tab.textContent!).toBe(1);
      expect(tab.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    }
    expectNoSidewaysScroll();
  });

  it.each([1024, 1440, 1920])("is the menu at the side at %ipx", async (width) => {
    await page.viewport(width, 800);
    render(
      <Screen locale={locale} messages={messages}>
        <Body>{rows(60)}</Body>
      </Screen>,
    );

    const { side, bottom } = navigation(messages);

    expect(drawn(side)).toBe(true);
    expect(drawn(bottom)).toBe(false);
    expectNoSidewaysScroll();

    // The page moves inside its panel, so neither the menu nor the top line ever leaves,
    // and the reader's name is on the screen without scrolling for it.
    const main = document.querySelector("main")!;

    expect(document.documentElement.scrollHeight).toBe(800);
    main.parentElement!.scrollTop = 900;
    expect(main.getBoundingClientRect().top).toBeLessThan(-800);
    expect(document.querySelector("header")!.getBoundingClientRect().top).toBeGreaterThan(0);

    const name = screen.getByRole("button", { name: administrator.name });

    expect(name.getBoundingClientRect().bottom).toBeLessThanOrEqual(800);
  });

  it("opens the menu under the name inside a short window, with every setting reachable", async () => {
    await page.viewport(1024, 600);
    render(
      <Screen locale={locale} messages={messages}>
        <Body>{rows(3)}</Body>
      </Screen>,
    );
    await userEvent.click(screen.getByRole("button", { name: administrator.name }));

    const menu = await screen.findByRole("dialog");
    const box = menu.getBoundingClientRect();

    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(600);
    // The two rows of choices each stand on one line beside their name.
    for (const label of [messages.localeSwitcher.label, messages.themeSwitcher.label]) {
      const control = within(menu).getByRole("navigation", { name: label });

      expect(controlRows(control)).toBe(1);
      expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
    }
    expectNoSidewaysScroll();
  });
});

describe.each(themes)("the menu under the name, in the %s theme", (theme) => {
  it("is legible", async () => {
    await page.viewport(desk.width, desk.height);

    // The class goes on the root here as the app puts it there: what opens is drawn at the
    // end of the page, outside any wrapper.
    document.documentElement.classList.toggle("dark", theme === "dark");

    try {
      const [[locale, messages]] = locales;

      render(
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
          <Ground locale={locale} theme={theme}>
            <Frame at={null} account={administrator}>
              <main />
            </Frame>
          </Ground>
        </NextIntlClientProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: administrator.name }));

      const menu = await screen.findByRole("dialog");
      const words = [...menu.querySelectorAll<HTMLElement>("*")].filter(
        (element) =>
          element.closest(".sr-only") === null &&
          [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "",
          ),
      );

      expect(words.length).toBeGreaterThan(8);

      for (const word of words) {
        const ink = flatten([...backgrounds(word), getComputedStyle(word).color]);

        expect(contrast(ink, groundUnder(word)), word.textContent!).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });
});

/**
 * The top line never takes a second row and never pushes the page sideways (#56), whatever
 * somebody called their client request. A reference and a product name need not contain a
 * space; the unbroken pair is not invented for the test.
 */
const lines: [string, Top][] = [
  [
    "a Tender named by its reference",
    { kind: "back", href: "/tenders", label: "Client requests", here: "T-1012" },
  ],
  [
    "a reference with nowhere to wrap",
    {
      kind: "back",
      href: "/tenders",
      label: "Client requests",
      here: "TR20260142MOPHDMSCENTRALPROCUREMENT0098",
    },
  ],
  [
    "an Item under that reference, both unbroken",
    {
      kind: "back",
      href: "/tenders/1",
      label: "TR20260142MOPHDMSCENTRALPROCUREMENT0098",
      here: "NitrileExaminationGlovesPowderFreeSizeMediumNonSterile",
    },
  ],
];

describe("a page's top line", () => {
  it.each(
    [360, phone.width, 768, desk.width].flatMap((width) =>
      lines.map(([name, top]) => [name, width, top] as const),
    ),
  )("holds %s on one row at %ipx", async (_name, width, top) => {
    const [[locale, messages]] = locales;

    await page.viewport(width, 800);
    render(
      <Screen locale={locale} messages={messages}>
        <TopLine top={top} />
      </Screen>,
    );

    const line = document.querySelector("header")!;

    expect(controlRows(line)).toBe(1);
    expect(line.getBoundingClientRect().height).toBe(width >= 1024 ? 44 : 52);
    expectNoSidewaysScroll();

    // What is open keeps room for its own name beside the way back.
    const here = line.querySelector('[aria-current="page"]')!;

    if (top.kind === "back" && top.here.length >= 20) {
      expect(here.getBoundingClientRect().width).toBeGreaterThan(60);
    }
    expect(here.getBoundingClientRect().right).toBeLessThanOrEqual(width);

    // And neither name is cut on a line that has room for both.
    if (top.kind === "back" && top.here.length < 20) {
      for (const word of [here, line.querySelector("a > span")!]) {
        expect(word.scrollWidth, word.textContent!).toBeLessThanOrEqual(word.clientWidth);
      }
    }
  });
});

/**
 * A browser puts a reader back where they were for a page that scrolls as a whole, and does
 * nothing for one that scrolls inside a panel. The app does it for them.
 */
describe("coming back to a page on a computer", () => {
  it("lands where the reader left it, and a page newly opened starts at its top", async () => {
    await page.viewport(desk.width, desk.height);

    const [[locale, messages]] = locales;
    const home = window.location.href;
    const draw = (count: number) =>
      render(
        <Screen locale={locale} messages={messages}>
          <Body>{rows(count)}</Body>
        </Screen>,
      );
    const box = () => document.querySelector("main")!.parentElement!;

    try {
      window.history.pushState({}, "", "?list");

      const list = draw(60);

      box().scrollTop = 700;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      list.unmount();

      window.history.pushState({}, "", "?one");

      const one = draw(60);

      expect(box().scrollTop).toBe(0);
      one.unmount();

      window.history.back();
      await waitFor(() => expect(window.location.search).toBe("?list"));

      const again = draw(60);

      expect(box().scrollTop).toBe(700);
      again.unmount();

      // Pressing the link in the menu is not coming back.
      window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      draw(60);
      expect(box().scrollTop).toBe(0);
    } finally {
      window.history.replaceState({}, "", home);
    }
  });

  // The same address twice in one history is two places the reader was, not one.
  it.each([
    ["was not scrolled", 0],
    ["was scrolled too", 300],
  ])("keeps two visits to one list apart when the second %s", async (_, second) => {
    await page.viewport(desk.width, desk.height);

    const [[locale, messages]] = locales;
    const home = window.location.href;
    const box = () => document.querySelector("main")!.parentElement!;
    const draw = () =>
      render(
        <Screen locale={locale} messages={messages}>
          <Body>{rows(60)}</Body>
        </Screen>,
      );
    const visit = async (address: string, scrollTo: number) => {
      window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      window.history.pushState({}, "", address);

      const drawnPage = draw();

      expect(box().scrollTop).toBe(0);
      box().scrollTop = scrollTo;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      drawnPage.unmount();
    };
    const back = async (address: string) => {
      window.history.back();
      await waitFor(() => expect(window.location.search).toBe(address));

      const drawnPage = draw();
      const at = box().scrollTop;

      drawnPage.unmount();

      return at;
    };

    try {
      await visit("?requests", 700);
      await visit("?first", 0);
      await visit("?requests", second);
      await visit("?second", 0);

      expect(await back("?requests")).toBe(second);
      expect(await back("?first")).toBe(0);
      expect(await back("?requests")).toBe(700);
    } finally {
      window.history.replaceState({}, "", home);
    }
  });
});

/**
 * **A filter changes the address and leaves the list on screen.** The router draws the same
 * list again with other rows, so nothing here unmounts it: only opening a request does.
 */
describe("a list whose address changes while it stays on screen", () => {
  const [[locale, messages]] = locales;
  const box = () => document.querySelector("main")!.parentElement!;
  const settled = () =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const drawing = (count: number) => (
    <Screen locale={locale} messages={messages}>
      <Body>{rows(count)}</Body>
    </Screen>
  );

  let home: string;
  let list: ReturnType<typeof render> | null = null;

  /** What the router does last: the page for the address, over the one on screen if any. */
  const draw = (count = 60) => {
    if (list === null) list = render(drawing(count));
    else list.rerender(drawing(count));
  };
  const press = (address: string, count?: number) => {
    window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    window.history.pushState({}, "", address);
    draw(count);
  };
  const leave = () => {
    list?.unmount();
    list = null;
  };
  /** A request opened from the list, which is another page. */
  const open = () => {
    leave();
    press("?one");
    expect(box().scrollTop).toBe(0);
  };
  const scroll = async (to: number) => {
    box().scrollTop = to;
    await settled();
  };
  /** The address changes first and the page is drawn after it, as in a browser. */
  const go = async (steps: number) => {
    const moved = new Promise((done) =>
      window.addEventListener("popstate", done, { once: true }),
    );

    window.history.go(steps);
    await moved;
  };

  beforeEach(async () => {
    home = window.location.href;
    await page.viewport(desk.width, desk.height);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    leave();
    window.history.replaceState({}, "", home);
  });

  it("keeps the place read to after the filter changed", async () => {
    press("?");
    press("?mine=0");
    await scroll(700);
    open();

    await go(-1);
    leave();
    draw();

    expect(box().scrollTop).toBe(700);
  });

  it("gives each view its own place, back and forward", async () => {
    press("?");
    await scroll(500);
    press("?mine=0");
    await scroll(900);

    await go(-1);
    // Still the view being left, moving under the other one's address.
    await scroll(1100);
    draw();
    expect(box().scrollTop).toBe(500);

    await go(1);
    draw();
    expect(box().scrollTop).toBe(900);

    await go(-1);
    draw();
    expect(box().scrollTop).toBe(500);
  });

  it.each([
    ["filter", "?mine=0"],
    ["search", "?mine=0&q=%E6%89%8B%E5%A5%97+gloves"],
  ])("does not jump when a %s is pressed, and keeps where that left the reader", async (_, to) => {
    press(to);
    await scroll(700);
    press("?");
    await scroll(120);

    press(to);
    expect(box().scrollTop).toBe(120);
    await settled();
    expect(box().scrollTop).toBe(120);
    open();

    await go(-1);
    leave();
    draw();
    expect(box().scrollTop).toBe(120);
  });

  it("finds every place on the way when Back is pressed twice", async () => {
    press("?mine=0");
    await scroll(300);
    press("?");
    await scroll(500);
    press("?mine=0");
    await scroll(700);
    open();

    await go(-1);
    leave();
    draw();
    expect(box().scrollTop).toBe(700);

    await go(-1);
    draw();
    expect(box().scrollTop).toBe(500);

    await go(-1);
    draw();
    expect(box().scrollTop).toBe(300);
  });

  it("finds the place in a long view from a short one, when only the second Back is drawn", async () => {
    press("?mine=0");
    await scroll(900);
    press("?");
    await scroll(200);
    press("?progress=new", 5);

    await go(-1);
    await go(-1);
    await settled();
    draw();

    expect(box().scrollTop).toBe(900);
  });

  // The router's own listener is there before the app's, and draws the page as it hears Back.
  // A browser too old to name its steps has only the address to tell one from another.
  it.each([
    ["names its steps", false],
    ["is too old to", true],
  ])("knows a Back drawn before it has heard of it, where the browser %s", async (_, old) => {
    if (old) vi.stubGlobal("navigation", undefined);

    press("?");
    await scroll(500);
    press("?mine=0");
    await scroll(900);

    window.addEventListener("popstate", () => draw(), { capture: true, once: true });
    await go(-1);

    expect(box().scrollTop).toBe(500);
  });

  it("finds the place two steps back at the same address, where nothing is drawn again", async () => {
    press("?mine=0");
    await scroll(300);
    press("?");
    press("?mine=0");
    await scroll(700);

    await go(-2);

    expect(box().scrollTop).toBe(300);
  });

  it("stays where it is when the address is replaced, and keeps the place after that", async () => {
    press("?");
    await scroll(400);

    window.history.replaceState({}, "", "?mine=0");
    draw();
    expect(box().scrollTop).toBe(400);
    await scroll(650);
    open();

    await go(-1);
    leave();
    draw();
    expect(box().scrollTop).toBe(650);
  });

  it("lets a link to a part of the page go there", async () => {
    press("?");
    await scroll(100);

    const part = box().querySelectorAll("p")[40];

    part.id = "part";

    const link = document.createElement("a");

    link.href = "#part";
    box().querySelector("main")!.append(link);
    link.click();
    await settled();
    await settled();

    expect(window.location.hash).toBe("#part");
    expect(Math.round(part.getBoundingClientRect().top)).toBe(
      Math.round(box().getBoundingClientRect().top),
    );
    link.remove();
  });

  it("leaves a phone's page to the browser", async () => {
    await page.viewport(phone.width, phone.height);
    press("?");
    window.scrollTo(0, 600);
    await settled();

    press("?mine=0");
    expect([window.scrollY, box().scrollTop]).toEqual([600, 0]);

    window.scrollTo(0, 900);
    await settled();
    await go(-1);
    draw();
    await settled();
    // Put back by the browser, which is what a page that scrolls as a whole gets.
    expect([window.scrollY, box().scrollTop]).toEqual([600, 0]);
  });
});
