import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { controlRows, desk, drawWideLetters, drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { locales, Screen, screens } from "@/test/screens";

/**
 * **The work list's columns**, which are one grid repeated in every row and not a table, so
 * nothing but this holds a heading over what it names (ADR-0045).
 */
afterEach(async () => {
  await page.viewport(phone.width, phone.height);
});

describe.each(locales)("the work list, in %s", (locale, messages) => {
  function draw(name = "the tender list") {
    const { at, body } = screens(messages)[name as "the tender list"];

    return render(
      <Screen locale={locale} messages={messages} at={at}>
        {body}
      </Screen>,
    );
  }

  const shown = (element: Element) => element.getClientRects().length > 0;

  // The face behind Inter is the phone's own, and may be wider than this machine's.
  it("keeps the four views on one row of a phone where letters are wider", () => {
    draw("the tender list, its filters open");
    drawWideLetters(document.body);

    const views = screen
      .getAllByRole("navigation", { name: messages.tenders.filter.viewsLabel })
      .find(drawn)!;

    expect(within(views).getAllByRole("link")).toHaveLength(4);
    expect(controlRows(views)).toBe(1);
  });

  it.each([360, phone.width])("keeps the two ways on beside each other at %ipx, in wider letters too", async (width) => {
    await page.viewport(width, phone.height);
    draw("the tender list, nothing found");
    drawWideLetters(document.body);

    const ways = [messages.tenders.filter.searchEverything, messages.tenders.filter.clearText].map(
      (name) => screen.getByRole("button", { name }).getBoundingClientRect(),
    );

    expect(ways[1].top).toBe(ways[0].top);
    expect(Math.min(...ways.map(({ height }) => height))).toBeGreaterThanOrEqual(44);
    expectNoSidewaysScroll();
  });

  it.each([360, phone.width])("holds every next step in its row at %ipx, in wider letters too", async (width) => {
    await page.viewport(width, phone.height);
    draw();
    drawWideLetters(document.body);
    expectNoSidewaysScroll();
  });

  it.each([1024, desk.width])("holds every heading over its column at %ipx", async (width) => {
    await page.viewport(width, 900);
    const { container } = draw();
    const [head, ...rows] = [...container.querySelectorAll<HTMLElement>(".request-cols")];
    const headings = [...head.children].filter(shown);

    expect(rows.length).toBeGreaterThan(8);
    expect(headings.map((heading) => heading.textContent)).toContain(messages.tenders.columns.next);

    for (const row of rows) {
      // A row's cells, without the span that only groups two of them on a phone.
      const cells = [...row.children].flatMap((cell) =>
        getComputedStyle(cell).display === "contents" ? [...cell.children] : [cell],
      );
      const lefts = cells.filter(shown).map((cell) => cell.getBoundingClientRect().left);

      headings.forEach((heading, index) => {
        const { left, right } = heading.getBoundingClientRect();

        // The last one is set to the right, like the dates under it.
        if (index === headings.length - 1) {
          expect(cells.at(-1)!.getBoundingClientRect().right).toBeCloseTo(right, 0);
        } else {
          expect(
            lefts.some((edge) => Math.abs(edge - left) < 1),
            `${heading.textContent} stands over nothing`,
          ).toBe(true);
        }
      });
    }
  });

  it("gives a phone two lines a row, however long the client's name", async () => {
    await page.viewport(phone.width, phone.height);
    const { container } = draw();

    for (const row of container.querySelectorAll(".request-cols")) {
      if (shown(row)) expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(76);
    }
  });

  it.each([360, phone.width, 768])("shows the end of every reference at %ipx", async (width) => {
    await page.viewport(width, 844);
    const { container } = draw();
    const links = [...container.querySelectorAll<HTMLElement>("li.request-cols a[aria-label]")];

    expect(links.length).toBeGreaterThan(8);

    for (const link of links) {
      const reference = link.getAttribute("aria-label")!.split(/[,，]\s*/).at(-1)!;
      const row = link.closest("li")!;
      const end = [...row.querySelectorAll("span")].find(
        (span) => shown(span) && span.childElementCount === 0 && span.textContent === reference.slice(-6),
      );

      expect(end, reference).toBeDefined();
      expect(end!.scrollWidth).toBeLessThanOrEqual(end!.clientWidth);
      expect(end!.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right);
    }
  });

  it.each([360, phone.width])("has the filters one press away beside a search in use at %ipx", async (width) => {
    await page.viewport(width, phone.height);
    draw("the tender list, filtered");

    const triggers = [...document.querySelectorAll<HTMLElement>("details > summary")].filter(shown);

    expect(triggers).toHaveLength(1);
    expect(triggers[0].getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await userEvent.click(triggers[0]);

    const mine = within(
      screen.getAllByRole("group", { name: messages.tenders.filter.only }).find(shown)!,
    ).getByRole("link", { name: messages.tenders.filter.mine });
    const { left, right } = mine.getBoundingClientRect();

    expect(mine.getAttribute("href")).toContain("q=");
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
    expect(screen.queryAllByRole("searchbox").filter(shown)).toHaveLength(1);
    expectNoSidewaysScroll();
  });

  it.each([360, phone.width, desk.width])("closes the filters when the keyboard goes past them at %ipx", async (width) => {
    await page.viewport(width, phone.height);
    // On a phone the filters are the first thing on the page: something to go back to.
    render(<button type="button">Before</button>);
    draw();

    const box = [...document.querySelectorAll("details")].find(shown)!;
    const trigger = box.querySelector("summary")!;
    const inside = () =>
      [...box.querySelectorAll<HTMLElement>("a[href], input:not([type=hidden])")].filter(shown);

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    expect(box.open).toBe(true);
    const choices = inside();

    // Through every choice it stays, back from the first one to what opened it as well.
    await userEvent.tab();
    expect(document.activeElement).toBe(choices[0]);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(trigger);
    for (const choice of choices) {
      await userEvent.tab();
      expect(document.activeElement).toBe(choice);
      expect(box.open).toBe(true);
    }

    await userEvent.tab();
    expect(box.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(box.open).toBe(false);

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    expect(box.open).toBe(true);
    await userEvent.tab({ shift: true });
    expect(box.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(box.open).toBe(false);
  });

  it("has one search field in sight at each width", async () => {
    const fields = () => screen.queryAllByRole("searchbox").filter(shown);

    await page.viewport(desk.width, desk.height);
    draw("the tender list, filtered");
    expect(fields()).toHaveLength(1);
    await page.viewport(phone.width, phone.height);
    expect(fields()).toHaveLength(1);
  });
});
