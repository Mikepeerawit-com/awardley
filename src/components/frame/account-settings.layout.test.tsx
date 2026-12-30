import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { AccountMenu } from "@/components/frame/account-menu";
import { AccountSettings } from "@/components/frame/account-settings";
import { desk, phone } from "@/test/layout";
import { administrator, Ground, locales, type Messages } from "@/test/screens";
import type { Locale } from "@/i18n/config";
import type { ThemeChoice } from "@/lib/theme/config";

/**
 * **Changing a setting from the keyboard leaves the keyboard where it was** (ADR-0045).
 *
 * In a real browser, because the fault is the browser's: Chromium takes the focus off a
 * button that becomes disabled or leaves the page, and jsdom does neither. Each save here is
 * held open until the test lets it go, and the page then changes the way the server's answer
 * changes it.
 */
const { saves, press } = vi.hoisted(() => {
  const saves: { value: string; finish: () => void }[] = [];

  return {
    saves,
    press: (value: string) =>
      new Promise<void>((finish) => saves.push({ value, finish: () => finish() })),
  };
});

vi.mock("@/app/actions/org", () => ({ switchOrg: press }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: press }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: press }));

type Saved = { locale?: Locale; theme?: ThemeChoice; activeOrgId?: string };

/** The menu or the page, as the server draws it for what is saved. */
function Account({
  variant,
  locale = "en",
  theme = "system",
  activeOrgId = administrator.activeOrgId,
}: Saved & { variant: "menu" | "page" }) {
  const account = { ...administrator, theme, activeOrgId };

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={Object.fromEntries(locales)[locale] as Messages}
      timeZone="Asia/Bangkok"
    >
      <Ground locale={locale} theme="light">
        {variant === "menu" ? (
          <AccountMenu account={account} />
        ) : (
          <AccountSettings account={account} variant="page" />
        )}
      </Ground>
    </NextIntlClientProvider>
  );
}

const [, marine] = administrator.orgs;
const messages = locales[0][1];
const focused = () => document.activeElement as HTMLElement;

beforeEach(async () => {
  saves.length = 0;
  await page.viewport(desk.width, desk.height);
});

afterEach(async () => {
  await page.viewport(phone.width, phone.height);
});

describe.each(["menu", "page"] as const)("the settings of an account, as a %s", (variant) => {
  it.each<[string, string, string, Saved]>([
    ["the company", marine.name, marine.id, { activeOrgId: marine.id }],
    ["the language", messages.localeSwitcher["zh-Hans"], "zh-Hans", { locale: "zh-Hans" }],
    ["the theme", messages.themeSwitcher.dark, "dark", { theme: "dark" }],
  ])("keeps the keyboard on %s it chose", async (_, name, value, saved) => {
    const { rerender } = render(<Account variant={variant} />);

    if (variant === "menu") {
      screen.getByRole("button", { name: administrator.name }).focus();
      await userEvent.keyboard("{Enter}");
      await screen.findByRole("dialog");
    }

    const choice = screen.getByRole("button", { name });
    const words = choice.textContent;

    choice.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => choice.getAttribute("aria-disabled")).toBe("true");

    // While it is saved: still there, and pressing again asks for nothing again.
    expect(focused()).toBe(choice);
    await userEvent.keyboard("{Enter}");
    expect(saves.map((save) => save.value)).toEqual([value]);

    // The server's answer changes the page in the same step as the saving ends.
    rerender(<Account variant={variant} {...saved} />);
    saves[0].finish();
    await expect.poll(() => document.querySelector("[aria-disabled=true]")).toBeNull();

    await expect.poll(() => focused().getAttribute("aria-current")).toBe("true");
    expect(focused().textContent).toBe(words);

    // On from there with Tab: to the next thing here, and not to the top of the page.
    const chosen = focused();

    await userEvent.keyboard("{Tab}");
    expect(focused()).not.toBe(document.body);
    expect(
      chosen.compareDocumentPosition(focused()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    if (variant === "menu") {
      expect(within(screen.getByRole("dialog")).getAllByRole("button")).toContain(focused());

      await userEvent.keyboard("{Escape}");
      await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
      expect(focused()).toBe(screen.getByRole("button", { name: administrator.name }));
    }
  });
});
