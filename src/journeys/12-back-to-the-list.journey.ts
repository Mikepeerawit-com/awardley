import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { desk } from "@/test/layout";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  pricePanel,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { type JourneyMember, JourneyWorld, relativeDates } from "./fixtures";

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
 * - The list no longer keeping what is read after a price was closed or saved over it.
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

/** Somebody with forty client requests, each of which wants their own price. */
async function longList(emailPrefix: string): Promise<JourneyMember> {
  const { daysFromNow } = relativeDates();

  world = new JourneyWorld();
  const owner = await world.createMember(await world.createOrg("Larkfield Medical"), {
    name: "Mali Suksan",
    emailPrefix,
    locale: "en",
  });

  for (let number = 1; number <= 40; number++) {
    const tender = await world.createTender(owner, {
      clientName: `Clinic ${number}`,
      title: "Dressings",
      dateReceived: daysFromNow(-1),
      internalQuoteDeadline: daysFromNow(3),
      clientSubmissionDeadline: daysFromNow(3 + number),
      expectedDecisionDate: null,
      notes: null,
      items: [{ productName: `Gauze ${number}`, description: null, quantity: 10, unit: "box" }],
    });

    await world.assign(owner, tender.items[0].id, owner);
  }

  return owner;
}

describe("Journey 12: Back finds the place in every view of the list", () => {
  it("keeps the place in two views, and after a client request was opened", async () => {
    const t = messagesFor("en");
    const owner = await longList("j12-owner");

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

  it.each(["the list", "My work"] as const)(
    "keeps the place in %s under a price that is closed or saved, and goes on keeping it",
    async (which) => {
      const t = messagesFor("en");
      const owner = await longList(which === "the list" ? "j12-list" : "j12-work");

      await withPhoneSession(browser, "12-price-over-the-list", async (page) => {
        await page.setViewportSize(desk);
        await signInInBrowser(page, journeyBaseUrl(), {
          email: owner.email,
          password: owner.password,
        });
        if (which === "My work") {
          await page
            .getByRole("navigation", { name: t.nav.destinations })
            .getByRole("link", { name: t.myWork.title })
            .click();
        }

        const row = (clinic: number) =>
          page.locator("main li").filter({
            has: page.getByRole("link", {
              name: new RegExp(which === "the list" ? `^Clinic ${clinic},` : `^Gauze ${clinic}\\b`),
            }),
          });
        const key = (clinic: number) => row(clinic).getByRole("button", { name: /^Add price/ });
        const panel = pricePanel(page, t.quotes.addTitle);

        await waitVisible(key(1));
        await scrollTo(page, 300);
        await key(16).click();
        await waitVisible(panel);
        expect(await place(page)).toBe(300);
        await page.goBack();
        await waitHidden(panel);
        expect(await place(page)).toBe(300);

        // Closed, the list goes on remembering where it is read.
        await scrollTo(page, 420);
        await key(18).click();
        await panel.getByLabel(t.quotes.supplier, { exact: true }).fill("Harbor Medical Supply");
        await panel.getByLabel(t.quotes.priceForOne.replace("{unit}", "box")).fill("145");
        await panel
          .getByRole("button", { name: t.quotes.saveAmount.replace("{amount}", "THB 145.00") })
          .click();
        await waitHidden(panel);
        await waitHidden(key(18));
        expect(await place(page)).toBe(420);

        await scrollTo(page, 540);
        await row(22).getByRole("link").first().click();
        await waitVisible(page.locator("#items"));
        await page.goBack();
        await waitVisible(key(22));
        await expect.poll(() => place(page)).toBe(540);
      });
    },
  );
});
