import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "@/app/globals.css";
import "@/components/home.css";
import { WaitingListForm } from "@/components/waiting-list-form";
import en from "@/messages/en.json";
import { phone } from "@/test/layout";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/waiting-list", () => ({ joinWaitingList: submit }));

afterEach(cleanup);

it("keeps the desktop confirmation on dark paper with a visible edge", async () => {
  const session = cdp();
  try {
    await page.viewport(1440, 900);
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    submit.mockResolvedValueOnce({ status: "sent" });
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <div className="homePage"><section id="waiting-list"><WaitingListForm /></section></div>
      </NextIntlClientProvider>,
    );
    const field = screen.getByRole("textbox");
    expect(getComputedStyle(field).borderTopColor).toBe("rgb(136, 137, 148)");
    fireEvent.change(field, { target: { value: "buyer@example.org" } });
    fireEvent.click(screen.getByRole("button"));
    const panel = getComputedStyle(await screen.findByRole("status"));
    expect(panel.color).toBe("rgb(246, 246, 247)");
    expect(panel.backgroundColor).toBe("rgb(25, 26, 30)");
    expect(panel.borderTopColor).toBe("rgb(136, 137, 148)");
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
    await page.viewport(phone.width, phone.height);
  }
});

it.each(["invalid", "failed"] as const)("keeps the email after a %s reply", async (status) => {
  if (status === "invalid") submit.mockResolvedValueOnce({ status });
  else submit.mockRejectedValueOnce(new Error("Offline"));

  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <WaitingListForm />
    </NextIntlClientProvider>,
  );
  const field = screen.getByRole<HTMLInputElement>("textbox");
  const email = "buyer@example.org";
  fireEvent.change(field, { target: { value: email } });
  fireEvent.click(screen.getByRole("button"));
  expect((await screen.findByRole("alert")).textContent).toBe(en.beta[status]);
  expect(field.value).toBe(email);
});
