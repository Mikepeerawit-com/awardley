import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { SignupConfirmForm } from "./signup-confirm-form";

vi.mock("@/app/actions/signup", () => ({ confirmSignUpAction: async () => ({}) }));

/**
 * The page the signup email's link opens. Its reader may not be whoever filled in the
 * form, so what saving creates is on it, above the password, with the way out (#227).
 */
describe("the page a signup link opens", () => {
  it.each([
    ["en", en, "Sign up again"],
    ["zh-Hans", zhHans, "重新注册"],
  ] as const)("shows what will be created before the password: in %s", (locale, m, again) => {
    render(
      <NextIntlClientProvider locale={locale} messages={m} timeZone="Asia/Bangkok">
        <SignupConfirmForm
          token="token"
          details={{ organisation: "Typed Org", name: "Typed Name", reportingCurrency: "SGD" }}
        />
      </NextIntlClientProvider>,
    );

    const password = screen.getByLabelText(m.signup.password);

    for (const [label, value] of [
      [m.signup.organisation, "Typed Org"],
      [m.signup.name, "Typed Name"],
      [m.signup.reportingCurrency, "SGD"],
    ]) {
      const shown = screen.getByText(value);

      expect(shown.previousElementSibling?.textContent).toBe(label);
      expect(shown.compareDocumentPosition(password)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }

    const link = screen.getByRole("link", { name: again });

    expect(link.getAttribute("href")).toBe("/signup");
    // The wait is the honest half: asking sooner is answered and sends nothing.
    expect(link.parentElement?.textContent).toContain("10");
  });
});
