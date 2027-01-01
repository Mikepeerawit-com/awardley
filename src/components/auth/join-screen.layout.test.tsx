import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import type { JoinState } from "@/app/auth/confirm/join/actions";
import { drawn, expectNoSidewaysScroll, phone } from "@/test/layout";
import { locales, type Messages, signedOutScreens, SignedOut } from "@/test/screens";

import { JoinForm } from "./join-form";
import { JoinScreen } from "./join-screen";
import { joinWording } from "./join-wording";

/**
 * **The Join screen on a phone, in each state it has** (#218).
 *
 * It draws both languages whichever one the app is in, because its reader has not chosen
 * one, so it is asked for both in both. The refusals exist only after a press.
 */
let answer: JoinState = {};

vi.mock("@/app/auth/confirm/join/actions", () => ({ joinAction: async () => answer }));

const states = [
  ["at rest", undefined],
  ["when the link no longer works", "link_invalid"],
  ["when it should be tried again", "try_again"],
  ["when the password was not saved", "not_saved"],
  ["when the place has ended", "disabled"],
] as const;

const cases = locales.flatMap(([locale, messages]) =>
  states.map(([state, error]) => ({ locale, messages, state, error })),
);

function draw(locale: "en" | "zh-Hans", messages: Messages, body: ReactNode) {
  return render(
    <SignedOut locale={locale} messages={messages}>
      {body}
    </SignedOut>,
  );
}

function switcher(container: HTMLElement) {
  return locales
    .map(([, messages]) => messages.localeSwitcher.label)
    .map((label) => container.querySelector(`nav[aria-label="${label}"]`))
    .find((nav) => nav !== null);
}

beforeEach(async () => {
  answer = {};
  await page.viewport(phone.width, phone.height);
});

describe("the join screen", () => {
  it.each(cases)(
    `fits ${phone.width}×${phone.height} in both languages $state, with the app in $locale`,
    async ({ locale, messages, error }) => {
      const { container, findByRole, getByLabelText, getByRole, getByText } = draw(
        locale,
        messages,
        <JoinScreen>
          <JoinForm tokenHash="a-made-up-token" />
        </JoinScreen>,
      );

      if (error) {
        answer = { error };
        await userEvent.type(getByLabelText(/^New password/), "a-made-up-password");
        await userEvent.type(getByLabelText(/^Repeat password/), "a-made-up-password");
        await userEvent.click(getByRole("button"));
        await findByRole("alert");
      }

      const final = error === "link_invalid" || error === "disabled";
      const sentences = Object.values(joinWording).flatMap((words) => [
        words.title,
        ...(error ? [words.error[error]] : []),
        ...(final
          ? [words.signIn]
          : [words.password, words.requirement, words.confirmation, words.submit]),
      ]);

      for (const sentence of sentences) {
        expect(drawn(getByText(sentence)), sentence).toBe(true);
      }

      const control = getByRole(final ? "link" : "button");

      expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(switcher(container)).toBeUndefined();
      expectNoSidewaysScroll();
    },
  );
});

describe("every other signed-out screen", () => {
  const others = locales.flatMap(([locale, messages]) =>
    Object.entries(signedOutScreens(messages)).map(
      ([name, entry]) => [name, locale, messages, entry.body] as const,
    ),
  );

  it.each(others)(
    "still offers the language switcher: %s, in %s",
    (_, locale, messages, body) => {
      const nav = switcher(draw(locale, messages, body).container);

      expect(nav).toBeDefined();
      expect(drawn(nav as HTMLElement)).toBe(true);
    },
  );
});
