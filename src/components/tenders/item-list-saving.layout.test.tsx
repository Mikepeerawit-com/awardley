import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "@/app/globals.css";

import type { TenderFormState } from "@/lib/tenders/tender-form";
import messages from "@/messages/en.json";

import { NewTenderForm } from "./new-tender-form";

/**
 * Where the keyboard is while a list is saved and after it is refused. In a real browser,
 * because jsdom leaves the focus on a button that has just been disabled and a browser does not.
 */

const create = vi.fn<() => Promise<TenderFormState>>();

vi.mock("@/app/actions/tenders", () => ({
  createTenderAction: () => create(),
  addTenderItemsAction: async () => ({}),
  updateTenderItemAction: async () => ({}),
  removeTenderItemAction: async () => ({}),
  addAssigneeAction: async () => ({}),
  removeAssigneeAction: async () => ({}),
}));

const { tenders } = messages;
let answer: (state: TenderFormState) => void;

beforeEach(() => {
  create.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
});

// An answer that never comes would hold up every later save in this file.
afterEach(() => act(async () => answer({})));

function draw() {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NewTenderForm
        orgId="org-example"
        company="Example Trading"
        members={[{ id: "user-ari", name: "Ari Example", former: false }]}
        defaultOwnerId="user-ari"
        today="2026-08-12"
        initialText={"Item\tQty\tUnit\tMaterial code\nSurgical cap\t40\tbox\tSC-1"}
      />
    </NextIntlClientProvider>,
  );
  fireEvent.change(client(), { target: { value: "Northstar Clinic" } });
  fireEvent.change(screen.getByLabelText(tenders.clientSubmissionDeadline), {
    target: { value: "2026-08-28" },
  });
}

const client = () => screen.getByLabelText<HTMLInputElement>(tenders.client);
const save = () => screen.getByRole<HTMLButtonElement>("button", { name: tenders.form.create });
const saving = () =>
  screen.findByRole<HTMLButtonElement>("button", { name: tenders.form.saving });

/** Two frames: a browser takes the focus off a disabled button when it next draws. */
const drawnAgain = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

it("stays in the field that Enter was pressed in, and what is typed meanwhile is not taken", async () => {
  draw();
  client().focus();
  await userEvent.keyboard("{Enter}");
  await saving();
  await drawnAgain();
  await userEvent.keyboard("x");

  expect(document.activeElement).toBe(client());
  expect(client().value).toBe("Northstar Clinic");

  await act(async () => answer({ error: "failed" }));
  await userEvent.keyboard("x");
  expect(document.activeElement).toBe(client());
  expect(client().value).toBe("Northstar Clinicx");
});

it("comes back to the button that was pressed once the save is refused", async () => {
  draw();
  save().focus();
  await userEvent.keyboard("{Enter}");
  await saving();
  await drawnAgain();
  await act(async () => answer({ error: "failed" }));

  await waitFor(() => expect(document.activeElement).toBe(save()));
});

it("goes to the code the server refused when the button has to wait", async () => {
  draw();
  save().focus();
  await userEvent.keyboard("{Enter}");
  await saving();
  await drawnAgain();
  await act(async () => answer({ error: "code_on_tender", takenCodes: ["SC-1"] }));

  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(tenders.item.materialCode)));
  expect(save().disabled).toBe(true);
});
