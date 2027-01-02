import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PanelClose } from "@/components/panel/panel";
import type { SubmittedQuote } from "@/lib/quotes/quote-form";
import messages from "@/messages/en.json";

import { EditQuoteForm } from "./edit-quote-form";

/**
 * **Correcting a price, and deleting one**, as far as they exist only once the form is
 * interactive. What each of them does to the stored Quote is proved against the real database
 * in `@/lib/quotes/quotes`.
 */
type Answer = { error?: string; quoteId?: string };

const server = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn() }));

vi.mock("@/app/actions/quotes", () => ({
  updateQuoteAction: (_previous: unknown, formData: FormData) => server.update(formData),
  deleteQuoteAction: (_previous: unknown, formData: FormData) => server.remove(formData),
}));

/**
 * An answer that comes when the test says so. One that never came would hold up every later
 * action in this file, so whatever is still waiting is answered when its test ends.
 */
let waiting: ((answer: Answer) => void)[] = [];

const later = () => new Promise<Answer>((answer) => waiting.push(answer));

beforeEach(() => {
  server.update.mockReset().mockResolvedValue({ quoteId: "a-quote" });
  server.remove.mockReset().mockResolvedValue({});
});

afterEach(async () => {
  await act(async () => {
    for (const answer of waiting) answer({});
  });
  waiting = [];
});

const stored: SubmittedQuote = {
  supplierName: "Bangkok Medical Supply",
  unitPrice: "210.5",
  currency: "CNY",
  quotedUnit: "box",
  leadTimeDays: "7",
  matchType: "exact",
  alternativeProductName: "",
  detailNotes: "",
  quotedAt: "2026-08-19",
};

const closed = vi.fn();

/** Where the server's own drawing of the form stood, for the tests that begin with it. */
let drawnBox: HTMLElement | null = null;

afterEach(() => {
  drawnBox?.remove();
  drawnBox = null;
});

function draw({
  isSelected = false,
  defaults = stored,
  early = null,
  isPressed = true,
}: {
  isSelected?: boolean;
  defaults?: SubmittedQuote;
  /** What is typed in the form before the page can answer. */
  early?: ((form: HTMLFormElement) => void) | null;
  /** Whether Save is pressed before then too, where it is switched off. */
  isPressed?: boolean;
} = {}) {
  closed.mockReset();

  const form = (now: SubmittedQuote) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <PanelClose value={closed}>
        <EditQuoteForm
          tenderId="a-tender"
          tenderItemId="an-item"
          quoteId="a-quote"
          supplierId="a-supplier"
          defaults={now}
          isSelected={isSelected}
          reportingCurrency="THB"
        />
      </PanelClose>
    </NextIntlClientProvider>
  );

  if (early !== null) {
    const box = document.body.appendChild(document.createElement("div"));

    drawnBox = box;
    box.innerHTML = renderToString(form(defaults));

    const drawn = box.querySelector("form")!;

    early(drawn);
    if (isPressed) drawn.querySelector<HTMLButtonElement>("[type=submit]")!.click();
    render(form(defaults), { container: box, hydrate: true });

    return () => {};
  }

  const { rerender } = render(form(defaults));

  return (now: SubmittedQuote) => rerender(form(now));
}

const press = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

describe("correcting a price", () => {
  it("tells the currency and does not ask for it, and says what is replaced", () => {
    draw();

    // Changing it would change what the stored number means (ADR-0018).
    expect(document.querySelector("[name=currency], [name=currencyChoice]")).toBeNull();
    expect(screen.getByText(/^In place of CNY 210\.50, which is not kept\./)).toBeDefined();
  });

  it("names the unit of the old price once another is typed", async () => {
    // "In place of CNY 210.50" under a price for one piece would read as the old price of a piece.
    const user = userEvent.setup();

    draw();
    await user.clear(screen.getByLabelText("The price is for one"));
    await user.type(screen.getByLabelText("The price is for one"), "piece");

    expect(screen.getByLabelText("Price for one piece")).toBeDefined();
    expect(
      screen.getByText(/^In place of CNY 210\.50 for one box, which is not kept\./),
    ).toBeDefined();
  });

  it("goes on naming the old price once the page under it has the new one", async () => {
    const user = userEvent.setup();
    const redraw = draw();

    await user.clear(screen.getByLabelText("Price for one box"));
    await user.type(screen.getByLabelText("Price for one box"), "201");
    redraw({ ...stored, unitPrice: "201" });

    expect(screen.getByText(/^In place of CNY 210\.50/)).toBeDefined();
    expect(press("Save CNY 201.00")).toBeDefined();
  });

  it("closes the panel once it is saved", async () => {
    const user = userEvent.setup();

    draw();
    await user.click(press("Save CNY 210.50"));

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(Object.fromEntries(server.update.mock.calls[0][0])).toMatchObject({
      quoteId: "a-quote",
      supplierId: "a-supplier",
      supplierShownAs: "Bangkok Medical Supply",
      supplierName: "Bangkok Medical Supply",
      unitPrice: "210.5",
    });
  });

  it("takes the supplier by name once one that was deleted is typed again, and not before", async () => {
    const user = userEvent.setup();
    const supplier = screen.getByLabelText.bind(screen, "Supplier");
    const posted = () => server.update.mock.lastCall![0].get("supplierId");

    server.update.mockResolvedValue({ error: "supplier_gone" });
    draw();
    await user.type(supplier(), " ");
    await user.click(press("Save CNY 210.50"));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.supplier_gone);
    await user.click(press("Save CNY 210.50"));
    expect(posted()).toBe("a-supplier");

    await user.clear(supplier());
    await user.type(supplier(), stored.supplierName);
    await user.click(press("Save CNY 210.50"));
    expect(posted()).toBe("");
  });

  it("keeps every correction through a refusal", async () => {
    const user = userEvent.setup();
    const corrections = [
      ["Supplier", "supplierName", "Siam Surgical"],
      ["The price is for one", "quotedUnit", "carton"],
      ["Price given on", "quotedAt", "2026-08-18"],
      ["Delivery time, in days", "leadTimeDays", "9"],
      ["Note", "detailNotes", "Two weeks over New Year"],
      ["What the supplier offers", "alternativeProductName", "Latex glove"],
    ] as const;

    server.update.mockResolvedValue({ error: "failed" });
    draw();
    await user.click(screen.getByLabelText("This is a different product"));
    for (const [label, , value] of corrections) {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), value);
    }
    await user.click(press("Save CNY 210.50"));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
    expect(closed).not.toHaveBeenCalled();

    const kept = new FormData(document.querySelector("form")!);

    expect(kept.get("matchType")).toBe("alternative");
    for (const [, name, value] of corrections) expect(kept.get(name), name).toBe(value);
  });

  it("keeps a correction that was typed before the page could answer, saved after it and refused", async () => {
    const user = userEvent.setup();

    server.update.mockResolvedValue({ error: "failed" });
    draw({
      early: (form) => {
        form.querySelector<HTMLInputElement>("[name=unitPrice]")!.value = "201";
        form.querySelector<HTMLInputElement>("[name=quotedUnit]")!.value = "piece";
      },
    });
    expect(server.update).not.toHaveBeenCalled();
    await user.click(press("Save CNY 201.00"));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
    expect(screen.getByLabelText("Price for one piece")).toHaveProperty("value", "201");
    expect(screen.getByLabelText("The price is for one")).toHaveProperty("value", "piece");
    expect(press("Save CNY 201.00")).toBeDefined();
    // And it still says what it takes the place of.
    expect(
      screen.getByText(/^In place of CNY 210\.50 for one box, which is not kept\./),
    ).toBeDefined();
  });

  it("names no unit and no amount while it could not follow what is typed", () => {
    draw({
      isPressed: false,
      early: (form) => {
        expect(form.querySelector("label[for=unitPrice]")!.textContent).toBe("Price per unit");
        expect(form.querySelector("[type=submit]")!.textContent).toBe("Save price");
      },
    });

    expect(screen.getByLabelText("Price for one box")).toHaveProperty("value", "210.5");
    expect(press("Save CNY 210.50")).toBeDefined();
  });

  it.each([
    ["before the page could answer and after it", true],
    ["only after it", false],
  ])("says and saves what was typed by then: every field, pressed %s", async (_, isPressed) => {
    const user = userEvent.setup();
    const typed = {
      supplierName: "Ace Medical",
      unitPrice: "123",
      quotedUnit: "piece",
      quotedAt: "2026-08-20",
      leadTimeDays: "14",
      alternativeProductName: "Vinyl glove",
      detailNotes: "Ring before noon",
    };
    const sent = { ...typed, matchType: "alternative", quoteId: "a-quote" };
    const calls = () => server.update.mock.calls.map(([data]) => Object.fromEntries(data));

    server.update.mockResolvedValue({ error: "failed" });
    draw({
      // With a note and another product stored: those fields are not blank to begin with.
      defaults: {
        ...stored,
        matchType: "alternative",
        alternativeProductName: "Latex glove",
        detailNotes: "Ask for Khun Nid",
      },
      isPressed,
      early: (form) => {
        for (const [name, value] of Object.entries(typed)) {
          form.querySelector<HTMLInputElement>(`[name=${name}]`)!.value = value;
        }
      },
    });

    expect(server.update).not.toHaveBeenCalled();
    await user.click(press("Save CNY 123.00"));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
    expect(calls()).toMatchObject([sent]);
    expect(screen.getByLabelText("Price for one piece")).toHaveProperty("value", "123");
    expect(screen.getByLabelText("Note")).toHaveProperty("value", typed.detailNotes);
    expect(
      screen.getByText(/^In place of CNY 210\.50 for one box, which is not kept\./),
    ).toBeDefined();

    await user.type(screen.getByLabelText("Note"), "!");
    await user.click(press("Save CNY 123.00"));
    await waitFor(() =>
      expect(calls()).toMatchObject([sent, { ...sent, detailNotes: "Ring before noon!" }]),
    );
  });

  it.each([true, false])("follows a different product ticked or not by then (%s)", (isTicked) => {
    draw({
      defaults: isTicked
        ? stored
        : { ...stored, matchType: "alternative", alternativeProductName: "Latex glove" },
      isPressed: false,
      early: (form) => {
        form.querySelector<HTMLInputElement>("[name=matchType]")!.checked = isTicked;
      },
    });

    expect(screen.getByLabelText("This is a different product")).toHaveProperty("checked", isTicked);
    expect(screen.queryByLabelText("What the supplier offers") !== null).toBe(isTicked);
  });

  it("does not claim it is unsaved when the connection went after it was sent", async () => {
    // It may have arrived, and "not saved" would then be a false word about a stored price.
    const user = userEvent.setup();

    server.update.mockRejectedValue(new TypeError("Failed to fetch"));
    draw();
    await user.type(screen.getByLabelText("Note"), "Two weeks over New Year");
    await user.click(press("Save CNY 210.50"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.quotes.notSaved.unanswered.correcting,
    );
    expect(screen.getByLabelText("Note")).toHaveProperty("value", "Two weeks over New Year");
    expect(closed).not.toHaveBeenCalled();
  });

  it("says nothing was sent only where nothing was", async () => {
    const user = userEvent.setup();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    draw();
    await user.click(press("Save CNY 210.50"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.quotes.notSaved.offline,
    );
    expect(server.update).not.toHaveBeenCalled();
    online.mockRestore();
  });

  it("calls it refused where the server answered with a fault of its own", async () => {
    const user = userEvent.setup();

    server.update.mockRejectedValue(Object.assign(new Error("fault"), { digest: "123" }));
    draw();
    await user.click(press("Save CNY 210.50"));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.quotes.error.failed);
  });

  it.each([
    ["1e-3", "Save CNY 0.001"],
    ["1.23456", "Save CNY 1.2346"],
    ["201.500", "Save CNY 201.50"],
  ])("names the amount %s will be stored as", async (typed, label) => {
    const user = userEvent.setup();

    draw();
    await user.clear(screen.getByLabelText("Price for one box"));
    await user.type(screen.getByLabelText("Price for one box"), typed);
    await user.click(press(label));

    // The words follow the database. What is posted is still the number that was typed.
    await waitFor(() => expect(server.update).toHaveBeenCalledOnce());
    expect(Number(server.update.mock.calls[0][0].get("unitPrice"))).toBe(Number(typed));
  });
});

describe("deleting a price", () => {
  it("goes on one press, as it does from the menu of its row", async () => {
    const user = userEvent.setup();

    draw();
    await user.click(press(messages.quotes.delete));

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(server.remove.mock.calls[0][0].get("clearingSelection")).toBeNull();
  });

  it("asks first for the one that was chosen, and takes no for an answer", async () => {
    const user = userEvent.setup();

    draw({ isSelected: true });
    await user.click(press(messages.quotes.delete));

    expect(screen.getByRole("alert").textContent).toContain(
      "Delete the price from Bangkok Medical Supply?",
    );
    expect(server.remove).not.toHaveBeenCalled();

    // "Delete" went with the press, and the keyboard goes on from the answer that costs nothing.
    expect(document.activeElement).toBe(press(messages.quotes.deleteCancel));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(press(messages.quotes.delete));
    expect(press("Save CNY 210.50")).toBeDefined();
  });

  it("asks when the price was chosen while the panel was open", async () => {
    const user = userEvent.setup();

    server.remove.mockResolvedValueOnce({ error: "clears_selection" });
    draw();
    await user.click(press(messages.quotes.delete));
    await user.click(await screen.findByRole("button", { name: messages.quotes.deleteConfirm }));

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(server.remove.mock.calls[1][0].get("clearingSelection")).toBe("true");
  });

  it.each([false, true])(
    "does not claim the price is still there when the connection went (chosen: %s)",
    async (isSelected) => {
      const user = userEvent.setup();

      server.remove.mockRejectedValue(new TypeError("Failed to fetch"));
      draw({ isSelected });
      await user.click(press(messages.quotes.delete));
      if (isSelected) await user.click(press(messages.quotes.deleteConfirm));

      expect(
        await screen.findByText(messages.quotes.notSaved.unanswered.deleting),
      ).toBeDefined();
      expect(closed).not.toHaveBeenCalled();
    },
  );

  it("says under the question why the delete was refused", async () => {
    const user = userEvent.setup();

    server.remove.mockResolvedValue({ error: "failed" });
    draw({ isSelected: true });
    await user.click(press(messages.quotes.delete));
    await user.click(press(messages.quotes.deleteConfirm));

    expect(await screen.findByText(messages.quotes.error.failed)).toBeDefined();
    expect(screen.getByText("Delete the price from Bangkok Medical Supply?")).toBeDefined();

    // Read, and not said again of a delete that nobody has asked for since.
    await user.click(press(messages.quotes.deleteCancel));
    expect(screen.queryByText(messages.quotes.error.failed)).toBeNull();
  });

  /**
   * **What the question does while the delete is away** (#144). The button that was pressed
   * says what it is doing, and *Keep it* is taken away rather than greyed out: it takes back a
   * question whose answer has been sent.
   */
  it("says it is deleting, and takes the way back away", async () => {
    const user = userEvent.setup();

    server.remove.mockImplementation(later);
    draw({ isSelected: true });
    await user.click(press(messages.quotes.delete));
    expect(press(messages.quotes.deleteCancel).disabled).toBe(false);
    await user.click(press(messages.quotes.deleteConfirm));

    expect(press(messages.quotes.deleting).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("button", { name: messages.quotes.deleteCancel })).toBeNull();
  });

  it("does not save a price that is being deleted", async () => {
    const user = userEvent.setup();

    server.remove.mockImplementation(later);
    draw();
    await user.click(press(messages.quotes.delete));
    await user.type(screen.getByLabelText("Supplier"), "{Enter}");

    expect(server.update).not.toHaveBeenCalled();
  });
});
