import { NextIntlClientProvider } from "next-intl";
import { useLayoutEffect, type ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "@/app/globals.css";

import { BeneathProvider } from "@/components/panel/beneath";
import { PanelClose } from "@/components/panel/panel";
import { PanelRoute } from "@/components/panel/panel-route";
import { AddQuote } from "@/components/quotes/add-quote";
import { CorrectQuote } from "@/components/quotes/correct-quote";
import { EditQuoteForm } from "@/components/quotes/edit-quote-form";
import { QuoteForm } from "@/components/quotes/quote-form";
import { QuotePhotoControls } from "@/components/quotes/quote-photos";
import type { QuotedItemFacts } from "@/components/quotes/quoted-item";
import { blankQuote } from "@/lib/quotes/quote-form";
import { desk, drawWideLetters, phone } from "@/test/layout";
import { locales } from "@/test/screens";

/**
 * **Save and the photos wait until the page can answer** (ADR-0045).
 *
 * On a slow line the form is drawn by the server and filled in before its scripts arrive. In a
 * real browser, because until then only the browser itself is there to refuse a press or Enter,
 * and because what is pressed around the moment the page takes over comes in the browser's order.
 *
 * **And whoever is typing by then types on** where they were, in the panel as its page mounts it.
 */
const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => router,
  useParams: () => ({ id: "a-tender", itemId: "an-item" }),
}));

const server = vi.hoisted(() => ({
  /** What every save that arrived said, in order. */
  saves: [] as Record<string, FormDataEntryValue>[],
  answer: {} as object,
  /** Holds every save until the test lets it go. */
  slow: null as PromiseWithResolvers<void> | null,
  photos: [] as string[],
}));

vi.mock("@/app/actions/quotes", () => {
  const save = async (_: unknown, formData: FormData) => {
    server.saves.push(Object.fromEntries(formData));
    await server.slow?.promise;

    return server.answer;
  };

  return {
    createQuoteAction: save,
    updateQuoteAction: save,
    deleteQuoteAction: save,
    recordNoSupplierFoundAction: save,
    clearNoSupplierFoundAction: save,
    ruleOutQuoteAction: save,
    reopenQuoteAction: save,
  };
});
vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: async ({ images }: { images: unknown[] }) => ({
    ok: true,
    uploads: images.map((_, index) => ({ storagePath: `${index}.jpg`, token: "a-token" })),
  }),
  recordQuotePhotosAction: async () => ({}),
  removeQuotePhotoAction: async () => ({}),
}));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({
    storage: {
      from: () => ({
        uploadToSignedUrl: async (_path: string, _token: string, file: File) => {
          server.photos.push(file.name);

          return { error: null };
        },
      }),
    },
  }),
}));

const closed = vi.fn();
const blank = blankQuote({ unit: "box", today: "2026-08-21", reportingCurrency: "CNY" });
const shared = { tenderId: "a-tender", tenderItemId: "an-item", reportingCurrency: "CNY" };

const forms: Record<string, ReactNode> = {
  adding: <QuoteForm {...shared} defaults={blank} photoAllowance={null} />,
  correcting: (
    <EditQuoteForm
      {...shared}
      quoteId="a-quote"
      supplierId="a-supplier"
      defaults={{ ...blank, supplierName: "Ace Medical", unitPrice: "210" }}
      isSelected={false}
      photos={(isSaving) => (
        <QuotePhotoControls
          tenderId="a-tender"
          quoteId="a-quote"
          photos={[]}
          photoAllowance={null}
          isSaving={isSaving}
        />
      )}
    />
  ),
};

const item: QuotedItemFacts = {
  tenderId: "a-tender",
  reference: "T-1012",
  clientName: "Laem Chabang Packaging",
  internalQuoteDeadline: "2026-08-28",
  isLate: false,
  number: 1,
  productName: "Gauze",
  quantity: 10,
  unit: "box",
  description: null,
  materialCode: null,
  clientRequestNumber: null,
  pictures: [],
  today: "2026-08-21",
};
const anan = { id: "anan", name: "Anan Wong" };
const address = "/tenders/a-tender/items/an-item/quote";

/** The page at the address of a panel: the client request, and the panel over it. */
const pageWith = (panel: ReactNode) => (
  <BeneathProvider value={address}>
    <div data-app-frame>
      <main>
        <div id="item-an-item">
          <button type="button" aria-expanded="false">
            Gauze
          </button>
        </div>
      </main>
    </div>
    {panel === null ? null : <PanelRoute>{panel}</PanelRoute>}
  </BeneathProvider>
);

const panels: Record<string, ReactNode> = {
  adding: pageWith(
    <AddQuote
      item={item}
      itemId="an-item"
      defaults={blank}
      reportingCurrency="CNY"
      photoAllowance={null}
      noSupplier={[]}
      assignees={[anan]}
      readerId={anan.id}
    />,
  ),
  correcting: pageWith(
    <CorrectQuote
      item={item}
      itemId="an-item"
      quoteId="a-quote"
      supplierId="a-supplier"
      defaults={{
        ...blank,
        supplierName: "Ace Medical",
        unitPrice: "210",
        // As a note of two lines comes back from being saved.
        detailNotes: "By the pallet.\r\nIn two lots.",
      }}
      conversion={null}
      finder={null}
      isSelected={false}
      photos={[]}
      photoAllowance={null}
      reportingCurrency="CNY"
      openMore={false}
    />,
  ),
};

/** Long enough for React to let the browser go on before it has done all of its own work. */
function Slowly({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const end = performance.now() + 10;

    while (performance.now() < end);
  }, []);

  return children;
}

let root: Root | null = null;
let box: HTMLElement;

const inWords = (drawing: ReactNode, [locale, words]: (typeof locales)[number] = locales[0]) => (
  <NextIntlClientProvider locale={locale} messages={words} timeZone="Asia/Bangkok">
    <Slowly>{drawing}</Slowly>
  </NextIntlClientProvider>
);

/** The form filled in, by itself. */
function drawnByTheServer(which: string, as?: (typeof locales)[number]) {
  const sent = sentByTheServer(<PanelClose value={closed}>{forms[which]}</PanelClose>, as);

  sent.field("supplierName").value = "Ace Medical";
  sent.field("unitPrice").value = "123";

  return sent;
}

/** What the server sends, with the scripts React sends along with it. */
function sentByTheServer(drawing: ReactNode, as?: (typeof locales)[number]) {
  const drawn = inWords(drawing, as);

  box.innerHTML = renderToString(drawn);
  for (const sent of box.querySelectorAll("script")) {
    const script = document.createElement("script");

    script.textContent = sent.textContent;
    sent.remove();
    document.head.append(script);
  }

  const form = box.querySelector("form")!;
  const field = (name: string) => form.querySelector<HTMLInputElement>(`[name=${name}]`)!;

  return {
    form,
    field,
    save: () => form.querySelector<HTMLButtonElement>("[type=submit]")!,
    photo: () => form.querySelector<HTMLInputElement>("[type=file][multiple]")!,
    takeOver: () => void (root = hydrateRoot(box, drawn)),
  };
}

/**
 * What `measure` says with the letters of this machine, and then with wider and wider ones. A
 * sentence that is a few letters shorter once the page is ready only sometimes takes a line less.
 */
function atEveryWidth<T>(form: HTMLElement, measure: () => T): Record<string, T> {
  const all = { own: measure() } as Record<string, T>;

  for (let latin = 0.5; latin < 0.71; latin += 0.02) {
    drawWideLetters(form.parentElement!, { latin, of: "form" });
    all[latin.toFixed(2)] = measure();
  }
  for (const drawn of form.querySelectorAll<HTMLElement>("[style]")) {
    drawn.style.letterSpacing = "";
  }

  return all;
}

const nextTask = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();

    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });

const canPress = (button: HTMLButtonElement) =>
  !button.disabled && button.ariaDisabled !== "true";

/** Presses it in the first moment it can be pressed under that name. */
async function pressAtOnce(save: () => HTMLButtonElement, name: string) {
  const end = performance.now() + 3000;

  while (!(canPress(save()) && save().textContent === name)) {
    if (performance.now() > end) throw new Error(`never ready: ${save().textContent}`);
    await nextTask();
  }

  save().click();
}

/** Time for anything kept from before to be sent too. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 150));
const amounts = () => server.saves.map(({ unitPrice }) => unitPrice);

/** What a browser does with a chosen file: nothing at all where the input is switched off. */
function choose(input: HTMLInputElement, name: string) {
  if (input.disabled) return;

  const files = new DataTransfer();

  files.items.add(new File([new Uint8Array([0xff, 0xd8])], name, { type: "image/jpeg" }));
  input.files = files.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Nothing of the form may leave by the browser's own way of sending one. */
const sentByTheBrowser = vi.fn((event: Event) => {
  if (!event.defaultPrevented) event.preventDefault();
});

const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let actEnvironment: boolean | undefined;

beforeEach(() => {
  // React at its own pace, and not all at once as in a test.
  actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  server.saves = [];
  server.photos = [];
  server.slow = null;
  server.answer = { error: "failed" };
  closed.mockReset();
  router.replace.mockReset();
  sentByTheBrowser.mockClear();
  window.addEventListener("submit", sentByTheBrowser);
  box = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
  server.slow?.resolve();
  await settled();
  root?.unmount();
  root = null;
  box.remove();
  window.removeEventListener("submit", sentByTheBrowser);
  environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});

describe.each(["adding", "correcting"])("%s a price, before the page is ready", (which) => {
  it("sends nothing for a press or for Enter, and loses nothing that was typed", async () => {
    const { form, field, save, takeOver } = drawnByTheServer(which);

    save().click();
    field("unitPrice").focus();
    await userEvent.keyboard("{Enter}");
    expect(sentByTheBrowser).not.toHaveBeenCalled();

    field("quotedUnit").value = "carton";
    field("quotedAt").value = "2026-08-20";
    field("detailNotes").value = "Ring before noon";
    takeOver();
    await vi.waitFor(() => expect(canPress(save())).toBe(true));
    await settled();

    expect(server.saves).toEqual([]);
    // Nobody is moved from the field they are in.
    expect(document.activeElement).toBe(field("unitPrice"));

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(form.querySelector("[role=alert]")).not.toBeNull());
    expect(server.saves).toMatchObject([
      {
        supplierName: "Ace Medical",
        unitPrice: "123",
        quotedUnit: "carton",
        quotedAt: "2026-08-20",
        detailNotes: "Ring before noon",
      },
    ]);
  });

  it("sends the amount on the screen once, whatever was pressed before", async () => {
    const { form, field, save, takeOver } = drawnByTheServer(which);

    save().click();
    field("unitPrice").value = "130";
    takeOver();
    await pressAtOnce(save, "Save CNY 130.00");
    await vi.waitFor(() => expect(form.querySelector("[role=alert]")).not.toBeNull());
    await settled();
    expect(amounts()).toEqual(["130"]);

    // Refused, it is pressed again on purpose.
    await userEvent.fill(field("unitPrice"), "131");
    await pressAtOnce(save, "Save CNY 131.00");
    await settled();
    expect(amounts()).toEqual(["130", "131"]);
  });

  it("sends an unchanged price once, and nothing more while that is under way", async () => {
    const { save, takeOver } = drawnByTheServer(which);

    server.slow = Promise.withResolvers();
    server.answer = { quoteId: "a-quote" };
    save().click();
    takeOver();
    await pressAtOnce(save, "Save CNY 123.00");
    await nextTask();
    save().click();
    await settled();
    server.slow.resolve();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
    await settled();
    expect(amounts()).toEqual(["123"]);
  });

  it.each(locales)("draws Save switched off as it is anywhere, in its place (%s)", async (...as) => {
    const { form, save, photo, takeOver } = drawnByTheServer(which, as);
    const look = () => {
      for (const change of save().getAnimations()) change.finish();

      const { color, backgroundColor, boxShadow, opacity } = getComputedStyle(save());

      return { color, backgroundColor, boxShadow, opacity };
    };
    const place = () => {
      const { top, right, height } = save().getBoundingClientRect();

      return { top, right, height };
    };
    const early = { look: look(), place: atEveryWidth(form, place) };

    // Said by the browser itself: a button that is off, under the name of what it does.
    expect(save().matches(":disabled")).toBe(true);
    expect(save().textContent).toBe(as[1].quotes.save);
    expect(photo().matches(":disabled")).toBe(true);

    server.slow = Promise.withResolvers();
    takeOver();
    await vi.waitFor(() => expect(canPress(save())).toBe(true));
    expect(atEveryWidth(form, place)).toEqual(early.place);
    expect(look()).not.toEqual(early.look);

    save().click();
    await vi.waitFor(() => expect(save().ariaDisabled).toBe("true"));
    expect(look()).toEqual(early.look);
  });
});

it("sends the photo that is shown with the price, and none that was chosen before", async () => {
  const { form, save, photo, takeOver } = drawnByTheServer("adding");

  server.answer = { quoteId: "a-quote" };
  choose(photo(), "first.jpg");
  save().click();
  choose(photo(), "second.jpg");
  takeOver();
  await vi.waitFor(() => expect(canPress(save())).toBe(true));
  await settled();
  expect(server.saves).toEqual([]);
  expect(form.textContent).not.toMatch(/first|second/);

  choose(photo(), "third.jpg");
  await vi.waitFor(() => expect(form.textContent).toContain("third.jpg"));
  await pressAtOnce(save, "Save CNY 123.00");
  await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
  expect(amounts()).toEqual(["123"]);
  expect(server.photos).toEqual(["third.jpg"]);
});

it("adds no photo to a stored price before the page is ready, and one after it", async () => {
  const { photo, takeOver } = drawnByTheServer("correcting");

  choose(photo(), "early.jpg");
  takeOver();
  await vi.waitFor(() => expect(photo().disabled).toBe(false));
  await settled();
  expect(server.photos).toEqual([]);

  choose(photo(), "later.jpg");
  await vi.waitFor(() => expect(server.photos).toEqual(["later.jpg"]));
});

describe.each([
  ["adding", "a computer", desk],
  ["adding", "a phone", phone],
  ["correcting", "a computer", desk],
  ["correcting", "a phone", phone],
] as const)("%s a price in its panel on %s, as the page becomes ready", (which, _on, size) => {
  const isDesk = size === desk;
  const w = locales[0][1].quotes;
  const dialog = () => box.querySelector<HTMLElement>("[role=dialog]")!;
  const key = (name: string) =>
    [...dialog().querySelectorAll("button")].find((button) => button.textContent === name)!;

  beforeEach(async () => {
    await page.viewport(size.width, size.height);
  });

  afterEach(async () => {
    await page.viewport(phone.width, phone.height);
  });

  async function ready({ save, takeOver }: ReturnType<typeof sentByTheServer>) {
    takeOver();
    await vi.waitFor(() => expect(canPress(save())).toBe(true));
    await settled();
  }

  /** Into a field, behind what it says. */
  async function goInto(field: HTMLElement) {
    await userEvent.click(field);
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(1000, 1000);
  }

  it("lets a price be typed on, and saves all of it with the first press", async () => {
    const sent = sentByTheServer(panels[which]);
    const { form, field, save } = sent;

    field("supplierName").value = "Ace Medical";
    await userEvent.clear(field("unitPrice"));
    await userEvent.click(field("unitPrice"));
    await userEvent.keyboard("13");
    await ready(sent);
    expect(document.activeElement).toBe(field("unitPrice"));

    await userEvent.keyboard("0");
    expect(field("unitPrice").value).toBe("130");
    expect(field("supplierName").value).toBe("Ace Medical");
    expect(document.activeElement).toBe(field("unitPrice"));

    await userEvent.click(save());
    await vi.waitFor(() => expect(form.querySelector("[role=alert]")).not.toBeNull());
    await settled();
    expect(server.saves).toMatchObject([{ supplierName: "Ace Medical", unitPrice: "130" }]);
    expect(server.saves).toHaveLength(1);
  });

  it("lets a word in the middle of the notes be typed on, while it does and after", async () => {
    const sent = sentByTheServer(panels[which]);
    const { form, field, save, takeOver } = sent;
    const noted = `${field("detailNotes").value} Ring before noon`;

    field("supplierName").value = "Ace Medical";
    field("unitPrice").value = "130";
    await userEvent.click(form.querySelector("summary")!);
    await goInto(field("detailNotes"));
    await userEvent.keyboard(` Ring b noon${"{ArrowLeft}".repeat(" noon".length)}`);
    takeOver();
    await userEvent.keyboard("ef");
    await vi.waitFor(() => expect(canPress(save())).toBe(true));
    await settled();
    await userEvent.keyboard("ore");

    expect(document.activeElement).toBe(field("detailNotes"));
    expect(field("detailNotes").value).toBe(noted);

    await userEvent.click(save());
    await vi.waitFor(() => expect(form.querySelector("[role=alert]")).not.toBeNull());
    expect(server.saves).toMatchObject([{ supplierName: "Ace Medical", unitPrice: "130" }]);
    expect(String(server.saves[0].detailNotes).replaceAll("\r\n", "\n")).toBe(noted);
  });

  it.each(["supplierName", "unitPrice", "quotedUnit", "detailNotes"])(
    "leaves the caret where it was in %s, changed by then or not",
    async (name) => {
      for (const early of ["", "7"]) {
        const sent = sentByTheServer(panels[which]);
        const field = sent.field(name);

        sent.form.querySelector("details")!.open = true;
        // One that says nothing yet has no middle to be in.
        if (field.value === "") await userEvent.fill(field, "210");

        const said = field.value;

        // And from there to behind its first letter.
        await goInto(field);
        await userEvent.keyboard(`${"{ArrowLeft}".repeat(said.length - 1)}${early}`);
        await ready(sent);
        await userEvent.keyboard("5");
        expect(field.value).toBe(`${said[0]}${early}5${said.slice(1)}`);
        root?.unmount();
        root = null;
      }
    },
  );

  it.each(locales)("leaves every field and button in its place (%s)", async (...as) => {
    const sent = sentByTheServer(panels[which], as);
    const { form } = sent;
    const places = () =>
      [...form.querySelectorAll<HTMLElement>("input, summary, footer, footer button")]
        .filter((one) => one.checkVisibility())
        .map((one) => `${one.id || one.tagName} ${one.getBoundingClientRect().top}`);
    // What a correction takes the place of is known from the start.
    const said = () => form.querySelector(".break-words > p:last-child")?.textContent;
    const early = { places: atEveryWidth(form, places), said: said() };

    expect(early.said === undefined).toBe(which === "adding");
    await ready(sent);
    expect(said()).toBe(early.said);
    expect(atEveryWidth(form, places)).toEqual(early.places);
  });

  it("starts where it always did for somebody who is in no field yet", async () => {
    const sent = sentByTheServer(panels[which]);

    await ready(sent);
    expect(document.activeElement).toBe(isDesk ? sent.field("supplierName") : dialog());
  });

  it("gives the keyboard back to the page when it is closed with Escape", async () => {
    const before = window.location.href;
    const sent = sentByTheServer(panels[which]);

    try {
      await ready(sent);
      window.history.replaceState(null, "", address);
      router.replace.mockImplementationOnce(() => root!.render(inWords(pageWith(null))));
      await userEvent.click(sent.field("unitPrice"));
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Gauze"));
      expect(dialog()).toBeNull();
      expect(router.replace).toHaveBeenCalledOnce();
    } finally {
      window.history.replaceState(null, "", before);
    }
  });

  if (which === "adding") {
    it("goes to the first field of the other view, and back", async () => {
      const sent = sentByTheServer(panels[which]);

      await userEvent.click(sent.field("unitPrice"));
      await ready(sent);
      await userEvent.click(key(w.noSupplier.title));
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(
          isDesk ? dialog().querySelector("#noSupplierNote") : dialog(),
        ),
      );
      await userEvent.click(key(w.noSupplier.instead));
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(isDesk ? sent.field("supplierName") : dialog()),
      );
    });
  }
});
