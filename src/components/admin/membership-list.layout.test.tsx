import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";

import { expectNoSidewaysScroll, phone, undersized } from "@/test/layout";
import { locales, Screen, SettingsBody } from "@/test/screens";

import { InviteForm } from "./invite-form";
import { MembershipList } from "./membership-list";

afterEach(async () => {
  await page.viewport(phone.width, phone.height);
});

it.each(locales)("opens the last person's menu above the phone bar, in %s", async (locale, messages) => {
  await page.viewport(360, 800);
  const members = Array.from({ length: 200 }, (_, i) => ({
    id: String(i),
    name: `Member ${i + 1}`,
    email: `member${i + 1}@example.test`,
    isOrgAdmin: i === 0,
    isAccountant: false,
    wecomUserid: null,
    disabledAt: null,
  }));
  render(
    <Screen locale={locale} messages={messages} at="settings">
      <SettingsBody at="people">
        <MembershipList members={members} readerId="0" />
        <InviteForm />
      </SettingsBody>
    </Screen>,
  );

  const more = screen.getByRole("button", { name: /Member 200/ });
  const row = within(more.closest("li")!);
  const field = row.getByPlaceholderText(messages.people.wecom.placeholder);
  expect(getComputedStyle(field, "::placeholder").color).toBe(
    getComputedStyle(screen.getByText(messages.people.invite.email, { selector: "span" })).color,
  );
  expect(undersized(row.getByRole("button", { name: messages.people.wecom.save }))).toBeNull();
  more.scrollIntoView({ block: "center" });
  more.focus();
  await userEvent.keyboard("{Enter}");
  const menu = await screen.findByRole("dialog");
  const buttons = within(menu).getAllByRole("button");
  expect(buttons).toHaveLength(3);
  expect(buttons.map(undersized)).toEqual([null, null, null]);
  const bar = screen.getByRole("navigation", { name: messages.nav.destinations });
  await expect.poll(() => menu.getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(bar.getBoundingClientRect().top);
  expectNoSidewaysScroll();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement === more).toBe(true);
});
