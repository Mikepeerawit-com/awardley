import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BeneathProvider } from "@/components/panel/beneath";
import messages from "@/messages/en.json";

import { AddQuotePanel, CorrectQuotePanel } from "./quote-panels";

/**
 * **What the two panels are sent**, and not only what they draw: whatever a server component
 * hands to a client one is in the page the browser is given, drawn or not. So each claim is made
 * twice, of the panel on the screen and of the data under it.
 */
const page = vi.hoisted(() => ({
  reader: "",
  assignees: [] as { id: string; name: string }[],
  screen: {} as Record<string, unknown>,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({}), headers: async () => new Headers() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ back: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: "a-tender", itemId: "an-item" }),
}));
vi.mock("@/lib/auth/session", () => ({ currentUser: async () => ({ id: page.reader }) }));
vi.mock("@/lib/tenders/tenders", () => ({
  getTender: async () => ({
    id: "a-tender",
    reference: "T-1012",
    clientName: "Laem Chabang Packaging",
    ownerUserId: "mali",
    reportingCurrency: "THB",
    internalQuoteDeadline: "2026-08-20",
    submittedAt: null,
    items: [
      {
        id: "an-item",
        productName: "Photo sensor, M18",
        quantity: 2500,
        unit: "piece",
        description: null,
        materialCode: null,
        clientRequestNumber: null,
        assignees: page.assignees,
      },
    ],
  }),
}));
vi.mock("@/lib/quotes/item-sourcing-screen", () => ({
  loadItemSourcingScreen: async () => page.screen,
}));
vi.mock("@/lib/suppliers/load", () => ({ suppliersFor: async () => [] }));
vi.mock("@/app/actions/quotes", () => ({}));
vi.mock("@/app/actions/suppliers", () => ({}));
vi.mock("@/app/actions/quote-photos", () => ({}));
vi.mock("@/app/actions/tenders", () => ({}));

const anan = { id: "anan", name: "Anan Wong" };
const wei = { id: "wei", name: "Wei Zhang" };
const note = "Only sells 380 V";

const answer = (person: typeof anan, said: string) => ({
  userId: person.id,
  name: person.name,
  note: said,
  createdAt: "2026-08-11T04:00:00Z",
});

const price = {
  id: "a-quote",
  supplierName: "Nakorn Automation",
  unitPrice: 35,
  currency: "CNY",
  quotedUnit: "piece",
  unitPriceReporting: 176.225,
  fxRateApplied: 5.035,
  fxRateAsOf: "2026-08-04",
  fxRateIsStale: true,
  leadTimeDays: null,
  matchType: "exact",
  alternativeProductName: null,
  detailNotes: null,
  quotedAt: "2026-08-12",
  sourcedByUserId: anan.id,
  sourcedByName: anan.name,
  ruledOut: null,
};

beforeEach(() => {
  page.reader = anan.id;
  page.assignees = [wei];
  page.screen = {
    quotes: [],
    photos: new Map(),
    refusals: [answer(wei, note)],
    referenceImages: [],
    timezone: "Asia/Bangkok",
    selectedQuoteId: null,
    photoAllowance: 7,
  };
});

/** The panel as it is drawn, and everything it was handed. */
async function open(panel: Promise<React.ReactElement<{ children: React.ReactElement }>>) {
  const route = await panel;

  cleanup();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <BeneathProvider value="/tenders/a-tender">{route}</BeneathProvider>
    </NextIntlClientProvider>,
  );

  return {
    drawn: screen.getByRole("dialog").textContent,
    sent: JSON.stringify(route.props.children.props),
  };
}

const adding = () => open(AddQuotePanel({ id: "a-tender", itemId: "an-item" }));

describe("the panel for adding a price", () => {
  it("tells somebody who is not on the item nothing the others wrote", async () => {
    const { drawn, sent } = await adding();

    expect(screen.getByRole("button", { name: messages.tenders.assignees.addMe })).toBeDefined();
    expect(drawn).not.toContain(note);
    expect(drawn).not.toContain("found no supplier");
    expect(sent).not.toContain(note);
    expect(JSON.parse(sent)).toMatchObject({ noSupplier: [], photoAllowance: null });
  });

  it("tells them once they are on it", async () => {
    page.assignees = [wei, anan];

    const { drawn, sent } = await adding();

    expect(drawn).toContain(`Wei Zhang found no supplier for this item: ${note}`);
    expect(JSON.parse(sent)).toMatchObject({ photoAllowance: 7 });
  });

  it("leaves them their own answer, given before they were taken off the item", async () => {
    page.screen.refusals = [answer(wei, note), answer(anan, "Asked four suppliers")];

    const { drawn, sent } = await adding();

    expect(drawn).toContain("You found no supplier for this item: Asked four suppliers");
    expect(sent).not.toContain(note);
  });
});

describe("the panel for correcting a price", () => {
  it("says what the reader's own price came to, at which rate, and that it was the last known", async () => {
    page.screen.quotes = [price];

    const { drawn } = await open(
      CorrectQuotePanel({
        id: "a-tender",
        itemId: "an-item",
        quoteId: "a-quote",
        photosFirst: false,
      }),
    );

    expect(drawn).toContain(
      "CNY 35.00 is about THB 176.225 (at 5.035, 4 Aug) · Last known rate",
    );
  });

  it("says nothing of a rate for a price that was not converted", async () => {
    page.screen.quotes = [{ ...price, currency: "THB" }];

    const { drawn, sent } = await open(
      CorrectQuotePanel({
        id: "a-tender",
        itemId: "an-item",
        quoteId: "a-quote",
        photosFirst: false,
      }),
    );

    expect(drawn).not.toContain("is about");
    expect(drawn).not.toContain("Last known rate");
    expect(JSON.parse(sent)).toMatchObject({ conversion: null });
  });
});
