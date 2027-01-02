import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PanelClose } from "@/components/panel/panel";
import { blankQuote } from "@/lib/quotes/quote-form";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { CorrectQuote } from "./correct-quote";

/**
 * **The photos of a price that is being corrected, over a connection that drops.** They stand in
 * the form of the price, so a request that rejects and is not caught here would take the panel
 * and every correction typed in it with it.
 */
const server = vi.hoisted(() => ({ sign: vi.fn(), record: vi.fn(), remove: vi.fn() }));

vi.mock("@/app/actions/quotes", () => ({}));
vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: async () => server.sign(),
  recordQuotePhotosAction: async () => server.record(),
  removeQuotePhotoAction: async (_previous: unknown, formData: FormData) =>
    server.remove(formData.get("photoId")),
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({
    storage: { from: () => ({ uploadToSignedUrl: async () => ({ error: null }) }) },
  }),
}));

const closed = vi.fn();
const lost = new TypeError("Failed to fetch");

beforeEach(() => {
  closed.mockReset();
  server.sign
    .mockReset()
    .mockResolvedValue({ ok: true, uploads: [{ storagePath: "a.jpg", token: "a-token" }] });
  server.record.mockReset().mockResolvedValue({});
  server.remove.mockReset().mockResolvedValue({});
  view = render(drawn("en"));
});

let view: ReturnType<typeof render>;

function drawn(locale: "en" | "zh-Hans", photos = ["one", "two", "three"]) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? messages : zhHans}
      timeZone="Asia/Bangkok"
    >
      <PanelClose value={closed}>
        <CorrectQuote
          item={{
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
          }}
          itemId="an-item"
          quoteId="a-quote"
          supplierId="a-supplier"
          defaults={{
            ...blankQuote({ unit: "piece", today: "2026-08-12", reportingCurrency: "THB" }),
            supplierName: "Nakorn Automation",
            unitPrice: "640",
          }}
          conversion={null}
          finder={null}
          isSelected={false}
          photos={photos.map((id) => ({
            id,
            url: `/${id}.jpg`,
            uploadedAt: "2026-08-12T07:00:00Z",
            uploadedByName: "Anan",
          }))}
          photoAllowance={null}
          reportingCurrency="THB"
          openMore={false}
        />
      </PanelClose>
    </NextIntlClientProvider>
  );
}

const more = () => document.querySelector("details")!;

/** The panel is still there with what was typed, More is open, and the reason can be read. */
async function expectSaid(reason: string) {
  await waitFor(() =>
    expect(screen.getAllByRole("alert").map((said) => said.textContent)).toContain(reason),
  );
  expect(more().open).toBe(true);
  expect(screen.getByLabelText("Supplier")).toHaveProperty("value", "Siam Surgical");
  expect(screen.getByLabelText("Note")).toHaveProperty("value", "Ask for Khun Nid");
  expect(closed).not.toHaveBeenCalled();
  // And the correction can still be saved: nothing is left on its way.
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save THB 640.00" }).getAttribute("aria-disabled"),
    ).not.toBe("true"),
  );
}

async function correct(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText("More"));
  await user.clear(screen.getByLabelText("Supplier"));
  await user.type(screen.getByLabelText("Supplier"), "Siam Surgical");
  await user.type(screen.getByLabelText("Note"), "Ask for Khun Nid");
}

const pick = (user: ReturnType<typeof userEvent.setup>) =>
  user.upload(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    new File(["x"], "box.jpg", { type: "image/jpeg" }),
  );

describe("a photo of a price, when the connection drops", () => {
  it("may be removed already, and says so beside the corrections", async () => {
    const user = userEvent.setup();

    const answer = Promise.withResolvers<object>();

    server.remove.mockReturnValue(answer.promise);
    await correct(user);
    await user.click(screen.getByRole("button", { name: "Remove photo 1" }));
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    // Folded away meanwhile, it opens for the answer.
    more().open = false;
    answer.reject(lost);

    await expectSaid(messages.images.error.unanswered);
  });

  it("did not go up when the signing was lost", async () => {
    const user = userEvent.setup();

    server.sign.mockRejectedValue(lost);
    await correct(user);
    await pick(user);

    await expectSaid(messages.images.error.failed);
    expect(server.record).not.toHaveBeenCalled();
  });

  it("may be there already when no answer came to writing it down", async () => {
    const user = userEvent.setup();

    server.record.mockRejectedValue(lost);
    await correct(user);
    await pick(user);

    await expectSaid(messages.images.error.unanswered);
  });

  it("was refused, and not lost, where the server answered with a fault of its own", async () => {
    const user = userEvent.setup();

    server.remove.mockRejectedValue(Object.assign(new Error("fault"), { digest: "123" }));
    await correct(user);
    await user.click(screen.getByRole("button", { name: "Remove photo 1" }));
    await user.click(screen.getByRole("button", { name: "Remove it" }));

    await expectSaid(messages.images.error.failed);
  });
});

describe("the photos of a price, opened", () => {
  const viewer = () => screen.getByRole("dialog", { name: / of 3$/ });
  const shown = () => viewer().querySelector("img")!.getAttribute("src");

  it("are one set: the pressed one first, with the others beside it", async () => {
    const user = userEvent.setup();

    await user.click(screen.getByText("More"));
    await user.click(screen.getByRole("button", { name: "Supplier photo 2" }));

    expect(viewer().getAttribute("aria-label")).toBe("2 of 3");
    expect(shown()).toBe("/two.jpg");

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(shown()).toBe("/three.jpg");
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(shown()).toBe("/one.jpg");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: / of 3$/ })).toBeNull();
  });
});

describe.each([
  ["en", messages, ["Remove photo 2?", "Remove photo 3?", "Remove this photo?"]],
  ["zh-Hans", zhHans, ["确定删除第 2 张照片吗？", "确定删除第 3 张照片吗？", "确定删除这张照片吗？"]],
] as const)("removing a photo of a price, read in %s", (locale, language, [asks, asksOther, asksOnly]) => {
  const w = language.quotes.photos;
  const key = (name: string) => screen.getByRole("button", { name });
  const remove = (position: number) =>
    key(w.removeNumbered.replace("{position}", String(position)));

  beforeEach(async () => {
    view.unmount();
    view = render(drawn(locale));
    await userEvent.click(document.querySelector("details > summary")!);
  });

  it("asks about that one, and removes it by the button beside it", async () => {
    const user = userEvent.setup();

    await user.click(remove(2));
    expect(screen.getByRole("alert").textContent).toBe(
      asks + w.removedAtOnce + language.ask.undone,
    );
    expect(document.activeElement).toBe(key(language.ask.keep));
    expect(server.remove).not.toHaveBeenCalled();
    await user.click(key(w.removeConfirm));

    await waitFor(() => expect(server.remove).toHaveBeenCalledExactlyOnceWith("two"));
  });

  it("tells two questions apart that stand open at once, and their answers", async () => {
    await userEvent.click(remove(2));
    await userEvent.click(remove(3));
    for (const question of [asks, asksOther]) {
      expect(screen.getByRole("group", { name: question })).toBeDefined();
      for (const name of [w.removeConfirm, language.ask.keep]) {
        expect(screen.getAllByRole("button", { name, description: question })).toHaveLength(1);
      }
    }
  });

  it("gives no number to the only one", async () => {
    view.rerender(drawn(locale, ["one"]));
    await userEvent.click(remove(1));
    expect(screen.getByRole("alert").textContent).toContain(asksOnly);
  });

  it("leaves the keyboard in the field somebody types in when a refusal comes", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<object>();
    const note = document.querySelector<HTMLTextAreaElement>("[name=detailNotes]")!;

    server.remove.mockReturnValue(answer.promise);
    await user.click(remove(2));
    await user.click(key(w.removeConfirm));
    await user.type(note, "Ask for ");
    await act(async () => answer.resolve({ error: "failed" }));
    await screen.findByText(language.images.error.failed);
    await user.keyboard("Nid");
    expect(note.value).toBe("Ask for Nid");
  });

  it("stays when the question is left, with Escape too, and the panel stays open", async () => {
    const user = userEvent.setup();

    for (const leave of [
      () => user.click(key(language.ask.keep)),
      () => user.keyboard("{Escape}"),
    ]) {
      await user.click(remove(2));
      await leave();
      expect(screen.queryByRole("alert")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(remove(2)));
    }
    expect(server.remove).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });
});
