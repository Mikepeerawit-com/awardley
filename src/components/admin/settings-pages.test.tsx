import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { GroupRobotStatus } from "./group-robot-form";
import { MembershipList } from "./membership-list";
import { PlanFacts } from "./plan-facts";

const disable = vi.hoisted(() =>
  vi.fn<(previous: unknown, data: FormData) => Promise<{ status: string }>>()
    .mockResolvedValue({ status: "last_admin" }),
);

vi.mock("@/app/actions/admin", () => ({
  setMembershipDisabledAction: disable,
  setAccountantAction: async () => ({}),
  setWecomUseridAction: async () => ({}),
  setGroupRobotAction: async () => ({}),
  sendTestMentionAction: async () => ({}),
}));

const person = {
  id: "one",
  name: "Lin",
  email: "lin@example.test",
  isOrgAdmin: true,
  disabledAt: null,
  isAccountant: false,
  wecomUserid: null,
};

it.each([["en", en], ["zh-Hans", zhHans]] as const)(
  "names each person's controls and keeps the ID when the row moves, in %s",
  async (locale, m) => {
    const user = userEvent.setup();
    const draw = (disabledAt: string | null) => (
      <NextIntlClientProvider locale={locale} messages={m}>
        <MembershipList
          readerId="one"
          members={[
            { ...person, id: "two", name: "Bo", disabledAt: "2026-01-10" },
            { ...person, disabledAt },
          ]}
        />
      </NextIntlClientProvider>
    );
    const { rerender } = render(draw(null));
    const box = screen.getByRole<HTMLInputElement>("textbox", { name: /Lin/ });
    fireEvent.change(box, { target: { value: "lin-new" } });
    expect(screen.getByRole("heading").textContent).toContain(m.people.disabled + " 1");
    expect(screen.getByRole("button", { name: m.people.membership.restore })).toBeDefined();
    const more = screen.getByRole("button", { name: /Lin/ });
    more.focus();
    await user.keyboard("{Enter}");
    const menu = within(await screen.findByRole("dialog"));
    expect(menu.getByRole<HTMLButtonElement>("button", { name: m.people.wecom.test.send }).disabled).toBe(true);
    await user.click(menu.getByRole("button", { name: m.people.membership.disable }));
    expect(await menu.findByText(m.people.membership.status.last_admin)).toBeDefined();
    expect(disable.mock.lastCall?.[1].get("userId")).toBe("one");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(draw("2026-02-01"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Lin/ }).value).toBe("lin-new");
    expect(screen.getAllByRole("button", { name: m.people.membership.restore })).toHaveLength(2);
  },
);

it("keeps the keyboard on the same person's menu after Restore and Disable", async () => {
  const user = userEvent.setup();
  const draw = (disabledAt: string | null) => (
    <NextIntlClientProvider locale="en" messages={en}>
      <MembershipList
        readerId="two"
        members={[{ ...person, disabledAt }, { ...person, id: "two", name: "Wei" }]}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(draw("2026-01-10"));
  const more = screen.getByRole("button", { name: /Lin/ });
  disable.mockResolvedValueOnce({ status: "readmitted" });
  screen.getByRole("button", { name: "Restore" }).focus();
  await user.keyboard("{Enter}");
  await screen.findByText(en.people.membership.status.readmitted);
  rerender(draw(null));
  await waitFor(() => expect(document.activeElement).toBe(more));

  disable.mockResolvedValueOnce({ status: "disabled" });
  await user.keyboard("{Enter}");
  (await screen.findByRole("button", { name: "Disable" })).focus();
  await user.keyboard("{Enter}");
  await screen.findByText(en.people.membership.status.disabled);
  rerender(draw("2026-01-11"));
  await waitFor(() => expect(document.activeElement).toBe(more));
});

it("shows the supplied plan limits and the paid count without assuming a new limit", () => {
  const plan = { id: "paid", membershipCap: null, openTenderCap: null, photosPerItemCap: 17, moneyLayer: true };
  function Facts() {
    const t = useTranslations("billing");
    return <PlanFacts t={t} plan={plan} live={4} paid={6} />;
  }

  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <Facts />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("4 of the 6 paid for")).toBeDefined();
  expect(screen.getByText("17 at most")).toBeDefined();
  expect(screen.getByText("No limit")).toBeDefined();
});

it("points to People only once a group has an address", () => {
  const draw = (configured: boolean) => (
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Bangkok">
      <GroupRobotStatus configured={configured} updatedAt={null} timezone="Asia/Bangkok" />
    </NextIntlClientProvider>
  );
  const { rerender } = render(draw(false));
  expect(screen.getByText(en.groupRobot.notConfigured)).toBeDefined();
  expect(screen.queryByRole("link")).toBeNull();
  rerender(draw(true));
  expect(screen.queryByText(en.groupRobot.notConfigured)).toBeNull();
  expect(screen.getByRole("link").getAttribute("href")).toBe("/settings/people");
});

it("dates the group's address by the organisation's day, not the server's", () => {
  // `UTC` is where the server runs, and it is still the 27th there.
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <GroupRobotStatus configured updatedAt="2026-12-27T18:30:00Z" timezone="Asia/Bangkok" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("Saved on Dec 28, 2026")).toBeDefined();
});
