import { existsSync } from "node:fs";
import { join } from "node:path";

import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import type { Account } from "@/components/frame/account-settings";
import { FrameOrgProvider } from "@/components/frame/page-org";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { SettingsIndex, SettingsScreen } from "./settings-screen";

/**
 * **What Settings offers, and to whom** (#132, ADR-0045).
 *
 * The layout suites walk these screens and measure them; what they cannot say is *which rows
 * were in them*, because a list with a page wrongly drawn measures exactly as well as one
 * without it. So everything here is the whole list, never the absence of one row.
 *
 * jsdom applies no stylesheet, so the tabs a computer has and the list a phone has are both
 * here, and have to say the same thing.
 */
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => ({}) }));
vi.mock("@/app/actions/org", () => ({ switchOrg: async () => ({}) }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: async () => ({}) }));

const administrator: Account = {
  name: "Mali Srisai",
  orgs: [{ id: "org-harbor", name: "Siam Harbor Trading" }],
  activeOrgId: "org-harbor",
  isOrgAdmin: true,
  theme: "system",
};

const member: Account = { ...administrator, name: "Anan Wongchai", isOrgAdmin: false };

function inLocale(locale: string, messages: typeof en, children: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      {children}
    </NextIntlClientProvider>,
  ).container;
}

/** Where each row goes and what it is called, in the order it is drawn. */
function rowsIn(root: HTMLElement): [string, string][] {
  return [...root.querySelectorAll("a")].map((link) => [
    link.getAttribute("href") ?? "",
    (link.textContent ?? "").trim(),
  ]);
}

describe.each([
  ["en", en],
  ["zh-Hans", zhHans],
])("Settings, in %s", (locale, messages) => {
  const five: [string, string][] = [
    ["/settings/people", messages.nav.people],
    ["/settings/group-robot", messages.nav.groupRobot],
    ["/settings/currency-conversion", messages.nav.currencyConversion],
    ["/settings/papers", messages.nav.papers],
    ["/settings/billing", messages.nav.billing],
  ];

  const index = (account: Account, moneyLayer = true) =>
    inLocale(locale, messages, <SettingsIndex account={account} moneyLayer={moneyLayer} />);

  it.each(["people", "group-robot", "currency-conversion", "billing"] as const)(
    "loads %s whole, and has nothing on it used before, where the menu names another company",
    (at) => {
      const reload = vi.fn();

      vi.stubGlobal("location", { ...window.location, reload });

      const under = (frame: string) => (
        <FrameOrgProvider value={frame}>
          <SettingsScreen at={at} moneyLayer orgId="org-harbor">
            <button>Save</button>
          </SettingsScreen>
        </FrameOrgProvider>
      );
      const reach = (root: HTMLElement) => within(root).getByText("Save").closest("[inert]");

      expect(reach(inLocale(locale, messages, under("org-harbor")))).toBeNull();
      expect(reload).not.toHaveBeenCalled();
      expect(reach(inLocale(locale, messages, under("org-other")))).not.toBeNull();
      expect(reload).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    },
  );

  it("offers an Org Admin the company's five pages, under the company's name", () => {
    index(administrator);

    expect(rowsIn(screen.getByRole("region", { name: "Siam Harbor Trading" }))).toEqual(five);
    expect(
      rowsIn(screen.getByRole("navigation", { name: messages.nav.settingsPages })),
    ).toEqual(five);
  });

  it("offers a member who is not an Org Admin none of them, and no heading over nothing", () => {
    const drawn = index(member);

    expect(rowsIn(drawn)).toEqual([]);
    expect(screen.queryByRole("navigation", { name: messages.nav.settingsPages })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 2 }).map((it) => it.textContent)).toEqual([
      member.name,
    ]);
  });

  it("withholds only Foreign prices where the plan has no money layer, and keeps Plan", () => {
    index(administrator, false);

    // Plan is where the money layer is bought (#180), so withholding it with the page it
    // buys would hide the upgrade behind the upgrade.
    const fourLeft = five.filter(([href]) => href !== "/settings/currency-conversion");

    expect(rowsIn(screen.getByRole("region", { name: "Siam Harbor Trading" }))).toEqual(fourLeft);
    expect(
      rowsIn(screen.getByRole("navigation", { name: messages.nav.settingsPages })),
    ).toEqual(fourLeft);
  });

  it("gives everybody their company, their language, light or dark and the way out", () => {
    index(member);

    const own = within(screen.getByRole("region", { name: member.name }));

    expect(own.getByText("Siam Harbor Trading")).toBeDefined();
    expect(own.getAllByRole("button").map((it) => (it.textContent ?? "").trim())).toEqual([
      messages.localeSwitcher.en,
      messages.localeSwitcher["zh-Hans"],
      messages.themeSwitcher.system,
      messages.themeSwitcher.light,
      messages.themeSwitcher.dark,
      messages.nav.signOut,
    ]);
  });

  it("says which page is open, and the way back to the others", () => {
    inLocale(
      locale,
      messages,
      <SettingsScreen at="billing" moneyLayer orgId="org-example">
        <h1>Plan</h1>
      </SettingsScreen>,
    );

    const tabs = screen.getByRole("navigation", { name: messages.nav.settingsPages });
    const back = screen.getByRole("navigation", { name: messages.nav.here });

    expect(
      [...tabs.querySelectorAll("[aria-current]")].map((it) => it.textContent),
    ).toEqual([messages.nav.billing]);
    expect(rowsIn(back)).toEqual([["/settings", messages.nav.settings]]);
    // The page's own heading is the only one of its level.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

/**
 * The one thing a test of a rendered list cannot otherwise catch: a route that moved. The
 * path comes from the list rather than from a table beside it, and is checked against the
 * disk.
 */
describe("every page of Settings", () => {
  it("leads to a route that exists on disk", () => {
    const drawn = inLocale(
      "en",
      en,
      <SettingsIndex account={administrator} moneyLayer />,
    );
    const paths = [...new Set(rowsIn(drawn).map(([href]) => href))];

    // The empty case would pass the comparison below in silence.
    expect(paths).toHaveLength(5);
    expect(
      paths.map((path) => [
        path,
        existsSync(join(process.cwd(), `src/app/(app)${path}/page.tsx`)),
      ]),
    ).toEqual(paths.map((path) => [path, true]));
  });
});
