import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  signInInBrowser,
  signOutInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 8 (English -> Simplified Chinese):
 * Switch the language and find it kept after signing in again.
 *
 * Breaks in the app that would turn this journey red:
 * - `switchLocale` updating only the browser cookie without persisting `users.locale` in
 *   the database (caught specifically because the second sign-in happens in a brand-new,
 *   cookie-free browser context rather than reusing the old cookie jar).
 * - `signInAction` failing to read `user.locale` from the database and copy it into the
 *   `NEXT_LOCALE` cookie before redirecting to `/`.
 * - The Preferences screen's `LocaleSwitcher` failing to trigger the switch or re-render
 *   in the newly chosen language.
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

describe("Journey 8: switching language persists across signing out and signing in again", () => {
  it("remembers Simplified Chinese in a fresh browser session after sign-in at 390×844", async () => {
    world = new JourneyWorld();
    const orgId = await world.createOrg("Harbourstone Medical");
    const member = await world.createMember(orgId, {
      name: "Niran Saelim",
      emailPrefix: "j8-member",
      locale: "en",
    });

    const baseUrl = journeyBaseUrl();

    // Session 1: sign in in English, open Settings, switch to Simplified Chinese, sign out.
    await withPhoneSession(browser, "08-switch-language-session-1", async (page) => {
      await signInInBrowser(page, baseUrl, {
        email: member.email,
        password: member.password,
        locale: "en",
      });

      await page.getByRole("button", { name: en.nav.menu }).click();
      await page.getByRole("menuitem", { name: en.nav.settings }).click();
      await waitVisible(
        page.getByRole("heading", { level: 1, name: en.preferences.title }),
      );

      const zhButton = page.getByRole("button", {
        name: en.localeSwitcher["zh-Hans"],
      });

      await zhButton.click();
      await waitVisible(
        page.getByRole("heading", { level: 1, name: zhHans.preferences.title }),
      );
      await expect
        .poll(() => zhButton.getAttribute("aria-current"))
        .toBe("true");

      await signOutInBrowser(page, "zh-Hans");
    });

    // Session 2: a brand-new browser context with no cookies at all.
    // `/login` begins in the default English locale; signing in must restore Simplified
    // Chinese from `users.locale` on the very first rendered app screen.
    await withPhoneSession(browser, "08-switch-language-session-2", async (page) => {
      await page.goto(`${baseUrl}/login`);
      await waitVisible(page.getByRole("heading", { level: 1, name: en.login.title }));

      await page.getByLabel(en.login.email).fill(member.email);
      await page.getByLabel(en.login.password).fill(member.password);
      await page.getByRole("button", { name: en.login.submit }).click();

      await waitVisible(
        page.getByRole("heading", { level: 1, name: zhHans.tenders.title }),
      );
      await waitVisible(page.getByRole("button", { name: zhHans.tenders.record }));

      const bottomNav = page.getByRole("navigation", {
        name: zhHans.nav.destinations,
      });

      await waitVisible(bottomNav.getByRole("link", { name: zhHans.myWork.title }));
      await waitVisible(bottomNav.getByRole("link", { name: zhHans.tenders.title }));
    });
  });
});
