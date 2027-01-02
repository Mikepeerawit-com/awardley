import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { joinWording } from "@/components/auth/join-wording";

import {
  journeyBaseUrl,
  launchJourneyBrowser,
  messagesFor,
  openSettings,
  signInInBrowser,
  signOutInBrowser,
  waitVisible,
  withPhoneSession,
} from "./browser";
import { JourneyWorld } from "./fixtures";

/**
 * Journey 17 (English):
 * An Org Admin invites a colleague; the colleague opens the link in the email, leaves,
 * opens it again, joins with a password, signs out and signs in again.
 *
 * Breaks in the app that would turn this journey red:
 * - The email's link not leading to the Join page, or opening it using the Invite up.
 * - Joining without saving the password, or not signing the colleague in.
 * - The saved password not being the one they can sign in with afterwards.
 */

const password = "a-made-up-password";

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

/** The link in the Invite, read from the local mailbox, at the address this run's app has. */
async function invitedLink(email: string): Promise<string> {
  const mailbox = `http://127.0.0.1:${process.env.SUPABASE_INBUCKET_PORT ?? "54324"}/api/v1`;

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const found = await fetch(`${mailbox}/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await found.json()) as { messages: { ID: string }[] };

    if (messages.length > 0) {
      const message = await fetch(`${mailbox}/message/${messages[0].ID}`);
      const { HTML } = (await message.json()) as { HTML: string };
      const href = /href="([^"]+)"/.exec(HTML)?.[1].replaceAll("&amp;", "&") ?? "";
      const { pathname, search } = new URL(href);

      return `${journeyBaseUrl()}${pathname}${search}`;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`no Invite reached ${email}`);
}

describe("Journey 17: an Invite, from the email to signing in again", () => {
  it("joins with a password and comes back with it at 390×844", async () => {
    const t = messagesFor("en");

    world = new JourneyWorld();
    const admin = await world.signUpOrg("Willowbrook Medical", {
      name: "Niran Saelim",
      emailPrefix: "j17-admin",
    });
    const email = `j17-invited-${world.run}@example.test`;

    await withPhoneSession(browser, "17-invite", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), admin);
      await openSettings(page, t);
      await page.getByRole("link", { name: t.nav.people, exact: true }).click();

      const form = page.getByRole("form", { name: t.people.invite.title });

      await form.getByLabel(t.people.invite.name, { exact: true }).fill("Kanya Wattana");
      await form.getByLabel(t.people.invite.email, { exact: true }).fill(email);
      await form.getByRole("button", { name: t.people.invite.submit }).click();
      await waitVisible(form.getByText(t.people.invite.status.sent));
    });

    await world.adopt(email);

    const link = await invitedLink(email);

    await withPhoneSession(browser, "17-join", async (page, context) => {
      await page.goto(link);
      await waitVisible(page.getByText(joinWording.en.title));
      expect(await context.cookies()).toEqual([]);

      // They leave, and the same link is still good.
      await page.goto(`${journeyBaseUrl()}/login`);
      await page.goto(link);
      await page.getByLabel(joinWording.en.password).fill(password);
      await page.getByLabel(joinWording.en.confirmation).fill(password);
      await page.getByRole("button", { name: joinWording.en.submit }).click();

      // The form's own button: the switcher above it has one of the same name.
      const languages = page.locator("form");

      await languages.getByRole("button", { name: t.chooseLanguage.option.en }).click();
      await waitVisible(page.getByRole("heading", { level: 1, name: t.tenders.title }));
      await signOutInBrowser(page, "en");
    });

    await withPhoneSession(browser, "17-sign-in-again", async (page) => {
      await signInInBrowser(page, journeyBaseUrl(), { email, password });
    });
  });
});
