import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  signOutInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 6 (English):
 * Wrong password, then the right one; sign out; the app's pages ask to sign in again.
 *
 * Breaks in the app that would turn this journey red:
 * - `signInAction` accepting a wrong password, omitting the invalid-credentials alert, or
 *   dropping the typed email on refusal.
 * - `signInAction` failing to authenticate with the right password or failing to set the
 *   session cookies.
 * - `AccountSettings` / `signOutAction` failing to clear the session cookies or redirect to
 *   `/login`.
 * - `proxy.ts` or `(app)/layout.tsx` letting a signed-out browser read `/tenders`,
 *   `/my-work`, `/settings`, or `/tenders/new` without redirecting to `/login`.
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

describe("Journey 6: wrong password, right password, sign out, protected pages ask to sign in", () => {
  it("enforces login and sign-out across app routes at 390×844", async () => {
    const t = messagesFor("en");

    world = new JourneyWorld();
    const orgId = await world.createOrg("Willowbrook Medical");
    const member = await world.createMember(orgId, {
      name: "Suda Chai",
      emailPrefix: "j6-member",
      locale: "en",
    });

    await withPhoneSession(browser, "06-auth-and-sign-out", async (page) => {
      const baseUrl = journeyBaseUrl();

      await page.goto(`${baseUrl}/login`);
      await waitVisible(page.getByRole("heading", { level: 1, name: t.login.title }));

      // 1. Wrong password is refused with an alert and keeps the email filled in.
      await page.getByLabel(t.login.email).fill(member.email);
      await page.getByLabel(t.login.password).fill("not-the-right-password");
      await page.getByRole("button", { name: t.login.submit }).click();

      // Next.js mounts an empty `<next-route-announcer>` with `role="alert"`, so match
      // the login alert by its message rather than taking the first alert in the tree.
      const alert = page.getByRole("alert").filter({ hasText: t.login.error.invalid });

      await waitVisible(alert);
      expect(new URL(page.url()).pathname).toBe("/login");
      expect(await page.getByLabel(t.login.email).inputValue()).toBe(member.email);

      // 2. Right password signs in and opens the worklist.
      await page.getByLabel(t.login.password).fill(member.password);
      await page.getByRole("button", { name: t.login.submit }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));

      // 3. Sign out returns to the login screen.
      await signOutInBrowser(page, "en");
      expect(new URL(page.url()).pathname).toBe("/login");

      // 4. Every protected app page redirects back to `/login` and asks to sign in.
      const protectedScreens = [
        { path: "/tenders", heading: t.tenders.title },
        { path: "/my-work", heading: t.myWork.title },
        { path: "/settings", heading: t.nav.settings },
        { path: "/tenders/new", heading: t.tenders.record },
      ];

      for (const screen of protectedScreens) {
        await page.goto(`${baseUrl}${screen.path}`);
        await waitVisible(page.getByRole("heading", { level: 1, name: t.login.title }));
        expect(new URL(page.url()).pathname).toBe("/login");
        expect(
          await page.getByRole("heading", { level: 1, name: screen.heading }).count(),
        ).toBe(0);
      }
    });
  });
});
