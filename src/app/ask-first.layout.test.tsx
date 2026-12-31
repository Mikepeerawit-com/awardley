import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "@/app/globals.css";

import { expectNoSidewaysScroll } from "@/test/layout";
import { phone } from "@/test/phone.mts";
import { locales, Screen, screens } from "@/test/screens";

/**
 * **A double-click asks, and is not its own answer.** Pressed by the browser itself rather than
 * by a dispatched event, because only a real press lands on what has just been drawn under it.
 */
const saved = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/tenders", () => ({
  updateTenderAction: async () => ({}),
  addTenderItemsAction: async () => ({}),
  updateTenderItemAction: async () => ({}),
  removeTenderItemAction: async () => (saved(), {}),
  createTenderAction: async () => ({}),
  addAssigneeAction: async () => ({}),
  addAssigneesToUnpricedAction: async () => ({}),
  removeAssigneeAction: async () => ({}),
  recordSubmissionAction: async () => ({}),
  clearSubmissionAction: async () => ({}),
  setItemOutcomeAction: async () => ({}),
}));
vi.mock("@/app/actions/reference-images", () => ({
  signReferenceImageUploadsAction: async () => ({}),
  recordReferenceImagesAction: async () => ({}),
  assignReferenceImageAction: async () => ({}),
  removeReferenceImageAction: async () => (saved(), {}),
}));

describe.each(locales)("read in %s", (locale, messages) => {
  it.each([
    ["an item", "[id^=edit-item] [data-remove]"],
    ["a client picture", "li [data-remove]"],
  ])("a double-click only asks before removing %s", async (_name, selector) => {
    saved.mockClear();
    render(
      <Screen theme="light" locale={locale} messages={messages}>
        {screens(messages)["editing a tender, asked before an item goes"].body}
      </Screen>,
    );
    // The record arrives with the first question open, and it is put away first.
    await userEvent.click(screen.getByRole("button", { name: messages.ask.keep }));
    await userEvent.dblClick(document.querySelector(selector)!);
    expect(screen.getByRole("alert").textContent).toContain(messages.ask.undone);
    expect(saved).not.toHaveBeenCalled();
    expectNoSidewaysScroll();

    // A press of its own on the answer still removes it.
    await new Promise((later) => setTimeout(later, 600));
    await userEvent.click(screen.getByRole("button", { name: messages.ask.remove }));
    await act(async () => {});
    expect(saved).toHaveBeenCalledOnce();
  });

  it("moves no other control under the second tap where a client picture is asked about", async () => {
    await page.viewport(phone.width, phone.height);
    render(
      <Screen theme="light" locale={locale} messages={messages}>
        {screens(messages)["a tender, asked before a client picture goes"].body}
      </Screen>,
    );

    const picker = screen.getByRole("alert").closest("li")!.querySelector("select")!;
    const asked = picker.getBoundingClientRect().x;

    await userEvent.click(screen.getByRole("button", { name: messages.ask.keep }));
    expect(picker.getBoundingClientRect().x).toBeCloseTo(asked, 0);
  });

  it("gives the question about a picture the width of the phone", async () => {
    await page.viewport(phone.width, phone.height);
    render(
      <Screen theme="light" locale={locale} messages={messages}>
        {screens(messages)["editing a tender, asked before a picture goes"].body}
      </Screen>,
    );

    const card = screen.getByRole("alert").closest("li")!;

    expect(card.clientWidth).toBe(card.parentElement!.clientWidth);
    expect(card.querySelector("button")!.offsetWidth).toBeLessThan(card.clientWidth / 2);
    expectNoSidewaysScroll();
  });
});
