import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddQuote } from "@/components/quotes/add-quote";
import { CorrectQuote } from "@/components/quotes/correct-quote";
import { blankQuote } from "@/lib/quotes/quote-form";
import messages from "@/messages/en.json";

import { BeneathProvider } from "./beneath";
import { PanelRoute } from "./panel-route";

/**
 * **An answer that comes late closes the panel it was asked in, and no other** (ADR-0045). The
 * browser's own Back leaves a panel at once, whatever is on its way in it, and every panel of
 * one Item stands under the same address.
 */
const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
const server = vi.hoisted(() => ({ create: vi.fn(), sign: vi.fn(), record: vi.fn() }));

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => router,
  useParams: () => ({ id: "a-tender", itemId: "an-item" }),
}));
vi.mock("@/app/actions/quotes", () => ({ createQuoteAction: async () => server.create() }));
vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: async () => server.sign(),
  recordQuotePhotosAction: async () => server.record(),
}));
vi.mock("@/app/actions/suppliers", () => ({}));
vi.mock("@/app/actions/tenders", () => ({}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({
    storage: { from: () => ({ uploadToSignedUrl: async () => ({ error: null }) }) },
  }),
}));

const adding = "/tenders/a-tender/items/an-item/quote";
const correcting = `${adding}/a-quote/edit`;

const item = {
  tenderId: "a-tender",
  reference: "T-1012",
  clientName: "Laem Chabang Packaging",
  internalQuoteDeadline: "2026-08-20",
  isLate: false,
  number: 6,
  productName: "Photo sensor, M18",
  quantity: 2500,
  unit: "piece",
  description: null,
  materialCode: null,
  clientRequestNumber: null,
  pictures: [],
  today: "2026-08-12",
};
const blank = blankQuote({ unit: "piece", today: item.today, reportingCurrency: "THB" });
const shared = { item, itemId: "an-item", photoAllowance: null, reportingCurrency: "THB" };

/** What the app draws at an address: the panel, or only the page beneath it. */
const at = (address: string, visit: number) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
    <BeneathProvider value="/tenders/a-tender">
      {address === adding ? (
        <PanelRoute key={visit}>
          <AddQuote
            {...shared}
            defaults={blank}
            noSupplier={[]}
            assignees={[{ id: "anan", name: "Anan Wong" }]}
            readerId="anan"
          />
        </PanelRoute>
      ) : address === correcting ? (
        <PanelRoute key={visit}>
          <CorrectQuote
            {...shared}
            quoteId="a-quote"
            supplierId="a-supplier"
            defaults={{ ...blank, supplierName: "Thana Tools", unitPrice: "185" }}
            conversion={null}
            finder={null}
            isSelected={false}
            photos={[]}
            openMore={false}
          />
        </PanelRoute>
      ) : null}
    </BeneathProvider>
  </NextIntlClientProvider>
);

beforeEach(() => {
  router.back.mockReset();
  server.create.mockReset().mockResolvedValue({ quoteId: "written" });
  server.sign
    .mockReset()
    .mockResolvedValue({ ok: true, uploads: [{ storagePath: "a.jpg", token: "a-token" }] });
  server.record.mockReset();
});
afterEach(() => window.history.replaceState(null, "", "/"));

/** A price that is saved with its photo still on its way. */
async function saveSlowly() {
  const user = userEvent.setup();
  const recorded = Promise.withResolvers<object>();
  let visit = 1;

  server.record.mockReturnValue(recorded.promise);
  window.history.replaceState(null, "", adding);

  const { rerender } = render(at(adding, visit));

  await user.type(screen.getByLabelText("Supplier"), "Ace Medical");
  await user.type(screen.getByLabelText("Price for one piece"), "118");
  await user.upload(
    screen.getByLabelText("Choose photos"),
    new File(["x"], "ace.jpg", { type: "image/jpeg" }),
  );
  await user.click(screen.getByRole("button", { name: "Save THB 118.00" }));
  await waitFor(() => expect(server.record).toHaveBeenCalledOnce());

  return {
    user,
    goTo(address: string) {
      window.history.replaceState(null, "", address);
      rerender(at(address, (visit += 1)));
    },
    async answer() {
      await act(async () => recorded.resolve({}));
      await act(() => new Promise((next) => setTimeout(next, 60)));
    },
  };
}

describe("a save that is answered late", () => {
  it("closes the panel it was asked in", async () => {
    const { answer } = await saveSlowly();

    await answer();
    expect(router.back).toHaveBeenCalledOnce();
  });

  it.each([
    ["the same address, opened again", adding],
    ["a price that is being corrected", correcting],
  ])("leaves %s open, with the draft in it", async (_what, address) => {
    const { user, goTo, answer } = await saveSlowly();

    goTo("/tenders/a-tender");
    goTo(address);
    await user.clear(screen.getByLabelText("Supplier"));
    await user.type(screen.getByLabelText("Supplier"), "Siam Surgical");
    await answer();

    expect(router.back).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Supplier")).toHaveProperty("value", "Siam Surgical");

    // And it can still be closed itself.
    await user.keyboard("{Escape}");
    expect(router.back).toHaveBeenCalledOnce();
  });
});
