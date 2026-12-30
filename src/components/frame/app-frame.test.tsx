import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";

import { useBeneath } from "@/components/panel/beneath";
import en from "@/messages/en.json";

import { AppFrame } from "./app-frame";

/**
 * **Where the reader is while a panel lies over the page** (ADR-0045): in the page. The address
 * bar has the panel's address then, and nothing here may ask it.
 */
const route = vi.hoisted(() => ({ segments: [] as string[] }));

vi.mock("next/navigation", () => ({ useSelectedLayoutSegments: () => route.segments }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => ({}) }));
vi.mock("@/app/actions/org", () => ({ switchOrg: async () => ({}) }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: async () => ({}) }));

beforeEach(() => {
  window.history.replaceState(null, "", "/tenders/a-tender/items/an-item/quote");
});

function Beneath() {
  return <p data-testid="beneath">{useBeneath()}</p>;
}

it.each([
  [["my-work"], en.myWork.title, "/my-work"],
  [["tenders", "a-tender"], en.tenders.title, "/tenders/a-tender"],
])("is in %j with the panel of a price over it", (segments, place, page) => {
  route.segments = segments;
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Bangkok">
      <AppFrame
        account={{
          name: "Anan Wong",
          orgs: [{ id: "org", name: "Siam Harbor Trading" }],
          activeOrgId: "org",
          isOrgAdmin: false,
          theme: "system",
        }}
        panel={<Beneath />}
      >
        <main />
      </AppFrame>
    </NextIntlClientProvider>,
  );

  const marked = screen
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => link.textContent?.trim());

  expect(new Set(marked)).toEqual(new Set([place]));
  // And the panel, which stands outside the frame, is told the same.
  expect(screen.getByTestId("beneath").textContent).toBe(page);
  expect(screen.getByTestId("beneath").closest("[data-app-frame]")).toBeNull();
});
