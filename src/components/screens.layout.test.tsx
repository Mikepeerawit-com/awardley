import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { QuoteForm } from "@/components/quotes/quote-form";
import { blankQuote } from "@/lib/quotes/quote-form";
import { Body, locales, Screen, screens, tender, themes } from "@/test/screens";
import {
  column,
  controlRows,
  desk,
  drawn,
  expectNoSidewaysScroll,
  measures,
  overflowing,
  overlapping,
  phone,
} from "@/test/layout";

/**
 * **Whole screens, header and body together** — the shape hand-check 1 of #48 actually
 * reported.
 *
 * The per-component suites each measure one thing in isolation, and that is exactly how
 * #56 got through: `working-sheet.layout.test.tsx` rendered the sheet on a bare page and
 * passed, while the real screen carried the app shell's header above it and overflowed.
 * A guard that never composes the two cannot see the bug the user saw.
 *
 * The screens themselves live in `@/test/screens`, shared with the contact sheet (#78) so
 * that what somebody photographs and what this measures cannot drift apart.
 *
 * **And at two widths, since #97.** ADR-0021 designs each destination for the device its
 * role uses, so a suite that only ever stood at 390px could report green on an app with no
 * desktop design at all — which is exactly what it did. The second `describe` below stands
 * at a desk, where ADR-0022's region and the measure inside it are the only things there
 * are to see: on a phone both are simply the page.
 *
 * Both locales, for the reason #56 gives — *"the labels are translated, so English is not
 * the worst case"*. A Han glyph is about twice the width of a Latin letter, so a shorter
 * Chinese string is not automatically a narrower button.
 *
 * **And both themes at the phone, since #135.** The failure bar the whole layout project
 * is built on is stated at one width; the theme is a second axis across it, and *"holds at
 * 390px in light `en`"* is not evidence about dark `zh-Hans`. A repaint moves borders and
 * washes as well as ink — a hairline that gained a pixel, a chip that took a background it
 * did not have — and every one of those is a width. The desk suite below stays in one
 * theme deliberately: what it pins is the region and the measure, which are lengths
 * written in the stylesheet and cannot be moved by a colour.
 */

describe.each(themes)(`a whole %s screen at ${phone.width}×${phone.height}`, (theme) => {
  it.each(
    locales.flatMap(([locale, messages]) =>
      Object.entries(screens(messages)).map(
        ([name, entry]) => [`${name}, in ${locale}`, locale, messages, entry] as const,
      ),
    ),
  )("does not scroll sideways: %s", (_case, locale, messages, { at, body }) => {
    render(
      <Screen theme={theme} locale={locale} messages={messages} at={at}>
        {body}
      </Screen>,
    );

    expectNoSidewaysScroll();

    // The top line stays one row on every screen, not just when measured on its own.
    expect(topRows()).toBeLessThanOrEqual(1);

    // And the three places are on every screen behind the login, including the ones that
    // stand in for a page (ADR-0045). Exactly one of each is *drawn* at 390px, inside the
    // bar at the bottom: `getAllByRole` does not see the side menu's copy, which is
    // `display: none` here. So this fails both ways, on a screen the bar never reached and
    // on one where the two were drawn at once.
    //
    // Under a panel they are out of reach with the rest of the page, and the way back to them
    // is the panel's own cross.
    const navigation = { name: messages.nav.destinations };

    if (document.querySelector("[data-app-frame][inert]") !== null) {
      expect(screen.queryByRole("navigation", navigation)).toBeNull();
      expect(screen.getByRole("button", { name: messages.app.panel.close })).toBeDefined();
    } else {
      const places = within(screen.getByRole("navigation", navigation));

      for (const place of [
        messages.tenders.title,
        messages.myWork.title,
        messages.nav.settings,
      ]) {
        expect(places.getAllByRole("link", { name: place })).toHaveLength(1);
      }
    }

    // Its words begin 16px in from the edge of the phone, where the drawings put the column
    // of every page. The loading one has none that are drawn.
    if (_case.startsWith("the loading")) {
      expect(column().getBoundingClientRect().left).toBe(16);
    } else {
      expect(column().getBoundingClientRect().left).toBeLessThanOrEqual(16);
    }
  });
});

/**
 * **One region, at the monitor a screen is widest on** (ADR-0022, #131).
 *
 * The suite above is the phone's, and until #97 it was the only one there was: six of the
 * eight screens rendered as a 768px column at every viewport, and nothing could see it,
 * because the one wider test in the repo asserted only that nothing overflowed — which a
 * centred phone column on a 1440px monitor passes perfectly. ADR-0016 calls that a check
 * that cannot fail, and the width assertion below is what replaced it.
 *
 * **What it pins is now one number rather than a table of them.** #97 committed each
 * screen to its own width, and the guard was a hand-maintained row per screen kept honest
 * by a reconciliation test. ADR-0022 replaced the per-screen widths with a single region,
 * so a table under that rule would say the same number on every row — repetition a
 * renamed screen could quietly drop out of, and nothing anybody would notice. The number the
 * change actually introduces is stated once, here, and walked over every screen.
 *
 * **What is still per screen is the measure**, because that is what genuinely varies:
 * how wide a line of a screen's prose and its form fields are allowed to be, inside the
 * region they share. It is declared beside the screen in `@/test/screens` rather than in a
 * table here, and that is the half of this ticket the next ones are built on — a screen
 * added to that record inherits every guard in this file with nothing to remember, so the
 * next screen cannot be the one nobody measured. The reconciliation test that used to keep
 * a separate table naming every screen went with the table: a check that the record agrees
 * with itself is a check that cannot fail (ADR-0016).
 *
 * **1118 since ADR-0045**, where it was 1280: the window, less the side menu (216), the 8px
 * of ground and the two 1px lines the page's panel stands in, and 48px inside the panel on
 * either hand. On a wider monitor the region still stops at 1280. The exception is a page made
 * of rows, which run to the edges of the panel: Settings, the work list and the page of one
 * client request. What is held there is the column their words stand on.
 */
const region = 1118;

describe(`a whole screen at ${desk.width}×${desk.height}`, () => {
  // The layout project's viewport is the phone and every other suite in it depends on
  // that, so whatever this does to the window is undone before the next file runs.
  afterEach(async () => {
    await page.viewport(phone.width, phone.height);
  });

  it.each(
    locales.flatMap(([locale, messages]) =>
      Object.entries(screens(messages)).map(
        ([name, entry]) => [`${name}, in ${locale}`, locale, messages, entry] as const,
      ),
    ),
  )(
    "draws its content in the one region: %s",
    async (_case, locale, messages, entry) => {
      const { at, body, measure } = entry;

      await page.viewport(desk.width, desk.height);

      render(
        <Screen locale={locale} messages={messages} at={at}>
          {body}
        </Screen>,
      );

      const { left, width } = column().getBoundingClientRect();
      const panel = topLine().getBoundingClientRect();

      // Settings is made of rows, whose lines and bands run from one edge of the panel to the
      // other, and its words stand on the same column as every other page's.
      if (at === "settings" || "flush" in entry) {
        expect([left - panel.left, width]).toEqual([0, panel.width]);
        expect(firstWords().left - panel.left).toBe(48);
      } else {
        expect([left - panel.left, width]).toEqual([48, region]);
      }

      // And its prose and its fields inside that region, at the one measure it commits
      // to. `toEqual` on the set rather than a ceiling on each: a screen that quietly
      // stopped drawing a measure column, or drew a second one at another width, is the
      // fault this is here for and a ceiling passes both.
      expect(measures()).toEqual(measure === null ? [] : [measure]);

      // The page moves inside its panel and the window does not, so the side menu and the
      // top line never leave (ADR-0045).
      expect(document.documentElement.scrollHeight).toBe(desk.height);

      expectNoSidewaysScroll();
      expect(topRows()).toBeLessThanOrEqual(1);
    },
  );
});

/**
 * **And at the widths between the two**, where nobody designs and everybody who turns a
 * phone or halves a window arrives (ADR-0045): the narrowest phone, a tablet, and either
 * side of the width where the side menu takes over from the bar at the bottom.
 */
describe("a whole screen at the widths between", () => {
  afterEach(async () => {
    await page.viewport(phone.width, phone.height);
  });

  it.each(
    locales.flatMap(([locale, messages]) =>
      Object.entries(screens(messages)).map(
        ([name, entry]) => [`${name}, in ${locale}`, locale, messages, entry] as const,
      ),
    ),
  )("does not scroll sideways: %s", async (_case, locale, messages, { at, body }) => {
    render(
      <Screen locale={locale} messages={messages} at={at}>
        {body}
      </Screen>,
    );

    for (const width of [360, 768, 1023, 1024]) {
      await page.viewport(width, 800);

      expect(overflowing(document.body), `at ${width}px`).toEqual([]);
      expectNoSidewaysScroll();
      expect(topRows(), `at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
});

/**
 * **No text on top of another, on the two phones.** A line that wraps needs the height of two,
 * and a small line held close under it is drawn over it where that height was not given: as
 * wide as it should be, so nothing above sees it.
 */
describe("the texts of a whole screen on a phone", () => {
  afterEach(async () => {
    await page.viewport(phone.width, phone.height);
  });

  it.each(
    locales.flatMap(([locale, messages]) =>
      Object.entries(screens(messages)).map(
        ([name, entry]) => [`${name}, in ${locale}`, locale, messages, entry] as const,
      ),
    ),
  )("keep clear of each other: %s", async (_case, locale, messages, { at, body }) => {
    render(
      <Screen locale={locale} messages={messages} at={at}>
        {body}
      </Screen>,
    );

    for (const width of [360, 390]) {
      await page.viewport(width, 800);

      expect(overlapping(document.body), `at ${width}px`).toEqual([]);
    }
  });
});

/**
 * The page's own top line, told apart from the headings that share its tag.
 *
 * `ScreenHeader` is a `header` too, so `document.querySelector("header")` is the top line
 * only by document order. The top line is the one that is not inside the body's `main` and
 * is drawn: Settings writes one for each device.
 */
function topLine(): HTMLElement {
  return [...document.querySelectorAll("header")].find(
    (header) => header.closest("main") === null && drawn(header),
  )!;
}

/** How many rows the top line takes, whatever stands open under it: a panel is not a row. */
function topRows(): number {
  const panel = topLine().querySelector<HTMLElement>("details[open] > :not(summary)");

  panel?.style.setProperty("display", "none");
  const rows = controlRows(topLine());
  panel?.style.removeProperty("display");

  return rows;
}

/** Where the first words in the page's body are drawn. */
function firstWords(): DOMRect {
  const walk = document.createTreeWalker(column(), NodeFilter.SHOW_TEXT);
  const range = document.createRange();

  while (walk.nextNode()) {
    const { parentElement } = walk.currentNode;

    // A panel over the page hides all of it from a screen reader, and it is still drawn. The
    // names over the columns are not where a page's words begin: each stands over its own.
    if (parentElement === null || parentElement.closest(".sr-only, [aria-hidden]:not([data-app-frame])")) continue;
    if (!drawn(parentElement)) continue;

    range.selectNodeContents(walk.currentNode);

    return range.getBoundingClientRect();
  }

  throw new Error("this page drew no words");
}

/**
 * The sourcing screen once photos have been picked on the way in.
 *
 * Separate from the table above because it is the only case that has to *do* something
 * before it can be measured: the held-photo list does not exist until somebody picks a
 * file, and it is the part of #60 that is new markup on the screen the complaint came
 * from. A camera hands over names nobody chose the width of — `IMG_20260812_143507.jpg`
 * off an Android, and worse off anything that syncs — beside a Remove button on a 390px
 * phone, which is the row that has to hold.
 */
describe(`the create-a-Quote form with photos held, at ${phone.width}×${phone.height}`, () => {
  it.each(locales)("does not scroll sideways: in %s", async (locale, m) => {
    const user = userEvent.setup();

    render(
      <Screen locale={locale} messages={m}>
        <Body>
          <QuoteForm
            tenderId={tender.id}
            tenderItemId="item-gloves"
            defaults={blankQuote({ unit: "piece", today: "2026-08-12", reportingCurrency: "THB" })}
            reportingCurrency="THB"
            // Uncapped: the widest the picker ever is, which is what a width bar
            // measures.
            photoAllowance={null}
          />
        </Body>
      </Screen>,
    );

    await user.upload(screen.getByLabelText(m.quotes.photos.choose), heldPhotos);

    // The list is really there, so a picker that silently dropped the files would fail
    // here rather than pass by measuring nothing.
    expect(screen.getAllByRole("button", { name: /IMG[-_]2026/ })).toHaveLength(2);

    expectNoSidewaysScroll();
  });
});

/**
 * Two names of the kind a phone actually produces: one an Android camera's, one the
 * unbroken run a sync client makes of a shared album. Neither is invented.
 */
const heldPhotos = [
  new File([new Uint8Array([0xff, 0xd8])], "IMG_20260812_143507.jpg", {
    type: "image/jpeg",
  }),
  new File(
    [new Uint8Array([0xff, 0xd8])],
    "IMG-20260812-WA0043-ShanghaiKindlyMedicalNitrileGloveCartonLabel.jpg",
    { type: "image/jpeg" },
  ),
];
