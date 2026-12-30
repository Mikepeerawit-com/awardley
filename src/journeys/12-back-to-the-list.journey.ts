import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { desk } from "@/test/layout";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signInInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 12 (English, on a computer):
 * Read down the list, change its view, open a client request, and go Back through all of it.
 *
 * In the built app, because it is the router's own order that decides: on Back it changes the
 * address first and draws the rows a moment later.
 *
 * Breaks in the app that would turn this journey red:
 * - `Scroller` keeping one place for the list instead of one for each view of it.
 * - The list drawn outside the box that keeps the place.
 */

let browser: Browser;
let world: JourneyWorld;

beforeAll(async () => {
  browser = await launchJourneyBrowser();
});

afterEach(async () => {
  await world?.cleanup();
});

afterAll(async () => {
  await browser?.close();
});

const place = (page: Page) =>
  page.evaluate(() => document.querySelector("main")!.parentElement!.scrollTop);

const scrollTo = async (page: Page, top: number) => {
  await page.evaluate((to) => {
    document.querySelector("main")!.parentElement!.scrollTop = to;
  }, top);
  await expect.poll(() => place(page)).toBe(top);
};

describe("Journey 12: Back finds the place in every view of the list", () => {
  it("keeps the place in two views, and after a client request was opened", async () => {
    const t = messagesFor("en");
    const { daysFromNow } = relativeDates();

    world = new JourneyWorld();
    const owner = await world.createMember(await world.createOrg("Larkfield Medical"), {
      name: "Mali Suksan",
      emailPrefix: "j12-owner",
      locale: "en",
    });

    for (let number = 1; number <= 40; number++) {
      await world.createTender(owner, {
        clientName: `Clinic ${number}`,
        title: "Dressings",
        dateReceived: daysFromNow(-1),
        internalQuoteDeadline: daysFromNow(3),
        clientSubmissionDeadline: daysFromNow(3 + number),
        expectedDecisionDate: null,
        notes: null,
        items: [{ productName: "Gauze", description: null, quantity: 10, unit: "box" }],
      });
    }

    await withPhoneSession(browser, "12-back-to-the-list", async (page) => {
      await page.setViewportSize(desk);
      await signInInBrowser(page, journeyBaseUrl(), {
        email: owner.email,
        password: owner.password,
      });

      const view = (name: string) =>
        page
          .getByRole("navigation", { name: t.tenders.filter.viewsLabel })
          .getByRole("link", { name, exact: true });
      const chosen = async (name: string) =>
        expect.poll(() => view(name).getAttribute("aria-current")).toBe("true");

      await waitVisible(page.getByRole("link", { name: /^Clinic 1,/ }));
      await view(t.tenders.filter.everything).click();
      await chosen(t.tenders.filter.everything);
      await scrollTo(page, 300);
      await view(t.tenders.filter.mine).click();
      await chosen(t.tenders.filter.mine);
      await scrollTo(page, 600);

      await page.getByRole("link", { name: /^Clinic 25,/ }).click();
      await waitVisible(page.locator("#items"));
      expect(await place(page)).toBe(0);

      await page.goBack();
      await chosen(t.tenders.filter.mine);
      await expect.poll(() => place(page)).toBe(600);
      await page.goBack();
      await chosen(t.tenders.filter.everything);
      await expect.poll(() => place(page)).toBe(300);
      await page.goForward();
      await chosen(t.tenders.filter.mine);
      await expect.poll(() => place(page)).toBe(600);
    });
  });
});
