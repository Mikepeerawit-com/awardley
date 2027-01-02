import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";

import type { QuotationView } from "@/lib/quotation/load";
import messages from "@/messages/en.json";

import { QuotationScreen } from "./quotation-screen";

/** **One form from before the first save until it is sent**, while the page is read again under it. */
const server = vi.hoisted(() => ({
  save: vi.fn(),
  send: vi.fn(),
  remove: vi.fn(),
  client: vi.fn(),
}));

vi.mock("@/app/actions/papers", () => ({
  saveQuotationAction: server.save,
  sendQuotationAction: server.send,
  changeSentQuotationAction: vi.fn(),
  deleteDraftQuotationAction: server.remove,
  saveClientDetailsAction: server.client,
}));

beforeEach(() => {
  server.save.mockReset().mockResolvedValue({ error: "failed" });
  server.send.mockReset().mockResolvedValue({ error: "changed" });
});

const party = { address: "", taxNumber: "", branch: "" };
const unsaved: QuotationView = {
  tender: {
    id: "a-tender",
    reference: "T-1012",
    clientName: "Laem Chabang Packaging",
    title: "Spare parts",
    currency: "THB",
  },
  quotation: null,
  date: "2027-01-05",
  vatRate: 700,
  terms: { discount: "0.00", goodUntil: "2027-02-04", note: "", vat: "before" },
  noteIsTheLast: false,
  isTypedForAnother: false,
  noteOfAnother: null,
  says: {
    seller: "Mali Chen",
    client: { name: "Laem Chabang Packaging", ...party },
    company: { nameTh: "", nameEn: "", addressTh: "", addressEn: "", taxNumber: "", branch: "" },
    lines: [
      { name: "Blade", offeredInstead: null, quantity: 20, unit: "piece", unitPrice: 260 },
    ],
  },
  leftOff: [],
  mark: "a-mark",
  client: { id: null, version: null },
  pictures: { logo: null, signature: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", stamp: null },
  signMark: "a-signature",
  isLogoMissing: false,
  isSignatureOrStampMissing: false,
  mayStamp: true,
  draft: null,
  others: [],
};
const draftOf = (version: number, terms: Partial<QuotationView["terms"]>): QuotationView => ({
  ...unsaved,
  quotation: { id: "a-draft", number: "QT1", version, sentOn: null, replacedBy: null },
  terms: { ...unsaved.terms, ...terms },
});

function draw(first: QuotationView) {
  const page = (view: QuotationView) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Bangkok">
      <QuotationScreen view={view} today="2027-01-05" />
    </NextIntlClientProvider>
  );
  const { rerender } = render(page(first));

  return (view: QuotationView) => rerender(page(view));
}

/** The next answer of `action`, which comes when the test says so. */
function hold(action: typeof server.save) {
  let release: (answer: unknown) => void = () => {};

  action.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));

  return async (answer: unknown) => {
    await act(async () => release(answer));
  };
}

const words = messages.quotation;
const note = () => screen.getByLabelText<HTMLTextAreaElement>(words.note);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("goes on with the draft that a refused first send has made", async () => {
  const readAgain = draw(unsaved);

  await userEvent.type(note(), "Delivered");
  await press(words.send);
  // It was kept, and then not marked as sent, because a price had changed.
  readAgain({ ...draftOf(1, { note: "Delivered" }), mark: "another-mark" });
  await userEvent.type(note(), " by us");
  server.send.mockClear();
  await press(words.send);

  expect(server.send).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: { id: "a-draft", version: 1 },
      shown: "another-mark",
      terms: expect.objectContaining({ note: "Delivered by us" }),
    }),
  );
});

it("keeps what was typed while its own save was on its way", async () => {
  const readAgain = draw(unsaved);
  const answer = hold(server.save);

  await userEvent.type(note(), "Delivered");
  await userEvent.tab();
  await userEvent.type(note(), " by us");
  // The page can come before the answer does.
  readAgain(draftOf(1, { note: "Delivered" }));
  expect(note().value).toBe("Delivered by us");
  await answer({ id: "a-draft", version: 1 });
  await press(words.send);

  expect(server.send).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: { id: "a-draft", version: 1 },
      terms: expect.objectContaining({ note: "Delivered by us" }),
    }),
  );
});

it("keeps a note that was put back while the save before it was on its way", async () => {
  draw(unsaved);

  const answer = hold(server.save);

  await userEvent.type(note(), "Delivered");
  await userEvent.tab();
  await userEvent.clear(note());
  await userEvent.tab();
  await answer({ id: "a-draft", version: 1 });

  expect(server.save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      draft: { id: "a-draft", version: 1 },
      terms: expect.objectContaining({ note: "" }),
    }),
  );
});

it("shows terms that another tab brought back, though this one had them once", async () => {
  const readAgain = draw(unsaved);

  for (const [version, text] of ["First", "Second"].entries()) {
    server.save.mockResolvedValueOnce({ id: "a-draft", version: version + 1 });
    await userEvent.clear(note());
    await userEvent.type(note(), text);
    await userEvent.tab();
    readAgain(draftOf(version + 1, { note: text }));
  }
  expect(note().value).toBe("Second");

  readAgain(draftOf(3, { note: "First" }));
  expect(note().value).toBe("First");
});

it.each([words.send, words.download])(
  "does not go on with a press when other terms have come onto the page: %s",
  async (name) => {
    const readAgain = draw(draftOf(1, { note: "First" }));
    const answer = hold(server.save);

    await userEvent.type(note(), " and mine");
    // Leaving the field saves it, and the press waits for that.
    await press(name);
    expect(server.save).toHaveBeenCalledTimes(1);
    readAgain(draftOf(2, { note: "From another tab" }));
    await answer({ error: "changed" });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(words.problem.changed));
    expect(server.save).toHaveBeenCalledTimes(1);
    expect(server.send).not.toHaveBeenCalled();
    expect(note().value).toBe("From another tab");
  },
);

it("shows what another tab has saved, and begins again once the draft is deleted", async () => {
  const readAgain = draw(draftOf(1, { note: "First" }));
  const box = () => screen.getByRole<HTMLInputElement>("checkbox");

  readAgain(draftOf(2, { note: "From another tab" }));
  expect(note().value).toBe("From another tab");

  await userEvent.click(box());
  expect(box().checked).toBe(true);
  readAgain(unsaved);
  expect(note().value).toBe("");
  expect(box().checked).toBe(false);
  await press(words.send);
  expect(server.send).toHaveBeenCalledWith(expect.objectContaining({ draft: null }));
});

it("takes the note of the client that the request is for by now", () => {
  const last = { terms: { ...unsaved.terms, note: "For the first" }, noteIsTheLast: true };
  const readAgain = draw({ ...unsaved, ...last });

  expect(note().value).toBe("For the first");
  readAgain({ ...unsaved, tender: { ...unsaved.tender, clientName: "Another client" } });
  expect(note().value).toBe("");
  expect(screen.queryByText(words.noteIsTheLast)).toBeNull();
});

it("leaves out what was typed for another client until it is asked for", async () => {
  const readAgain = draw(unsaved);
  const answer = hold(server.save);
  const box = () => screen.getByRole<HTMLInputElement>("checkbox");

  await userEvent.click(box());
  await userEvent.type(note(), "For the first");
  await press(words.send);
  readAgain({ ...unsaved, tender: { ...unsaved.tender, clientName: "Another client" } });
  await answer({ error: "changed" });

  expect(note().value).toBe("");
  expect(box().checked).toBe(false);
  expect(screen.getByText(/Laem Chabang Packaging was left out/)).toBeDefined();
  expect(server.send).not.toHaveBeenCalled();

  // Kept at once, for whoever leaves the page after it.
  server.save.mockClear().mockResolvedValue({ id: "a-draft", version: 1 });
  await press(words.useNote);
  expect(note().value).toBe("For the first");
  expect(server.save).toHaveBeenCalledWith(
    expect.objectContaining({
      clientName: "Another client",
      terms: expect.objectContaining({ note: "For the first" }),
    }),
  );
  await press(words.send);
  expect(server.send).toHaveBeenCalledWith(
    expect.objectContaining({
      clientName: "Another client",
      terms: expect.objectContaining({ note: "For the first" }),
    }),
  );
});

it("saves a draft that was typed for another client before its file, with or without a note", async () => {
  draw({ ...draftOf(1, { note: "The last to this one" }), isTypedForAnother: true });
  await press(words.download);

  expect(server.save).toHaveBeenCalledWith(
    expect.objectContaining({ terms: expect.objectContaining({ note: "The last to this one" }) }),
  );
});

it("no longer offers another client's note once it is saved for this one", async () => {
  draw({
    ...draftOf(1, {}),
    isTypedForAnother: true,
    noteOfAnother: { clientName: "Another client", note: "For them" },
  });
  server.save.mockResolvedValue({ id: "a-draft", version: 2 });
  expect(screen.getByRole("button", { name: words.useNote })).toBeDefined();
  await userEvent.type(note(), "For this one");
  await userEvent.tab();

  await waitFor(() => expect(screen.queryByRole("button", { name: words.useNote })).toBeNull());
  expect(note().value).toBe("For this one");
});

it("asks for no file when newer terms came while it was being saved", async () => {
  // Nothing is typed, so that the press itself is what saves it.
  const readAgain = draw({ ...draftOf(1, {}), isTypedForAnother: true });
  const answer = hold(server.save);

  await press(words.download);
  readAgain(draftOf(3, { note: "From another tab" }));
  await answer({ id: "a-draft", version: 2 });

  expect(screen.getByRole("alert").textContent).toBe(words.problem.changed);
  expect(note().value).toBe("From another tab");
});

it.each([words.send, words.download])(
  "does not go on with a press when the same words were another tab's first save: %s",
  async (name) => {
    const readAgain = draw(unsaved);
    const answer = hold(server.save);

    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.type(note(), "Delivered");
    await press(name);
    // Of the other tab, and here before this one's own save is refused.
    readAgain(draftOf(1, { note: "Delivered" }));
    await answer({ error: "changed" });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(words.problem.changed));
    expect(server.save).toHaveBeenCalledTimes(1);
    expect(server.send).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  },
);

it("asks for the tick again when there is another signature or stamp", async () => {
  const readAgain = draw(unsaved);
  const box = () => screen.getByRole<HTMLInputElement>("checkbox");

  await userEvent.click(box());
  expect(box().checked).toBe(true);
  readAgain({ ...unsaved, signMark: "with-a-stamp" });
  expect(box().checked).toBe(false);
});

it("leads from a sent one to the draft that is to replace it", () => {
  const sent = draftOf(1, {});

  draw({ ...sent, quotation: { ...sent.quotation!, sentOn: "2027-01-05" }, draft: "QT2" });

  expect(screen.getByRole("link", { name: /QT2/ }).getAttribute("href")).toBe(
    "/tenders/a-tender/quotation",
  );
  expect(screen.queryByRole("button", { name: words.changeSent })).toBeNull();
});

it("deletes the draft as it was last saved, and begins again", async () => {
  const readAgain = draw(draftOf(1, { note: "First" }));

  server.save.mockResolvedValue({ id: "a-draft", version: 2 });
  await userEvent.type(note(), " and mine");
  await userEvent.click(screen.getByText(words.more));

  const answer = hold(server.remove);

  await press(words.delete);
  expect(server.remove).toHaveBeenCalledWith({
    tenderId: "a-tender",
    draft: { id: "a-draft", version: 2 },
  });
  // The page comes back without it before the answer does.
  readAgain(unsaved);
  await answer({});

  expect(note().value).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("signs one file for one tick", async () => {
  const assign = vi.fn();

  vi.stubGlobal("location", { ...window.location, assign });

  try {
    draw(draftOf(1, {}));
    await userEvent.click(screen.getByRole("checkbox"));
    await press(words.download);
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    await press(words.download);
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(2));
  } finally {
    vi.unstubAllGlobals();
  }

  const [first, second] = assign.mock.calls.map(([address]) => String(address));

  expect(first).toContain("&sign=a-signature");
  expect(second).not.toContain("sign=");
});

it.each([
  ["a refusal", () => Promise.resolve({ status: "failed" })],
  ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
])("keeps what was typed of the client after %s", async (_what, answer) => {
  server.client.mockReset().mockImplementation(answer);
  draw(unsaved);
  await press(words.change);

  const address = () => screen.getByLabelText<HTMLTextAreaElement>(words.details.address);

  await userEvent.type(address(), "99/1 Sample Road");
  await press(words.details.save);

  expect((await screen.findByRole("alert")).textContent).not.toBe("");
  expect(address().value).toBe("99/1 Sample Road");
});
