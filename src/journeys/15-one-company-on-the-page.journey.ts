import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/config";
import { desk } from "@/test/layout";
import { phone } from "@/test/phone.mts";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openSettings,
  signInInBrowser,
  waitHidden,
  waitVisible,
  withPhoneSession,
  type Messages,
} from "./browser";
import { type JourneyMember, JourneyWorld, relativeDates } from "./fixtures";

/**
 * Journey 15 (English & Simplified Chinese, on a phone and on a computer):
 * Somebody in two companies has the list open in the first, opens the second on another
 * device, and goes on in the first window. The page they come to and the menu round it are of
 * one company before anything can be sent, and what they type is saved in that one.
 *
 * In the built app and by its own links, because it is the router that keeps the menu while the
 * page in it changes.
 *
 * Breaks in the app that would turn this journey red:
 * - A page of `(app)` drawn without `PageOrg`, or `AppFrame` no longer saying its organisation.
 * - A page that is loaded whole again and again, or for somebody whose company did not change.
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

/** Something only this window has, which is gone once a page is loaded whole. */
const mark = (page: Page) => page.evaluate(() => Object.assign(window, { isKept: true }));
const isKept = (page: Page) => page.evaluate(() => "isKept" in window);

/**
 * Has this window write down each form for a new client request it is given: "out of reach", of a
 * press, the keyboard and a screen reader, or "in reach". It is over too soon to look at.
 */
const watchForms = (page: Page) =>
  page.evaluate(() => {
    sessionStorage.removeItem("forms");
    new MutationObserver(() => {
      for (const field of document.querySelectorAll("form textarea")) {
        const reach = field.closest("[inert]") ? "out of reach" : "in reach";
        const seen = sessionStorage.getItem("forms") ?? "";

        if (!seen.includes(reach)) sessionStorage.setItem("forms", `${seen}${reach};`);
      }
    }).observe(document, { childList: true, subtree: true, attributes: true });
  });
const formsSeen = (page: Page) => page.evaluate(() => sessionStorage.getItem("forms"));

/** Another place, by the link to it that is on the screen. */
const follow = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).filter({ visible: true }).first().click();

describe.each<Locale>(["en", "zh-Hans"])("Journey 15: the company on the page (%s)", (locale) => {
  describe.each([
    ["phone", phone],
    ["computer", desk],
  ] as const)("on a %s", (size, viewport) => {
    const t: Messages = messagesFor(locale);
    let first = "";
    let second = "";
    let member: JourneyMember;
    const nameOf = (org: string) => `${org === first ? "Heron" : "Kestrel"} Trading ${world.run}`;

    async function inTwo() {
      world = new JourneyWorld();
      first = await world.createOrg("Heron Trading");
      second = await world.createOrg("Kestrel Trading");
      member = await world.createMember(first, {
        name: "Mali Suksan",
        emailPrefix: `j15-${size}-${locale}`,
        locale,
      });
      await world.joinOrg(member, second);
    }

    const signIn = async (page: Page) => {
      await page.setViewportSize(viewport);
      await signInInBrowser(page, journeyBaseUrl(), {
        email: member.email,
        password: member.password,
        locale,
      });
    };

    /** Opens another company as the reader does: in Settings, or in the menu under their name. */
    async function switchTo(page: Page, org: string) {
      if (size === "phone") await openSettings(page, t);
      else await page.getByRole("button", { name: member.name, exact: true }).click();

      const company = page.getByRole("button", { name: nameOf(org), exact: true });

      await company.click();
      await waitHidden(company);
      if (size === "computer") await page.keyboard.press("Escape");
    }

    /** The company the menu names. A phone has it on Settings, where the others are buttons. */
    async function framed(page: Page) {
      if (size === "phone") await openSettings(page, t);

      const place =
        size === "phone"
          ? page.getByRole("listitem").filter({ hasNot: page.getByRole("button") })
          : page;

      return place
        .getByText(new RegExp(`^(Heron|Kestrel) Trading ${world.run}$`))
        .filter({ visible: true })
        .first()
        .innerText();
    }

    it("saves a new client request in the company that the menu names", async () => {
      const { daysFromNow } = relativeDates();

      await inTwo();
      await withPhoneSession(browser, `15-new-${size}-${locale}`, async (page) => {
        await signIn(page);
        await waitVisible(page.locator("main").filter({ visible: true }));
        await mark(page);
        await withPhoneSession(browser, `15-other-${size}-${locale}`, async (other) => {
          await signIn(other);
          await switchTo(other, second);
        });

        await watchForms(page);
        await follow(page, t.tenders.record);

        const create = page.getByRole("button", { name: t.tenders.form.create });
        const list = page.getByLabel(t.tenders.list.label, { exact: true });

        await expect.poll(() => isKept(page).catch(() => true), { timeout: 10_000 }).toBe(false);
        await waitVisible(list);
        // The window from before never had one that could be sent.
        expect(await formsSeen(page)).toBe("out of reach;");
        expect(await page.locator("[inert]").count()).toBe(0);

        await mark(page);
        if (size === "computer") expect(await framed(page)).toBe(nameOf(second));

        await list.fill("Cotton swabs 40 box");
        await page.getByRole("button", { name: t.tenders.list.read }).click();
        await waitVisible(page.getByText(t.tenders.list.ready, { exact: true }));
        await page.getByLabel(t.tenders.client, { exact: true }).fill("Fernhill Hospital");
        await page
          .getByLabel(t.tenders.clientSubmissionDeadline, { exact: true })
          .fill(daysFromNow(12));
        await create.click();
        await waitVisible(page.getByRole("heading", { level: 1, name: "Fernhill Hospital" }));

        // Once was enough.
        expect(await isKept(page)).toBe(true);
        expect(await framed(page)).toBe(nameOf(second));
        expect(await world.savedTenderIds(second)).toHaveLength(1);
        expect(await world.savedTenderIds(first)).toHaveLength(0);
      });
    });

    // A phone changes company on a page of its own, which leaves the form.
    if (size === "computer") {
      it("keeps what was begun for one company to that one", async () => {
        const { daysFromNow } = relativeDates();

        await inTwo();
        await withPhoneSession(browser, `15-kept-${size}-${locale}`, async (page) => {
          await signIn(page);
          await follow(page, t.tenders.record);

          const create = page.getByRole("button", { name: t.tenders.form.create });
          const client = page.getByLabel(t.tenders.client, { exact: true });
          const said = page.getByText(
            t.tenders.form.elsewhere.replaceAll("{company}", nameOf(first)),
            { exact: true },
          );

          await page.getByLabel(t.tenders.list.label, { exact: true }).fill("Cotton swabs 40 box");
          await page.getByRole("button", { name: t.tenders.list.read }).click();
          await client.fill("Fernhill Hospital");
          await page
            .getByLabel(t.tenders.clientSubmissionDeadline, { exact: true })
            .fill(daysFromNow(12));
          expect(await create.isEnabled()).toBe(true);
          await mark(page);

          await switchTo(page, second);
          await waitVisible(said);
          expect(await framed(page)).toBe(nameOf(second));
          expect(await client.inputValue()).toBe("Fernhill Hospital");

          // Back to the first on another device. This window still names the second.
          await world.openOrg(member, first);
          expect(await framed(page)).toBe(nameOf(second));
          expect(await create.isDisabled()).toBe(true);
          await create.click({ force: true });
          await client.press("Enter");
          await page.waitForTimeout(1_000);
          expect(await world.savedTenderIds(first)).toHaveLength(0);
          expect(await world.savedTenderIds(second)).toHaveLength(0);

          // And in this window, which goes on where it was.
          await switchTo(page, first);
          await waitHidden(said);
          expect(await framed(page)).toBe(nameOf(first));
          expect(await client.inputValue()).toBe("Fernhill Hospital");
          expect(await isKept(page)).toBe(true);
          await create.click();
          await waitVisible(page.getByRole("heading", { level: 1, name: "Fernhill Hospital" }));
          expect(await world.savedTenderIds(first)).toHaveLength(1);
          expect(await world.savedTenderIds(second)).toHaveLength(0);
        });
      });
    }

    it("is one on every other page too, and nothing is loaded whole while it stays one", async () => {
      await inTwo();
      await withPhoneSession(browser, `15-pages-${size}-${locale}`, async (page) => {
        await signIn(page);

        const settings = async () => {
          await follow(page, t.nav.settings);
          await waitVisible(page.getByRole("heading", { level: 1, name: t.nav.settings }));
        };
        const places: [string, () => Promise<void>][] = [
          ["my work", () => follow(page, t.myWork.title)],
          ["the list", () => follow(page, t.tenders.title)],
          ["settings", settings],
          ["the list", () => follow(page, t.tenders.title)],
        ];

        // Nobody changed company: the window is the one it was.
        await mark(page);
        for (const [, go] of places) await go();
        await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));
        expect(await isKept(page)).toBe(true);

        // Nor is it loaded again where the reader changes company in this very window.
        await switchTo(page, second);
        await follow(page, t.tenders.title);
        await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));
        expect(await isKept(page)).toBe(true);

        let org = second;

        for (const [place, go] of places) {
          // From somewhere else than the place itself: a phone was in Settings a moment ago.
          await follow(page, place === "my work" ? t.tenders.title : t.myWork.title);
          await waitVisible(
            page.getByRole("heading", {
              level: 1,
              name: place === "my work" ? t.tenders.title : t.myWork.title,
            }),
          );
          org = org === first ? second : first;
          await world.openOrg(member, org);
          await mark(page);
          await go();
          await expect.poll(() => isKept(page).catch(() => true), { message: place }).toBe(false);
          await waitVisible(page.locator("main").filter({ visible: true }));
          expect(await page.locator("[inert]").count(), place).toBe(0);
          expect(await framed(page), place).toBe(nameOf(org));
        }
      });
    });
  });
});
