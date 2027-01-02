import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BeneathProvider } from "@/components/panel/beneath";
import { PanelClose } from "@/components/panel/panel";
import { blankQuote } from "@/lib/quotes/quote-form";
import messages from "@/messages/en.json";

import { AddQuote } from "./add-quote";

/**
 * **The panel a price is added in**: what it says about the Item, and its other answer, "No
 * supplier found". The form itself is `quote-form.test.tsx`'s.
 */
const server = vi.hoisted(() => ({
  create: vi.fn(),
  record: vi.fn(),
  clear: vi.fn(),
  join: vi.fn(),
}));

vi.mock("@/app/actions/suppliers", () => ({}));
vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: async () => server.create(),
  recordNoSupplierFoundAction: async (_previous: unknown, formData: FormData) =>
    server.record(Object.fromEntries(formData)),
  clearNoSupplierFoundAction: async (_previous: unknown, formData: FormData) =>
    server.clear(Object.fromEntries(formData)),
}));
vi.mock("@/app/actions/quote-photos", () => ({}));
vi.mock("@/app/actions/tenders", () => ({
  addAssigneeAction: async (_previous: unknown, formData: FormData) =>
    server.join(Object.fromEntries(formData)),
}));

beforeEach(() => {
  server.create.mockReset().mockResolvedValue({});
  server.record.mockReset().mockResolvedValue({});
  server.clear.mockReset().mockResolvedValue({});
  server.join.mockReset().mockResolvedValue({});
});

type Props = ComponentProps<typeof AddQuote>;

const item: Props["item"] = {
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

const anan = { id: "anan", name: "Anan Wong" };
const wei = { id: "wei", name: "Wei Zhang" };

const answer = (person: typeof anan, note: string | null) => ({
  userId: person.id,
  name: person.name,
  note,
  createdAt: "2026-08-11T04:00:00Z",
});

const closed = vi.fn();

function draw({
  beneath = "/tenders/a-tender",
  about,
  ...props
}: { beneath?: string; about?: Partial<Props["item"]> } & Partial<Props> = {}) {
  closed.mockReset();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <BeneathProvider value={beneath}>
        <PanelClose value={closed}>
          <AddQuote
            item={{ ...item, ...about }}
            itemId="an-item"
            defaults={blankQuote({ unit: "piece", today: item.today, reportingCurrency: "THB" })}
            reportingCurrency="THB"
            photoAllowance={null}
            noSupplier={[]}
            assignees={[anan]}
            readerId="anan"
            {...props}
          />
        </PanelClose>
      </BeneathProvider>
    </NextIntlClientProvider>,
  );
}

describe("what the price is for", () => {
  it("is the item and how many, over the client request that says the rest", () => {
    draw();

    const said = screen.getByRole("dialog").textContent;

    expect(said).toContain("Item 6 Photo sensor, M18 2,500 × piece needed");
    expect(said).not.toContain("Laem Chabang Packaging");
  });

  it.each(["/my-work", "/tenders/a-tender/items/an-item/quote"])(
    "says whose request it is, and by when, over %s",
    (beneath) => {
      // Two clients ask for the same product, and nothing behind the panel tells which.
      draw({ beneath });

      const said = screen.getByRole("dialog").textContent;

      expect(said).toContain("T-1012 · Item 6");
      expect(said).toContain("Laem Chabang Packaging · Prices needed by 20 Aug");
    },
  );

  it("shows the client's own codes, each under its name, and no row for one that is not there", () => {
    draw({ about: { materialCode: "MAT-7741", clientRequestNumber: "" } });

    expect(screen.getByText("Material code: MAT-7741")).toBeDefined();
    expect(screen.queryByText(/request number/)).toBeNull();
  });
});

describe("No supplier found", () => {
  const turn = (name: string) => screen.getByRole("button", { name });

  it("is saved for this reader with the note, and closes the panel", async () => {
    const user = userEvent.setup();

    draw();
    await user.click(turn("No supplier found"));

    expect(screen.getByRole("dialog", { name: "No supplier found" })).toBeDefined();
    // Ready to be typed in, like the first field of the face before it.
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note" }));

    await user.type(screen.getByRole("textbox", { name: "Note" }), "Only sells 380 V");
    await user.click(turn("Save"));

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(server.record).toHaveBeenCalledExactlyOnceWith({
      tenderId: "a-tender",
      tenderItemId: "an-item",
      note: "Only sells 380 V",
    });
  });

  it("keeps what was typed of a price for whoever turns back to it", async () => {
    const user = userEvent.setup();

    draw();
    await user.type(screen.getByLabelText("Supplier"), "Nakorn Automation");
    await user.type(screen.getByLabelText("Price for one piece"), "640");
    await user.click(turn("No supplier found"));
    await user.click(turn("Add a price instead"));

    expect(screen.getByLabelText("Supplier")).toHaveProperty("value", "Nakorn Automation");
    expect(turn("Save THB 640.00")).toBeDefined();
  });

  it("keeps the note for whoever looks at the price again", async () => {
    const user = userEvent.setup();

    draw();
    await user.click(turn("No supplier found"));
    await user.type(screen.getByRole("textbox", { name: "Note" }), "Only sells 380 V");
    await user.click(turn("Add a price instead"));
    await user.click(turn("No supplier found"));

    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Only sells 380 V",
    );
  });

  it.each([
    ["price", "No supplier found", "Save THB 640.00"],
    ["note", "Add a price instead", "Save"],
  ])("does not turn away from a %s that is being saved", async (face, other, save) => {
    // The answer would come to a face that nobody sees.
    const user = userEvent.setup();
    let answer: (said: object) => void = () => {};
    const later = () => new Promise<object>((settle) => (answer = settle));

    server.create.mockImplementation(later);
    server.record.mockImplementation(later);
    draw();
    if (face === "note") await user.click(turn("No supplier found"));
    else {
      await user.type(screen.getByLabelText("Supplier"), "Nakorn Automation");
      await user.type(screen.getByLabelText("Price for one piece"), "640");
    }
    await user.click(turn(save));
    await user.click(turn(other));

    expect(turn(other).getAttribute("aria-disabled")).toBe("true");
    await act(async () => answer({ error: "failed" }));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
    expect(turn(save)).toBeDefined();
  });

  it("keeps the note through a refusal", async () => {
    const user = userEvent.setup();

    server.record.mockResolvedValue({ error: "failed" });
    draw();
    await user.click(turn("No supplier found"));
    await user.type(screen.getByRole("textbox", { name: "Note" }), "Only sells 380 V");
    await user.click(turn("Save"));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Only sells 380 V",
    );
  });

  it("may be saved already when no answer came, and says so with the note still there", async () => {
    const user = userEvent.setup();

    server.record.mockRejectedValue(new TypeError("Failed to fetch"));
    draw();
    await user.click(turn("No supplier found"));
    await user.type(screen.getByRole("textbox", { name: "Note" }), "Only sells 380 V");
    await user.click(turn("Save"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.quotes.notSaved.unanswered.noSupplier,
    );
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Only sells 380 V",
    );
  });

  it("may be taken back already when no answer came to that", async () => {
    const user = userEvent.setup();

    server.clear.mockRejectedValue(new TypeError("Failed to fetch"));
    draw({ noSupplier: [answer(anan, null)] });
    await user.click(turn("I found one after all"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.quotes.notSaved.unanswered.takingBack,
    );
  });

  it.each([
    ["before anything was saved", false],
    ["after a price that was refused", true],
  ])("saved %s, goes back to a photo that was picked for the price", async (_when, isRefused) => {
    // The picture may be nowhere else: one from the camera is not always in the camera roll.
    const user = userEvent.setup();

    server.create.mockResolvedValue({ error: "no_rate" });
    draw();
    await user.type(screen.getByLabelText("Supplier"), "Nakorn Automation");
    await user.type(screen.getByLabelText("Price for one piece"), "640");
    await user.upload(
      screen.getByLabelText("Take a photo"),
      new File(["x"], "from-the-camera.jpg", { type: "image/jpeg" }),
    );
    if (isRefused) {
      await user.click(turn("Save THB 640.00"));
      await screen.findByRole("alert");
    }
    await user.click(turn("No supplier found"));
    await user.click(turn("Save"));

    await waitFor(() => expect(server.record).toHaveBeenCalledOnce());
    await screen.findByRole("dialog", { name: "Add a price" });
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByText("from-the-camera.jpg")).toBeDefined();
    expect(screen.getByLabelText("Supplier")).toHaveProperty("value", "Nakorn Automation");
  });

  it("goes back to a photo that arrived while the answer was on its way", async () => {
    const user = userEvent.setup();
    const answered = Promise.withResolvers<object>();

    server.record.mockReturnValue(answered.promise);
    draw();
    await user.click(turn("No supplier found"));
    await user.click(turn("Save"));
    await waitFor(() => expect(server.record).toHaveBeenCalledOnce());
    await user.upload(
      screen.getByLabelText("Take a photo"),
      new File(["x"], "late.jpg", { type: "image/jpeg" }),
    );
    answered.resolve({});

    await screen.findByRole("dialog", { name: "Add a price" });
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByText("late.jpg")).toBeDefined();
  });

  it("closes the panel over a photo that was picked and taken off again", async () => {
    const user = userEvent.setup();

    draw();
    await user.upload(
      screen.getByLabelText("Take a photo"),
      new File(["x"], "wrong.jpg", { type: "image/jpeg" }),
    );
    await user.click(turn("Remove wrong.jpg"));
    await user.click(turn("No supplier found"));
    await user.click(turn("Save"));

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it("is taken back by the one who answered it, with the form there to use", async () => {
    const user = userEvent.setup();

    draw({ noSupplier: [answer(anan, "Only sells 380 V")] });

    expect(
      screen.getByText("You found no supplier for this item: Only sells 380 V"),
    ).toBeDefined();
    expect(screen.getByLabelText("Supplier")).toBeDefined();
    expect(screen.queryByRole("button", { name: "No supplier found" })).toBeNull();

    await user.click(turn("I found one after all"));

    await waitFor(() =>
      expect(server.clear).toHaveBeenCalledExactlyOnceWith({
        tenderId: "a-tender",
        tenderItemId: "an-item",
      }),
    );
    expect(closed).not.toHaveBeenCalled();
  });

  it("is a colleague's own answer, and leaves the reader's still to give", () => {
    draw({ assignees: [anan, wei], noSupplier: [answer(wei, null)] });

    expect(screen.getByText("Wei Zhang found no supplier for this item.")).toBeDefined();
    expect(turn("No supplier found")).toBeDefined();
  });
});

describe("somebody who is not finding prices for the item", () => {
  it("is given the way onto it, and no form that would be refused (ADR-0033)", async () => {
    const user = userEvent.setup();

    draw({ assignees: [wei] });

    expect(screen.queryByLabelText("Supplier")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("People finding prices: Wei");

    await user.click(screen.getByRole("button", { name: messages.tenders.assignees.addMe }));

    await waitFor(() =>
      expect(server.join).toHaveBeenCalledExactlyOnceWith({
        tenderId: "a-tender",
        itemId: "an-item",
        userId: "anan",
      }),
    );
  });

  it("keeps the panel when no answer came, and says they may be on it already", async () => {
    const user = userEvent.setup();

    server.join.mockRejectedValue(new TypeError("Failed to fetch"));
    draw({ assignees: [wei] });
    await user.click(screen.getByRole("button", { name: messages.tenders.assignees.addMe }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.quotes.notSaved.unanswered.joining,
    );
    expect(screen.getByRole("button", { name: messages.tenders.assignees.addMe })).toBeDefined();
  });
});
