import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import zh from "@/messages/zh-Hans.json";
import { postedOwner, refused, submittedTender } from "@/lib/tenders/tender-form";

import { EditTenderForm } from "./edit-tender-form";

/** Who is offered the Owner picker, and what the form sends when it is not drawn (ADR-0044). */

const action = vi.fn<(previous: unknown, formData: FormData) => Promise<object>>();

vi.mock("@/app/actions/tenders", () => ({
  updateTenderAction: (previous: unknown, formData: FormData) => action(previous, formData),
}));

beforeEach(() => {
  action.mockReset().mockResolvedValue({});
});

const somchai = { id: "user-somchai", name: "Somchai Prasertkul", former: true };
const nok = { id: "user-nok", name: "Nok Wattanapong", former: false };

function drawn(mayHandOver: boolean, locale: "en" | "zh-Hans" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : zh}>
      <EditTenderForm
        tenderId="a-tender"
        members={[nok, somchai]}
        mayHandOver={mayHandOver}
        defaults={{
          clientName: "Bangkok General",
          title: "Gloves",
          dateReceived: "2026-08-01",
          internalQuoteDeadline: "2026-08-20",
          clientSubmissionDeadline: "2026-08-28",
          expectedDecisionDate: null,
          ownerUserId: somchai.id,
          notes: null,
        }}
      />
    </NextIntlClientProvider>,
  );
}

const save = () => userEvent.click(screen.getByRole("button", { name: en.tenders.form.save }));

describe("the Owner on the edit form", () => {
  it("is a picker for whoever may hand the Tender over", async () => {
    drawn(true);

    const picker = screen.getByRole("combobox", { name: en.tenders.owner });

    expect(picker).toHaveProperty("value", somchai.id);
    await userEvent.selectOptions(picker, nok.id);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(postedOwner(action.mock.calls[0][1])).toBe(nok.id);
  });

  it("keeps every edit through a refused save and retries with the chosen Owner", async () => {
    action.mockImplementationOnce(async (_previous, data) =>
      refused("deadlines_out_of_order", { tender: submittedTender(data) }),
    );
    drawn(true);
    const edits = {
      clientName: "City Hospital",
      title: "Masks",
      dateReceived: "2026-08-02",
      internalQuoteDeadline: "2026-08-27",
      clientSubmissionDeadline: "2026-08-25",
      expectedDecisionDate: "2026-09-01",
      notes: "Call on Monday",
    };
    for (const [id, value] of Object.entries(edits)) {
      fireEvent.change(document.getElementById(id)!, { target: { value } });
    }
    await userEvent.selectOptions(screen.getByRole("combobox"), nok.id);
    await save();
    await screen.findByText(en.tenders.error.deadlines_out_of_order);

    for (const [id, value] of Object.entries(edits)) {
      expect(document.getElementById(id)).toHaveProperty("value", value);
    }
    expect(screen.getByRole("combobox")).toHaveProperty("value", nok.id);

    fireEvent.change(screen.getByLabelText(en.tenders.internalQuoteDeadline), {
      target: { value: "2026-08-24" },
    });
    await save();
    expect(postedOwner(action.mock.calls[1][1])).toBe(nok.id);
  });

  it("leaves the selected Owner and notes in place when no reply arrives", async () => {
    action.mockRejectedValueOnce(new TypeError("No reply"));
    drawn(true);
    const owner = screen.getByRole("combobox");
    const notes = screen.getByLabelText(en.tenders.notes);
    await userEvent.selectOptions(owner, nok.id);
    await userEvent.type(notes, "Call on Monday");
    await save();
    await screen.findByText(en.tenders.request.notSaved.unanswered);
    expect(owner).toHaveProperty("value", nok.id);
    expect(notes).toHaveProperty("value", "Call on Monday");
    await save();
    expect(submittedTender(action.mock.calls[1][1]).notes).toBe("Call on Monday");
    expect(postedOwner(action.mock.calls[1][1])).toBe(nok.id);
  });

  it("is a name for everybody else, and stays one after a refusal", async () => {
    action.mockImplementation(async (_previous, formData) =>
      refused("not_owner", { tender: submittedTender(formData) }),
    );
    drawn(false);

    expect(screen.queryByRole("combobox")).toBeNull();
    await save();
    await screen.findByText(en.tenders.error.not_owner);
    expect(postedOwner(action.mock.calls[0][1])).toBeUndefined();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Somchai Prasertkul (no longer active)")).toBeTruthy();
  });

  it("says so in Chinese too", () => {
    drawn(false, "zh-Hans");

    expect(screen.getByText("负责人")).toBeTruthy();
    expect(screen.getByText("Somchai Prasertkul（已停用）")).toBeTruthy();
  });

  it("does not take an empty picker for one that was never drawn", () => {
    const formData = new FormData();

    formData.set("ownerUserId", "");
    expect(postedOwner(formData)).toBe("");
  });
});
