import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import en from "@/messages/en.json";

import { SignupForm } from "./signup-form";

vi.mock("@/app/actions/signup", () => ({
  signUpAction: async (_previous: unknown, data: FormData) => ({
    error: "incomplete",
    reportingCurrency: data.get("reportingCurrency"),
  }),
}));

it("keeps the reporting currency when signup is refused", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <SignupForm />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(en.signup.name), "Nok");
  await user.type(screen.getByLabelText(en.signup.email), "nok@example.test");
  await user.type(screen.getByLabelText(en.signup.organisation), "Example");
  await user.selectOptions(screen.getByRole("combobox"), "USD");
  await user.type(screen.getByLabelText(en.signup.code), " ");
  await user.click(screen.getByRole("button"));
  await screen.findByRole("alert");

  expect(screen.getByRole("combobox")).toHaveProperty("value", "USD");
});
