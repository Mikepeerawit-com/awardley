import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import type { Account } from "./account-settings";
import { Frame } from "./frame";
import { placeOf, type At } from "./places";

/**
 * **What the frame round every page holds** (ADR-0045): the menu at the side, the bar at the
 * bottom, and what opens from the reader's name.
 *
 * jsdom applies no stylesheet, so both pieces of navigation are here at once, which is what
 * makes them comparable. Which of them is drawn at which width is `frame.layout.test.tsx`'s.
 */
const { switchOrg } = vi.hoisted(() => ({ switchOrg: vi.fn(async () => ({})) }));

vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => ({}) }));
vi.mock("@/app/actions/org", () => ({ switchOrg }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: async () => ({}) }));

const administrator: Account = {
  name: "Mali Srisai",
  orgs: [
    { id: "org-harbor", name: "Siam Harbor Trading" },
    { id: "org-marine", name: "Harbor Marine Supply" },
  ],
  activeOrgId: "org-harbor",
  isOrgAdmin: true,
  theme: "system",
};

const member: Account = {
  ...administrator,
  name: "Anan Wongchai",
  orgs: administrator.orgs.slice(0, 1),
  isOrgAdmin: false,
};

function draw(
  locale: string,
  messages: typeof en,
  { at = placeOf("/tenders"), account = administrator }: { at?: At; account?: Account } = {},
) {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      <Frame at={at} account={account}>
        <main />
      </Frame>
    </NextIntlClientProvider>,
  );

  const [side, bottom] = screen.getAllByRole("navigation", {
    name: messages.nav.destinations,
  });

  return { side, bottom };
}

/** Where each link goes and what it is called, in the order they are drawn. */
function links(nav: HTMLElement): [string, string][] {
  return within(nav)
    .getAllByRole("link")
    .map((link) => [link.getAttribute("href") ?? "", (link.textContent ?? "").trim()]);
}

/** What the reader is told they are in, by each piece of navigation. */
function marked(nav: HTMLElement): [string, string][] {
  return within(nav)
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => [(link.textContent ?? "").trim(), link.getAttribute("aria-current")!]);
}

describe.each([
  ["en", en],
  ["zh-Hans", zhHans],
])("the frame, in %s", (locale, messages) => {
  it("names the same four places at the side and at the bottom, in the same order", () => {
    const { side, bottom } = draw(locale, messages, { account: member });

    expect(links(side)).toEqual([
      ["/tenders", messages.tenders.title],
      ["/my-work", messages.myWork.title],
      ["/suppliers", messages.suppliers.title],
      ["/settings", messages.nav.settings],
    ]);
    expect(links(bottom)).toEqual(links(side));
  });

  it("has the tax invoices first for whoever may use them, and nothing else of the app for an accountant", () => {
    const label = "ใบกำกับภาษี";
    const first = draw(locale, messages, { account: { ...member, invoices: { label, only: false } } });

    expect(links(first.side).map(([href]) => href)).toEqual(["/tax-invoices", "/tenders", "/my-work", "/suppliers", "/settings"]);
    expect(links(first.bottom)).toEqual(links(first.side));
    cleanup();

    const { side, bottom } = draw(locale, messages, { account: { ...member, invoices: { label, only: true } } });

    expect(links(side)).toEqual([["/tax-invoices", label], ["/settings", messages.nav.settings]]);
    expect(links(bottom)).toEqual(links(side));
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href")!)).not.toContainEqual(
      expect.stringMatching(/tenders|my-work|suppliers/),
    );
  });

  it("opens an Administrator's Settings on the company's people, at the side alone", () => {
    const { side, bottom } = draw(locale, messages);

    // On a phone Settings is the list of its pages, and the reader's own part is on it: the
    // menu under their name is not there to hold it.
    expect(links(side).at(-1)![0]).toBe("/settings/people");
    expect(links(bottom).at(-1)![0]).toBe("/settings");
  });

  it("has the way to WeChat under the name of somebody it is on for, and closes behind them", async () => {
    const user = userEvent.setup();

    draw(locale, messages, { account: { ...administrator, hasWechat: true } });
    await user.click(screen.getByRole("button", { name: administrator.name }));

    const way = within(await screen.findByRole("dialog")).getByRole("link", {
      name: messages.wechat.title,
    });

    expect(way.getAttribute("href")).toBe("/settings");
    // Where it leads is the browser's: jsdom goes nowhere.
    way.addEventListener("click", (event) => event.preventDefault());
    await user.click(way);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("has no way to WeChat under anybody else's name", async () => {
    draw(locale, messages);
    await userEvent.setup().click(screen.getByRole("button", { name: administrator.name }));

    expect(within(await screen.findByRole("dialog")).queryByRole("link")).toBeNull();
  });

  it("offers a new client request to everybody", () => {
    draw(locale, messages, { account: member });

    expect(
      screen.getByRole("link", { name: messages.tenders.record }).getAttribute("href"),
    ).toBe("/tenders/new");
  });

  it("says whose client requests these are", () => {
    draw(locale, messages);

    expect(screen.getByRole("link", { name: /Siam Harbor Trading/ })).toBeDefined();
  });

  it("holds the company, the language, light or dark and the way out under the reader's name", async () => {
    const user = userEvent.setup();

    draw(locale, messages);
    await user.click(screen.getByRole("button", { name: administrator.name }));

    const menu = await screen.findByRole("dialog");

    // The whole list in order, so that something left out or added is seen.
    expect(
      within(menu)
        .getAllByRole("button")
        .map((button) => (button.textContent ?? "").trim()),
    ).toEqual([
      "Harbor Marine Supply",
      messages.localeSwitcher.en,
      messages.localeSwitcher["zh-Hans"],
      messages.themeSwitcher.system,
      messages.themeSwitcher.light,
      messages.themeSwitcher.dark,
      messages.nav.signOut,
    ]);

    // The company already open is said and is not a button: pressing it would do nothing.
    expect(
      within(menu).getByText("Siam Harbor Trading").closest("[aria-current]"),
    ).not.toBeNull();

    await user.click(within(menu).getByRole("button", { name: "Harbor Marine Supply" }));
    expect(switchOrg).toHaveBeenCalledWith("org-marine");
  });

  it("closes that menu with Escape and gives the keyboard back to the name", async () => {
    const user = userEvent.setup();

    draw(locale, messages);

    const name = screen.getByRole("button", { name: administrator.name });

    name.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(name);
  });

  it.each([
    ["/tenders", messages.tenders.title, "page"],
    ["/tenders/8f14e45f", messages.tenders.title, "true"],
    ["/tenders/8f14e45f/items/1/quote", messages.tenders.title, "true"],
    ["/my-work", messages.myWork.title, "page"],
    ["/suppliers/8f14e45f", messages.suppliers.title, "true"],
    ["/settings", messages.nav.settings, "page"],
    ["/settings/billing", messages.nav.settings, "true"],
  ])("marks one place in both, on %s", (path, place, value) => {
    const { side, bottom } = draw(locale, messages, { at: placeOf(path) });

    expect(marked(side)).toEqual([[place, value]]);
    expect(marked(bottom)).toEqual([[place, value]]);
  });

  it("marks the button rather than the list while a client request is being started", () => {
    const { side, bottom } = draw(locale, messages, { at: placeOf("/tenders/new") });

    expect(marked(side)).toEqual([]);
    expect(
      screen
        .getByRole("link", { name: messages.tenders.record })
        .getAttribute("aria-current"),
    ).toBe("page");
    // A phone has no such button, and the list is where it was pressed.
    expect(marked(bottom)).toEqual([[messages.tenders.title, "true"]]);
  });

  it("marks nothing on an address that is none of them", () => {
    const { side, bottom } = draw(locale, messages, { at: placeOf("/tendersomething") });

    expect(marked(side)).toEqual([]);
    expect(marked(bottom)).toEqual([]);
  });
});
