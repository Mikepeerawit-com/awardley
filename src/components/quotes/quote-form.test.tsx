import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Announcer } from "@/components/frame/announcer";
import { PanelClose } from "@/components/panel/panel";
import { maxImagesAtOnce } from "@/lib/images/images";
import {
  blankQuote,
  chosenCurrency,
  submittedQuote,
  type SubmittedQuote,
} from "@/lib/quotes/quote-form";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { QuoteForm } from "./quote-form";

/**
 * One supplier call, one pass through the screen — the half that only exists once the
 * form is interactive.
 *
 * A picked file goes nowhere until the price is saved, which is not a claim any server
 * test can make: the holding happens in the browser, and the only way to see that
 * Storage was left alone is to pick a photo and watch nothing be signed. What the
 * *ordering* means is asserted over fixtures in `@/lib/quotes/quote-with-photos`; this is
 * about the screen honouring it — and about the two endings that reach a person, the
 * refusal that keeps the photos and the partial run that keeps the Quote.
 *
 * Three boundaries are stubbed and nothing else: the two actions, and Storage itself. The
 * compressor is deliberately left real — `createImageBitmap` does not exist here, so it
 * takes its own documented fallback and hands the original file back, which is exactly
 * what it does on a webview that cannot decode a HEIC.
 */

type Signed = { ok: true; uploads: { storagePath: string; token: string }[] };

const server = {
  /** Every call that reached a boundary, in the order it did. The ordering assertion. */
  log: [] as string[],
  /** What the next create-a-Quote submit does. */
  create: vi.fn(),
  sign: vi.fn(),
  record: vi.fn(),
  /** Files whose upload to Storage drops, by name. */
  dropped: new Set<string>(),
  /** Holds every upload until the test lets it go. */
  slow: null as PromiseWithResolvers<void> | null,
  /** What actually reached the bucket. */
  uploaded: [] as { storagePath: string; name: string }[],
};

vi.mock("@/app/actions/suppliers", () => ({}));
vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: (previous: unknown, formData: FormData) => {
    server.log.push("create");

    return server.create(previous, formData);
  },
}));

vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: (input: { quoteId: string; images: unknown[] }) => {
    server.log.push(`sign ${input.quoteId}`);

    return server.sign(input);
  },
  recordQuotePhotosAction: (input: { quoteId: string; storagePaths: string[] }) => {
    server.log.push(`record ${input.quoteId}`);

    return server.record(input);
  },
}));

vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({
    storage: {
      from: () => ({
        uploadToSignedUrl: async (storagePath: string, _token: string, file: File) => {
          await server.slow?.promise;
          if (server.dropped.has(file.name)) return { error: new Error("no signal") };

          server.uploaded.push({ storagePath, name: file.name });

          return { error: null };
        },
      }),
    },
  }),
}));

function aPhoto(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8])], name, { type: "image/jpeg" });
}

/** What the panel the form stands in is told when it may go. */
const closed = vi.fn();

function renderForm(
  photoAllowance: number | null = null,
  over: Partial<SubmittedQuote> = {},
  locale = "en",
  words: typeof messages | typeof zhHans = messages,
) {
  return render(theForm(photoAllowance, over, locale, words));
}

function theForm(
  photoAllowance: number | null = null,
  over: Partial<SubmittedQuote> = {},
  locale = "en",
  words: typeof messages | typeof zhHans = messages,
) {
  return (
    <NextIntlClientProvider locale={locale} messages={words} timeZone="Asia/Bangkok">
      <PanelClose value={closed}>
        <QuoteForm
          tenderId="a-tender"
          tenderItemId="an-item"
          defaults={{
            ...blankQuote({ unit: "box of 50", today: "2026-08-21", reportingCurrency: "THB" }),
            ...over,
          }}
          reportingCurrency="THB"
          // Uncapped unless a test is about the cap: every claim above this one is about
          // the holding and the ordering, which a plan has no opinion on.
          photoAllowance={photoAllowance}
          aside={() => <button type="button">No supplier found</button>}
        />
      </PanelClose>
      <Announcer />
    </NextIntlClientProvider>
  );
}

/** Fill in enough of the price for a submit to be a realistic one. */
async function typeAQuote(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Supplier"), "Ace Medical");
  await user.type(screen.getByLabelText(/^price for one/i), "118");
}

const choosePhotos = () => screen.getByLabelText("Choose photos");
/** "Save price", or the amount it will save once one is typed. */
const save = () => screen.getByRole("button", { name: /^save/i });

/** One signed key per picture, in the order they were handed over. */
function signsEverything(quoteId: string) {
  return (input: { images: unknown[] }): Signed => ({
    ok: true,
    uploads: input.images.map((_image, index) => ({
      storagePath: `an-org/quotes/${quoteId}/${index}.jpg`,
      token: "a-token",
    })),
  });
}

beforeEach(() => {
  closed.mockReset();
  server.log = [];
  server.uploaded = [];
  server.dropped = new Set();
  server.slow = null;
  server.create.mockReset();
  server.sign.mockReset().mockImplementation(signsEverything("quote-written"));
  server.record.mockReset().mockResolvedValue({});
});

describe("photos picked while the Quote is being entered", () => {
  it("holds them in the browser rather than uploading as they are picked", async () => {
    // The whole premise. A photo signed at pick time would need a Quote to be signed
    // against, and there is not one yet — which is how the two-pass flow came about.
    const user = userEvent.setup();

    renderForm();
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));

    expect(screen.queryByText("ace-gloves.jpg")).not.toBeNull();
    expect(server.log).toEqual([]);
  });

  it("writes the Quote before it signs a single photo", async () => {
    // The ordering, as the screen performs it. A storage key minted before the row exists
    // is an object in a folder nothing answers to: invisible to every screen, and billed.
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });

    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    await user.click(save());

    await waitFor(() =>
      expect(server.log).toEqual([
        "create",
        "sign quote-written",
        "record quote-written",
      ]),
    );
    expect(server.uploaded).toEqual([
      { storagePath: "an-org/quotes/quote-written/0.jpg", name: "ace-gloves.jpg" },
    ]);
  });

  it("never uploads one that was picked and then taken off again", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });

    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), [aPhoto("keep-me.jpg"), aPhoto("wrong-box.jpg")]);
    await user.click(screen.getByRole("button", { name: "Remove wrong-box.jpg" }));

    expect(screen.queryByText("wrong-box.jpg")).toBeNull();

    await user.click(save());

    await waitFor(() => expect(server.uploaded).toHaveLength(1));
    expect(server.uploaded[0].name).toBe("keep-me.jpg");
    // Not merely un-uploaded: never signed either, so no key was ever minted for it.
    expect(server.sign).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ images: [expect.anything()] }),
    );
  });

  it("refuses a batch past the cap at the picker, while it is still fixable", async () => {
    // Said here rather than by the uploader, which would only reach it once the Quote was
    // written and the eleven photos were stranded against it — offering a retry of eleven
    // photos that is refused for being eleven photos, forever.
    const user = userEvent.setup();

    renderForm();
    await user.upload(
      choosePhotos(),
      Array.from({ length: maxImagesAtOnce + 1 }, (_unused, index) =>
        aPhoto(`photo-${index}.jpg`),
      ),
    );

    expect(screen.getByRole("alert").textContent).toMatch(/too many pictures at once/i);
    // Refused rather than truncated: a picker that silently kept ten of eleven is one
    // that loses a photograph without saying so.
    expect(screen.queryByText("photo-0.jpg")).toBeNull();
  });

  it("refuses a batch past the plan's allowance at the picker, for the same reason", async () => {
    // The harder version of the refusal above. A Quote Photo is signed only *after* the
    // Quote row is written, so a `plan_limit` from the server lands in `outstanding` —
    // where the only offer is a retry of the same batch against the same standing cap,
    // refused every single time. Nothing the person does on this screen clears it. At the
    // pick it is a sentence they can act on.
    const user = userEvent.setup();

    renderForm(1);
    await user.upload(choosePhotos(), [aPhoto("first.jpg"), aPhoto("second.jpg")]);

    expect(screen.getByRole("alert").textContent).toMatch(/limit of pictures/i);
    expect(screen.queryByText("first.jpg")).toBeNull();
  });

  it("counts what is already held against the allowance, not just the new pick", async () => {
    // The camera hands over one photograph at a time, so an allowance reached across two
    // separate picks is the ordinary way to reach it — and a check reading only the files
    // in this `change` event would let an allowance of one through twice.
    const user = userEvent.setup();

    renderForm(1);
    await user.upload(choosePhotos(), aPhoto("first.jpg"));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("first.jpg")).not.toBeNull();

    await user.upload(choosePhotos(), aPhoto("second.jpg"));

    expect(screen.getByRole("alert").textContent).toMatch(/limit of pictures/i);
    // The one already held survives the refusal: it was within the allowance when it was
    // picked, and dropping it would lose a photograph to the next pick's mistake.
    expect(screen.queryByText("first.jpg")).not.toBeNull();
    expect(screen.queryByText("second.jpg")).toBeNull();
  });

  it("says the batch is too many rather than the plan when picking fewer would work", async () => {
    // Both refusals are true of eleven pictures against an allowance of five, and only
    // one of the two sentences helps: *add them in smaller batches* gets the five in,
    // while *remove one, or upgrade* sends somebody to delete a photograph they did not
    // need to. The order of the two checks is that piece of advice.
    const user = userEvent.setup();

    renderForm(5);
    await user.upload(
      choosePhotos(),
      Array.from({ length: maxImagesAtOnce + 1 }, (_unused, index) =>
        aPhoto(`photo-${index}.jpg`),
      ),
    );

    expect(screen.getByRole("alert").textContent).toMatch(/too many pictures at once/i);
  });

  it("caps nothing at the picker on a plan with no cap", async () => {
    const user = userEvent.setup();

    renderForm(null);
    await user.upload(choosePhotos(), [aPhoto("first.jpg"), aPhoto("second.jpg")]);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("second.jpg")).not.toBeNull();
  });

  it("keeps them through a refusal, and attaches them to the corrected resubmit", async () => {
    // A refusal empties an uncontrolled form unless it is re-seeded, and the same trap
    // applies to the files: losing them would mean re-taking photographs of a box that
    // has by now gone back on the shelf.
    const user = userEvent.setup();

    server.create.mockImplementationOnce(async (_, data) => ({
      error: "invalid_price",
      submitted: submittedQuote(data),
    }));

    renderForm();
    await typeAQuote(user);
    await user.click(screen.getByRole("radio", { name: "Other" }));
    await user.selectOptions(screen.getByRole("combobox"), "USD");
    const unit = () => screen.getByLabelText(messages.quotes.quotedUnit);
    expect(unit()).toHaveProperty("value", "box of 50");
    await user.clear(unit());
    await user.type(unit(), "pair");
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    await user.click(save());

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(
        /give a price greater than zero/i,
      ),
    );
    expect(screen.queryByText("ace-gloves.jpg")).not.toBeNull();
    expect(server.log).toEqual(["create"]);

    expect(unit()).toHaveProperty("value", "pair");
    expect(screen.getByRole("combobox")).toHaveProperty("value", "USD");

    // Corrected and sent again. The photo that was held through the refusal goes up now.
    server.create.mockResolvedValue({ quoteId: "quote-written" });
    await user.click(save());

    await waitFor(() => expect(server.uploaded).toHaveLength(1));
    expect(server.uploaded[0].name).toBe("ace-gloves.jpg");
  });
});

describe("when the Quote saves and a photo does not", () => {
  it("keeps the Quote, names what did not make it, and offers those again", async () => {
    // The recoverable ending. The price is the part that cannot be got twice — the
    // supplier has rung off — so this must not read as a failed Quote.
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    server.dropped = new Set(["second.jpg"]);

    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), [aPhoto("first.jpg"), aPhoto("second.jpg")]);
    await user.click(save());

    // Both sentences, waited for together. They arrive on separate state updates — the
    // offer is appended as the upload loop finishes, the success is set when the action
    // settles — so waiting only for the offer and then reading the success synchronously
    // is a race the test loses on a slow machine and wins on a fast one. It has failed in
    // CI and passed locally on the same commit for exactly that reason.
    await waitFor(() => {
      expect(
        screen.queryByText(
          /the price from ace medical is saved\. these photos did not upload: second\.jpg/i,
        ),
      ).not.toBeNull();
      expect(screen.queryByText("Price saved.")).not.toBeNull();
    });

    // The one that did land was still recorded: a dropped signal after the first photo
    // keeps the first.
    expect(server.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ storagePaths: ["an-org/quotes/quote-written/0.jpg"] }),
    );
    // And the Quote is reported as saved, not as refused — asserted in the `waitFor`
    // above. `images.error.failed` and `quotes.error.failed` are the same sentence, so
    // "no refusal is on screen" is asserted by what a success does and a refusal does
    // not: the form goes back to blank, rather than being re-seeded with the price that
    // was just typed into it.
    expect(screen.getByLabelText("Supplier")).toHaveProperty("value", "");

    // And the panel stays for them: closing it would take the photos with it. So would the other
    // answer, which is not offered beside a price that is saved.
    expect(closed).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "No supplier found" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Try those photos again" }),
    );

    // Retrying aims at the Quote that exists rather than writing a second one, and
    // carries only the photo that is still outstanding.
    server.dropped = new Set();
    server.log = [];
    await user.click(screen.getByRole("button", { name: "Try those photos again" }));

    await waitFor(() =>
      expect(server.log).toEqual(["sign quote-written", "record quote-written"]),
    );
    expect(server.create).toHaveBeenCalledOnce();
    expect(server.uploaded.at(-1)).toEqual({
      storagePath: "an-org/quotes/quote-written/0.jpg",
      name: "second.jpg",
    });
    // Nothing outstanding left to offer, and nothing begun since: the panel goes.
    expect(screen.queryByRole("button", { name: "Try those photos again" })).toBeNull();
    expect(closed).toHaveBeenCalledOnce();
  });

  it.each([
    ["Note", "Ask again on Monday"],
    ["Delivery time, in days", "14"],
    ["The price is for one", "carton"],
  ])("keeps the panel for the next price once its %s is typed", async (label, typed) => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    server.dropped = new Set(["only.jpg"]);
    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), aPhoto("only.jpg"));
    await user.click(save());
    await screen.findByRole("button", { name: "Try those photos again" });
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), typed);

    server.dropped = new Set();
    await user.click(screen.getByRole("button", { name: "Try those photos again" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Try those photos again" })).toBeNull(),
    );

    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByLabelText(label)).toHaveProperty("value", typed);
  });

  /** A price that is saved with its one photo still to come, and the retry of it on its way. */
  async function retrySlowly(user: ReturnType<typeof userEvent.setup>) {
    server.create.mockResolvedValue({ quoteId: "quote-written" });
    server.dropped = new Set(["only.jpg"]);
    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), aPhoto("only.jpg"));
    await user.click(save());
    await screen.findByRole("button", { name: "Try those photos again" });

    server.dropped = new Set();
    server.slow = Promise.withResolvers();
    await user.click(screen.getByRole("button", { name: "Try those photos again" }));
    await screen.findByText("Uploading 0 of 1…");
  }

  const retried = () =>
    waitFor(() =>
      expect(screen.queryByRole("button", { name: "Try those photos again" })).toBeNull(),
    );

  it("keeps a photo that was picked for the next price while the retry was on its way", async () => {
    // It may be the only copy: a picture from the camera is not always in the camera roll.
    const user = userEvent.setup();

    await retrySlowly(user);
    await user.upload(choosePhotos(), aPhoto("next-supplier.jpg"));
    server.slow!.resolve();
    await retried();

    expect(server.uploaded.map(({ name }) => name)).toEqual(["only.jpg"]);
    expect(screen.queryByText("next-supplier.jpg")).not.toBeNull();
    expect(closed).not.toHaveBeenCalled();
  });

  it("does not close under a camera that was opened while the retry was on its way", async () => {
    const user = userEvent.setup();

    await retrySlowly(user);
    await user.click(screen.getByRole("button", { name: "Take a photo" }));
    server.slow!.resolve();
    await retried();
    expect(closed).not.toHaveBeenCalled();

    await user.upload(screen.getByLabelText("Take a photo"), aPhoto("from-the-camera.jpg"));
    expect(screen.queryByText("from-the-camera.jpg")).not.toBeNull();
  });

  it("closes after a slow retry that nobody began anything beside", async () => {
    const user = userEvent.setup();

    await retrySlowly(user);
    server.slow!.resolve();
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it("keeps the photos of a second price that failed while the first was tried again", async () => {
    const user = userEvent.setup();

    await retrySlowly(user);

    // Only the first is slow: the second has ended, over an empty form, before it comes back.
    const slow = server.slow!;

    server.slow = null;
    server.create.mockResolvedValue({ quoteId: "quote-siam" });
    server.dropped = new Set(["second.jpg"]);
    await user.type(screen.getByLabelText("Supplier"), "Siam Surgical");
    await user.type(screen.getByLabelText(/^price for one/i), "131");
    await user.upload(choosePhotos(), aPhoto("second.jpg"));
    await user.click(save());
    await screen.findByText(/the price from siam surgical is saved\. .*second\.jpg/i);
    slow.resolve();
    await waitFor(() =>
      expect(screen.queryByText(/the price from ace medical is saved/i)).toBeNull(),
    );

    expect(screen.queryByText(/the price from siam surgical is saved/i)).not.toBeNull();
    expect(closed).not.toHaveBeenCalled();
  });

  it("keeps a photo that came while the price was being saved", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<object>();

    server.create.mockReturnValue(answer.promise);
    renderForm();
    await typeAQuote(user);
    await user.click(save());
    await user.upload(choosePhotos(), aPhoto("late.jpg"));
    answer.resolve({ quoteId: "quote-written" });
    await waitFor(() => expect(screen.getByLabelText("Supplier")).toHaveProperty("value", ""));

    expect(screen.queryByText("late.jpg")).not.toBeNull();
    expect(closed).not.toHaveBeenCalled();
  });

  it.each([
    ["en", messages, "The price from Ace Medical is saved. These photos may be saved with it already: only.jpg"],
    ["zh-Hans", zhHans, "Ace Medical 的价格已保存。以下照片可能也已经保存：only.jpg"],
  ] as const)(
    "does not claim the photos are missing when no answer came to writing them down, in %s",
    async (locale, words, said) => {
      const user = userEvent.setup();

      server.create.mockResolvedValue({ quoteId: "quote-written" });
      server.record.mockRejectedValue(new TypeError("Failed to fetch"));
      renderForm(null, {}, locale, words);
      await user.type(screen.getByLabelText(words.quotes.supplier), "Ace Medical");
      await user.type(document.querySelector<HTMLInputElement>("#unitPrice")!, "118");
      await user.upload(screen.getByLabelText(words.quotes.photos.choose), aPhoto("only.jpg"));
      await user.click(document.querySelector<HTMLButtonElement>("button[type=submit]")!);

      expect((await screen.findByRole("alert")).textContent).toBe(said);
      expect(screen.getByText(words.quotes.photos.mayBeTwice)).toBeDefined();

      const missing = words.quotes.photos.savedWithout.split("}")[1].split("{")[0].trim();

      expect(missing).toMatch(/did not upload|未能上传/);
      expect(document.body.textContent).not.toContain(missing);
      expect(document.body.textContent).not.toContain(words.images.error.failed);

      // Tried again and refused: that says nothing about the first time.
      server.record.mockResolvedValue({ error: "failed" });
      await user.click(screen.getByRole("button", { name: words.quotes.photos.retry }));
      await screen.findByText(words.images.error.failed);
      expect(screen.getByRole("alert").textContent).toBe(said);
      expect(screen.getByText(words.quotes.photos.mayBeTwice)).toBeDefined();
      expect(document.body.textContent).not.toContain(missing);
    },
  );

  it("does not take the offer away when the next supplier's Quote saves cleanly", async () => {
    // An Assignee rings four suppliers in a row on this screen, which is what the form is
    // built for. A photograph taken through a `capture` input is not necessarily in the
    // camera roll afterwards, so the held file may be the only copy there is — and losing
    // it silently, to an unrelated submit that went fine, is losing the photograph.
    const user = userEvent.setup();

    server.create.mockResolvedValueOnce({ quoteId: "quote-ace" });
    server.dropped = new Set(["ace-gloves.jpg"]);

    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    await user.click(save());

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Try those photos again" }),
      ).not.toBeNull(),
    );

    // A second supplier, no photographs, nothing wrong with it.
    server.create.mockResolvedValueOnce({ quoteId: "quote-siam" });
    await user.type(screen.getByLabelText("Supplier"), "Siam Surgical");
    await user.type(screen.getByLabelText(/^price for one/i), "131");
    await user.click(save());

    await waitFor(() => expect(server.create).toHaveBeenCalledTimes(2));

    // Ace Medical's photo is still outstanding, still named, still offered.
    expect(
      screen.queryByText(/the price from ace medical is saved/i),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Try those photos again" }),
    ).not.toBeNull();
  });
});

/** Every answer the form can post, typed or picked by hand and none of them a default. */
async function fillEverything(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Supplier"), "Ace Medical");
  await user.type(screen.getByLabelText(/^price for one/i), "18.4");
  await user.click(screen.getByRole("radio", { name: "Other" }));
  await user.selectOptions(screen.getByLabelText("Other currency"), "USD");
  await user.click(screen.getByLabelText("This is a different product"));
  await user.type(screen.getByLabelText("What the supplier offers"), "Latex glove");
  await user.clear(screen.getByLabelText("The price is for one"));
  await user.type(screen.getByLabelText("The price is for one"), "carton");
  await user.clear(screen.getByLabelText("Price given on"));
  await user.type(screen.getByLabelText("Price given on"), "2026-08-19");
  await user.type(screen.getByLabelText("Delivery time, in days"), "21");
  await user.type(screen.getByLabelText("Note"), "Ask for Khun Nid");
}

const everything = {
  supplierName: "Ace Medical",
  unitPrice: "18.4",
  currency: "USD",
  matchType: "alternative",
  alternativeProductName: "Latex glove",
  quotedUnit: "carton",
  quotedAt: "2026-08-19",
  leadTimeDays: "21",
  detailNotes: "Ask for Khun Nid",
};

/** What the form would post now. */
function posted(): Record<string, FormDataEntryValue> {
  const answers = new FormData(document.querySelector("form")!);

  return { ...Object.fromEntries(answers), currency: chosenCurrency(answers) };
}

describe("saving a price", () => {
  it("closes the panel, once, and says so where it can still be heard", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    renderForm();
    await typeAQuote(user);
    await user.click(save());

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    // The button is not one to press again while the panel goes.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).ariaDisabled).toBe("true");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Price saved."));
  });

  it("names on the button the amount and the currency it will save", async () => {
    const user = userEvent.setup();

    renderForm();
    expect(save().textContent).toBe("Save price");

    await user.type(screen.getByLabelText(/^price for one/i), "1640");
    expect(save().textContent).toBe("Save THB 1,640.00");

    await user.click(screen.getByRole("radio", { name: /CNY/ }));
    expect(save().textContent).toBe("Save CNY 1,640.00");

    // Every decimal that will be stored: a slipped point is what this is there to show.
    await user.type(screen.getByLabelText(/^price for one/i), ".125");
    expect(save().textContent).toBe("Save CNY 1,640.125");

    // No currency is chosen yet, so there is no amount to name.
    await user.click(screen.getByRole("radio", { name: "Other" }));
    expect(save().textContent).toBe("Save price");
  });

  it.each([
    ["1e-3", "Save THB 0.001"],
    ["1.23456", "Save THB 1.2346"],
    ["2.5e3", "Save THB 2,500.00"],
    // Stored it would be nothing, and the server refuses it.
    ["0.00004", "Save price"],
  ])("names the amount %s will be stored as, and posts what was typed", async (typed, label) => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    renderForm();
    await user.type(screen.getByLabelText("Supplier"), "Ace Medical");
    await user.type(screen.getByLabelText(/^price for one/i), typed);
    expect(save().textContent).toBe(label);
    await user.click(save());

    await waitFor(() => expect(server.create).toHaveBeenCalledOnce());
    expect(Number(server.create.mock.calls[0][1].get("unitPrice"))).toBe(Number(typed));
  });

  it("names the unit the price is for, as it is typed", async () => {
    const user = userEvent.setup();

    renderForm();
    expect(screen.getByLabelText("Price for one box of 50")).toBeDefined();

    await user.clear(screen.getByLabelText("The price is for one"));
    expect(screen.getByLabelText("Price per unit")).toBeDefined();
  });

  it("posts every answer, a currency out of the long list among them", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    renderForm();
    await fillEverything(user);
    await user.click(save());

    await waitFor(() => expect(server.create).toHaveBeenCalledOnce());
    expect(Object.fromEntries(server.create.mock.calls[0][1])).toEqual({
      ...everything,
      currencyChoice: "other",
      otherCurrency: "USD",
      tenderId: "a-tender",
      tenderItemId: "an-item",
    });
  });

  it("posts nothing while Other is pressed and no currency is chosen", async () => {
    const user = userEvent.setup();

    renderForm();
    await typeAQuote(user);
    await user.click(screen.getByRole("radio", { name: "Other" }));
    await user.click(save());

    expect(server.create).not.toHaveBeenCalled();
    expect(posted().currency).toBe("");
  });
});

describe("a save that did not work", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps every answer through a refusal, the picked ones too", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ error: "no_rate" });
    renderForm();
    await fillEverything(user);
    await user.click(save());

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/exchange rate/i));
    expect(posted()).toMatchObject(everything);
    expect(closed).not.toHaveBeenCalled();
  });

  it("sends nothing without a connection, keeps every answer, and saves on the next press", async () => {
    const user = userEvent.setup();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    renderForm();
    await fillEverything(user);
    await user.click(save());

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(messages.quotes.notSaved.offline),
    );
    expect(server.log).toEqual([]);
    expect(posted()).toMatchObject(everything);

    online.mockReturnValue(true);
    server.create.mockResolvedValue({ quoteId: "quote-written" });
    await user.click(save());

    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it("does not claim the price is unsaved when the connection went after it was sent", async () => {
    // It may have arrived. Saying "not saved" here is how one price is written down twice.
    const user = userEvent.setup();

    server.create.mockRejectedValue(new TypeError("Failed to fetch"));
    renderForm();
    await fillEverything(user);
    await user.click(save());

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        messages.quotes.notSaved.unanswered.adding,
      ),
    );
    expect(posted()).toMatchObject(everything);
  });

  it("goes on saying that it may be saved when the next press finds no connection", async () => {
    // "Nothing was sent, try again" is true of that press alone, and a price saved by the one
    // before it would be written down a second time.
    const user = userEvent.setup();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    server.create.mockRejectedValue(new TypeError("Failed to fetch"));
    renderForm();
    await fillEverything(user);
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    await user.click(save());
    await screen.findByText(messages.quotes.notSaved.unanswered.adding);

    online.mockReturnValue(false);
    await user.click(save());
    await screen.findByText(messages.quotes.notSaved.offlineAgain);

    expect(server.create).toHaveBeenCalledOnce();
    expect(screen.getByText(messages.quotes.notSaved.unanswered.adding)).toBeDefined();
    expect(screen.queryByText(messages.quotes.notSaved.offline)).toBeNull();

    // A copy of the item read now, beside this one: what is typed and picked stays where it is.
    const fresh = screen.getByRole("link", { name: messages.quotes.notSaved.look });

    expect(fresh.getAttribute("href")).toBe("/tenders/a-tender?item=an-item#item-an-item");
    expect(fresh.getAttribute("target")).toBe("_blank");
    expect(posted()).toMatchObject(everything);
    expect(screen.getByText("ace-gloves.jpg")).toBeDefined();

    // Nor does a refusal say anything about the press before it.
    online.mockReturnValue(true);
    server.create.mockResolvedValue({ error: "no_rate" });
    await user.click(save());
    await screen.findByText(/exchange rate/i);
    expect(screen.getByText(messages.quotes.notSaved.unanswered.adding)).toBeDefined();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    await user.click(save());
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it("says the price is saved when it is only the photos that lost the connection", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    server.sign.mockRejectedValue(new TypeError("Failed to fetch"));
    renderForm();
    await typeAQuote(user);
    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    await user.click(save());

    expect(
      await screen.findByText(/the price from ace medical is saved\. .*ace-gloves\.jpg/i),
    ).toBeDefined();
    expect(screen.queryByText(messages.quotes.notSaved.unanswered.adding)).toBeNull();
  });

  it.each(["invalid_lead_time", "invalid_date", "alternative_unnamed"])(
    "opens More for %s, which is about a field behind it",
    async (error) => {
      const user = userEvent.setup();

      server.create.mockResolvedValue({ error });
      renderForm();
      await typeAQuote(user);
      expect(document.querySelector("details")!.open).toBe(false);
      await user.click(save());

      await waitFor(() => expect(document.querySelector("details")!.open).toBe(true));
    },
  );

  it("leaves More shut for a refusal of what is in front of it", async () => {
    const user = userEvent.setup();

    server.create.mockResolvedValue({ error: "invalid_price" });
    renderForm();
    await typeAQuote(user);
    await user.click(save());

    await screen.findByRole("alert");
    expect(document.querySelector("details")!.open).toBe(false);
  });
});

describe("a form that was there before its scripts were", () => {
  // On a slow line it is drawn by the server and filled in at once. Nothing hears of that until
  // the page takes the form over, and Save and the photos are switched off until then.
  const early = {
    supplierName: "Ace Medical",
    unitPrice: "123",
    quotedUnit: "pair",
    quotedAt: "2026-08-20",
    leadTimeDays: "14",
    detailNotes: "Ring before noon",
  };
  const sent = { ...early, currency: "CNY", matchType: "alternative" };

  const refused = async (_: unknown, data: FormData) => ({
    error: "no_rate",
    submitted: submittedQuote(data),
  });
  const calls = () => server.create.mock.calls.map(([, data]) => Object.fromEntries(data));

  let box: HTMLElement;

  beforeEach(() => {
    box = document.body.appendChild(document.createElement("div"));
  });

  afterEach(() => box.remove());

  function drawnByTheServer() {
    box.innerHTML = renderToString(theForm());

    const form = box.querySelector("form")!;
    const field = (name: string) => form.querySelector<HTMLInputElement>(`[name=${name}]`)!;
    return {
      form,
      field,
      fillIn(currency: string) {
        for (const [name, value] of Object.entries(early)) field(name).value = value;
        field("matchType").checked = true;
        form.querySelector<HTMLInputElement>(`[value=${currency}]`)!.checked = true;
      },
      press: () => form.querySelector<HTMLButtonElement>("[type=submit]")!.click(),
      takeOver: () => void render(theForm(), { container: box, hydrate: true }),
    };
  }

  it("names no unit and no amount while it could not follow what is typed", () => {
    const { form } = drawnByTheServer();

    expect(form.querySelector("label[for=unitPrice]")!.textContent).toBe("Price per unit");
    expect(form.querySelector("[type=submit]")!.textContent).toBe("Save price");
  });

  it("says and saves what was filled in by then, through a refusal and a second try", async () => {
    const user = userEvent.setup();
    const { fillIn, takeOver } = drawnByTheServer();

    server.create.mockImplementation(refused);
    fillIn("CNY");
    takeOver();

    expect(save().textContent).toBe("Save CNY 123.00");
    expect(screen.getByLabelText("Price for one pair")).toHaveProperty("value", "123");
    await user.type(screen.getByLabelText("What the supplier offers"), "Latex glove");
    await user.click(save());
    await screen.findByRole("alert");

    const all = { ...sent, alternativeProductName: "Latex glove" };

    expect(calls()).toMatchObject([all]);
    expect(posted()).toMatchObject(all);
    expect(save().textContent).toBe("Save CNY 123.00");

    await user.click(save());
    await waitFor(() => expect(calls()).toMatchObject([all, all]));
  });

  it("asks which currency where Other was chosen by then, and saves the one that is picked", async () => {
    const user = userEvent.setup();
    const { fillIn, field, takeOver } = drawnByTheServer();

    server.create.mockImplementation(refused);
    fillIn("other");
    field("matchType").checked = false;
    takeOver();

    expect(screen.getByLabelText("Other currency")).toHaveProperty("value", "");
    expect(save().textContent).toBe("Save price");
    await user.click(save());
    expect(server.create).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("Other currency"), "USD");
    expect(save().textContent).toBe("Save USD 123.00");
    await user.click(save());
    await screen.findByRole("alert");
    expect(calls()).toMatchObject([{ ...early, currency: "USD" }]);
  });

  it("takes a photo once it can hold it, and not before", async () => {
    const user = userEvent.setup();
    const { fillIn, field, form, takeOver } = drawnByTheServer();

    server.create.mockResolvedValue({ quoteId: "quote-written" });
    fillIn("CNY");
    field("matchType").checked = false;
    for (const input of form.querySelectorAll<HTMLInputElement>("[type=file]")) {
      expect(input.disabled).toBe(true);
      await user.upload(input, aPhoto("early.jpg"));
    }
    takeOver();
    expect(screen.queryByText("early.jpg")).toBeNull();

    await user.upload(choosePhotos(), aPhoto("ace-gloves.jpg"));
    expect(screen.getByText("ace-gloves.jpg")).toBeDefined();
    await user.click(save());
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(server.uploaded.map(({ name }) => name)).toEqual(["ace-gloves.jpg"]);
  });

  it("sends nothing for a press before then, and all of it for the first one after", async () => {
    const user = userEvent.setup();
    const { fillIn, press, takeOver } = drawnByTheServer();

    server.create.mockImplementation(refused);
    fillIn("CNY");
    press();
    takeOver();
    expect(posted()).toMatchObject(sent);
    expect(screen.getByRole("radio", { name: /CNY/ })).toHaveProperty("checked", true);
    expect(screen.getByLabelText("Price for one pair")).toHaveProperty("value", "123");
    expect(server.create).not.toHaveBeenCalled();

    const all = { ...sent, alternativeProductName: "Latex glove" };

    await user.type(screen.getByLabelText("What the supplier offers"), "Latex glove");
    await user.click(save());
    await screen.findByRole("alert");
    expect(calls()).toMatchObject([all]);
    expect(posted()).toMatchObject(all);
    expect(save().textContent).toBe("Save CNY 123.00");

    await user.click(screen.getByRole("radio", { name: /THB/ }));
    await user.click(save());
    await waitFor(() => expect(calls()).toMatchObject([all, { ...all, currency: "THB" }]));
  });

  it("keeps what is typed while the first save is being answered", async () => {
    const user = userEvent.setup();
    const { fillIn, field, press, takeOver } = drawnByTheServer();
    const answer = Promise.withResolvers<{ error: string }>();
    const first = { ...early, currency: "CNY" };

    server.create.mockReturnValue(answer.promise);
    fillIn("CNY");
    field("matchType").checked = false;
    press();
    takeOver();
    await user.click(save());
    await waitFor(() => expect(server.create).toHaveBeenCalledOnce());
    await user.type(screen.getByLabelText("Note"), ", or after four");
    await user.click(screen.getByRole("radio", { name: /THB/ }));
    answer.resolve({ error: "no_rate" });
    await screen.findByRole("alert");

    expect(calls()).toMatchObject([first]);
    expect(posted()).toMatchObject({
      ...first,
      currency: "THB",
      detailNotes: "Ring before noon, or after four",
    });
    expect(save().textContent).toBe("Save THB 123.00");
  });

  it.each([
    ["en", messages],
    ["zh-Hans", zhHans],
  ] as const)("sends nothing for Other pressed before then, and asks which (%s)", async (locale, words) => {
    const user = userEvent.setup();
    const drawn = theForm(null, {}, locale, words);

    box.innerHTML = renderToString(drawn);

    const form = box.querySelector("form")!;

    for (const [name, value] of Object.entries(early)) {
      form.querySelector<HTMLInputElement>(`[name=${name}]`)!.value = value;
    }
    form.querySelector<HTMLInputElement>("[value=other]")!.checked = true;
    server.create.mockImplementation(refused);

    const button = form.querySelector<HTMLButtonElement>("[type=submit]")!;

    button.click();
    render(drawn, { container: box, hydrate: true });
    // Ready, it is the browser that asks for the one that is missing.
    await user.click(button);
    expect(server.create).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLSelectElement>("combobox").validity.valueMissing).toBe(true);
    expect(screen.getByRole("option", { name: words.quotes.pickCurrency })).toBeDefined();
    expect(screen.getByRole("radio", { name: words.quotes.otherCurrency })).toHaveProperty(
      "checked",
      true,
    );
    expect(posted()).toMatchObject({ ...early, currency: "" });

    await user.selectOptions(screen.getByRole("combobox"), "EUR");
    await user.click(button);
    await waitFor(() => expect(calls()).toMatchObject([{ ...early, currency: "EUR" }]));
  });
});
