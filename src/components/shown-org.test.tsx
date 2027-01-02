import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { BillingPortalForm } from "./admin/billing-portal-form";
import { BillingSubscribeForm } from "./admin/billing-subscribe-form";
import { BillingTrialForm } from "./admin/billing-trial-form";
import { CurrencyConversionForm } from "./admin/currency-conversion-form";
import { GroupRobotForm } from "./admin/group-robot-form";
import { InviteForm } from "./admin/invite-form";
import { MembershipControls } from "./admin/membership-controls";
import { TestMentionButton } from "./admin/test-mention-button";
import { WecomUseridForm } from "./admin/wecom-userid-form";
import { SettingsScreen } from "./settings/settings-screen";
import { useTyped } from "./shown-org";

/**
 * **Every form of Settings says which organisation it was drawn for**, and one that is turned
 * down because the person has changed since keeps what they typed. What the server then does
 * with the word is `src/app/actions/shown-org.test.ts`.
 */

const posted: FormData[] = [];
let answer: { status?: string } = {};

const { action } = vi.hoisted(() => ({
  action: { current: null as unknown as (data: FormData) => Promise<object> },
}));

const answered = (_previous: unknown, data: FormData) => action.current(data);

vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => ({}) }));
vi.mock("@/app/actions/org", () => ({ switchOrg: async () => ({}) }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: async () => ({}) }));
vi.mock("@/app/actions/admin", () => ({
  inviteAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  setWecomUseridAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  sendTestMentionAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  setMembershipDisabledAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  setAccountantAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  setGroupRobotAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  setFxBufferAction: (...asked: Parameters<typeof answered>) => answered(...asked),
}));
vi.mock("@/app/actions/billing", () => ({
  beginTrialAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  startCheckoutAction: (...asked: Parameters<typeof answered>) => answered(...asked),
  manageBillingAction: (...asked: Parameters<typeof answered>) => answered(...asked),
}));

beforeEach(() => {
  posted.length = 0;
  answer = {};
  action.current = async (data) => {
    posted.push(data);

    return answer;
  };
});

type Words = typeof en;

/** Each form, the button that sends it, what is typed on it, and where it says no. */
const forms: Record<
  string,
  {
    draw: () => ReactNode;
    send: (words: Words) => string;
    typed?: (words: Words) => Record<string, string>;
    refusal: (words: Words) => string;
  }
> = {
  "the invitation": {
    draw: () => <InviteForm />,
    send: (words) => words.people.invite.submit,
    typed: (words) => ({
      [words.people.invite.name]: "Suda Example",
      [words.people.invite.email]: "suda@example.test",
    }),
    refusal: (words) => words.people.invite.status.other_org,
  },
  "a WeCom userid": {
    draw: () => <WecomUseridForm userId="suda" value="old" />,
    send: (words) => words.people.wecom.save,
    typed: (words) => ({ [words.people.wecom.label]: "suda-new" }),
    refusal: (words) => words.people.wecom.status.other_org,
  },
  "a test mention": {
    draw: () => <TestMentionButton userId="suda" hasUserid />,
    send: (words) => words.people.wecom.test.send,
    refusal: (words) => words.people.wecom.test.status.other_org,
  },
  "Disabling a colleague": {
    draw: () => <MembershipControls userId="suda" disabledAt={null} />,
    send: (words) => words.people.membership.disable,
    refusal: (words) => words.people.membership.status.other_org,
  },
  "the Group Robot": {
    draw: () => <GroupRobotForm configured />,
    send: (words) => words.groupRobot.save,
    typed: (words) => ({ [words.groupRobot.label]: "https://qyapi.weixin.qq.com/made-up" }),
    refusal: (words) => words.groupRobot.status.other_org,
  },
  "the FX Buffer": {
    draw: () => <CurrencyConversionForm percent={2} />,
    send: (words) => words.currencyConversion.save,
    typed: (words) => ({ [words.currencyConversion.field]: "3.5" }),
    refusal: (words) => words.currencyConversion.status.other_org,
  },
  "a trial": {
    draw: () => <BillingTrialForm />,
    send: (words) => words.billing.trialForm.start,
    refusal: (words) => words.billing.status.other_org,
  },
  subscribing: {
    draw: () => <BillingSubscribeForm live={2} main />,
    send: (words) => words.billing.subscribeForm.submit,
    typed: (words) => ({ [words.billing.subscribeForm.label]: "6" }),
    refusal: (words) => words.billing.status.other_org,
  },
  "the billing portal": {
    draw: () => <BillingPortalForm main />,
    send: (words) => words.billing.portalForm.submit,
    refusal: (words) => words.billing.status.other_org,
  },
};

const page = (what: string, orgId: string, locale = "en", words: Words = en) => (
  <NextIntlClientProvider locale={locale} messages={words} timeZone="Asia/Bangkok">
    <SettingsScreen at="people" moneyLayer orgId={orgId}>
      {forms[what].draw()}
    </SettingsScreen>
  </NextIntlClientProvider>
);

const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);

function type(what: string, words: Words = en) {
  const typed = Object.entries(forms[what].typed?.(words) ?? {});

  for (const [label, value] of typed) fireEvent.change(box(label), { target: { value } });

  return typed;
}

const languages: [string, Words][] = [
  ["en", en],
  ["zh-Hans", zhHans],
];

describe.each(Object.keys(forms))("%s", (what) => {
  it("says which organisation it was drawn for", async () => {
    render(page(what, "org-one"));
    type(what);
    await userEvent.click(screen.getByRole("button", { name: forms[what].send(en) }));

    expect(posted.map((data) => data.getAll("shownOrgId"))).toEqual([["org-one"]]);
  });

  it.each(languages)(
    "says why it was turned down and keeps what was typed, in %s",
    async (locale, words) => {
      answer = { status: "other_org" };
      render(page(what, "org-one", locale, words));

      const typed = type(what, words);

      // Twice, because it is sent again once the person has changed back.
      while (posted.length < 2) {
        await userEvent.click(screen.getByRole("button", { name: forms[what].send(words) }));

        expect((await screen.findByRole("status")).textContent).toBe(forms[what].refusal(words));
        for (const [label, value] of typed) expect(box(label).value).toBe(value);
      }

      expect([...posted[1]]).toEqual([...posted[0]]);
    },
  );

  it("starts again when its page is drawn for another organisation", async () => {
    const { rerender } = render(page(what, "org-one"));
    const typed = type(what);

    rerender(page(what, "org-two"));
    for (const [label, value] of typed) expect(box(label).value).not.toBe(value);

    type(what);
    await userEvent.click(screen.getByRole("button", { name: forms[what].send(en) }));
    expect(posted[0].getAll("shownOrgId")).toEqual(["org-two"]);
  });
});

it("draws a field that was not on the form when it was sent as it would be otherwise", () => {
  function Form() {
    const { keep, typed } = useTyped("other_org");

    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          keep(event);
        }}
      >
        <input name="there" defaultValue="typed" />
        <output>{`${typed("there", "a")} ${typed("absent", "b")}`}</output>
        <button type="submit">Send</button>
      </form>
    );
  }

  render(<Form />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  expect(screen.getByRole("status").textContent).toBe("typed b");
});

it("keeps a refused percentage and later typing while the next reply is missing", async () => {
  answer = { status: "out_of_range" };
  render(page("the FX Buffer", "org-one"));
  const field = box(en.currencyConversion.field);
  const save = screen.getByRole("button", { name: en.currencyConversion.save });
  fireEvent.change(field, { target: { value: "200" } });
  await userEvent.click(save);
  expect((await screen.findByRole("status")).textContent).toBe(en.currencyConversion.status.out_of_range);
  expect(field.value).toBe("200");

  let reject!: (error: Error) => void;
  action.current = () => new Promise((_, fail) => { reject = fail; });
  await userEvent.click(save);
  fireEvent.change(field, { target: { value: "2.5" } });
  reject(new TypeError("Connection lost"));
  expect(await screen.findByRole("alert")).toBeDefined();
  expect(field.value).toBe("2.5");
});

it("keeps an address after a refusal and clears it once saved", async () => {
  render(page("the Group Robot", "org-one"));
  const [[label, address]] = type("the Group Robot");
  const save = screen.getByRole("button", { name: en.groupRobot.save });
  answer = { status: "not_a_wecom_webhook" };
  await userEvent.click(save);
  expect(box(label).value).toBe(address);
  answer = { status: "saved" };
  await userEvent.click(save);
  expect(box(label).value).toBe("");
});

it.each(["already_invited", "plan_limit", "rate_limit"] as const)(
  "keeps both invitation fields after %s and clears them on success",
  async (status) => {
    answer = { status };
    render(page("the invitation", "org-one"));
    const fields = type("the invitation");
    const send = screen.getByRole("button", { name: en.people.invite.submit });
    await userEvent.click(send);
    expect((await screen.findByRole("status")).textContent).toBe(en.people.invite.status[status]);
    for (const [label, value] of fields) expect(box(label).value).toBe(value);
    answer = { status: "sent" };
    await userEvent.click(send);
    for (const [label] of fields) expect(box(label).value).toBe("");
  },
);

it("puts a refused removal beside Remove and leaves a new address in place", async () => {
  answer = { status: "save_failed" };
  render(page("the Group Robot", "org-one"));
  const [[label, address]] = type("the Group Robot");
  const remove = screen.getByRole("button", { name: en.groupRobot.remove });
  await userEvent.click(remove);
  const reply = await screen.findByRole("status");
  expect(reply.textContent).toBe(en.groupRobot.status.save_failed);
  expect(remove.closest("section")?.contains(reply)).toBe(true);
  expect(box(label).value).toBe(address);
});
