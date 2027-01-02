import { act, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "@/app/globals.css";

import { BeneathProvider } from "@/components/panel/beneath";
import { PanelClose } from "@/components/panel/panel";
import { AddQuote } from "@/components/quotes/add-quote";
import { CorrectQuote } from "@/components/quotes/correct-quote";
import type { QuotedItemFacts } from "@/components/quotes/quoted-item";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import { blankQuote } from "@/lib/quotes/quote-form";
import { desk, phone, undersized } from "@/test/layout";
import { locales } from "@/test/screens";

/**
 * **What is done with the keyboard in the panel of a price leaves the keyboard in it**, and
 * **no refusal comes to a place nobody is looking at** (ADR-0045).
 *
 * In a real browser, because the first fault is the browser's: Chromium takes the focus off a
 * button that becomes disabled or leaves the page, and jsdom does neither. Each save is held
 * open until the test answers it, and the page then changes as the server's answer changes it.
 */
const { asked, ask } = vi.hoisted(() => {
  const asked: ((answer: object) => void)[] = [];

  return { asked, ask: () => new Promise<object>((answer) => void asked.push(answer)) };
});

vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: ask,
  updateQuoteAction: ask,
  deleteQuoteAction: ask,
  recordNoSupplierFoundAction: ask,
  clearNoSupplierFoundAction: ask,
  ruleOutQuoteAction: ask,
  reopenQuoteAction: ask,
}));
vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: ask,
  recordQuotePhotosAction: ask,
  removeQuotePhotoAction: ask,
}));

const [[locale, words]] = locales;
const w = words.quotes;
const closed = vi.fn();
const key = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (button: HTMLElement) => {
  button.focus();
  await userEvent.keyboard("{Enter}");
};
const answer = (with_: object) => act(async () => asked.shift()!(with_));
const isWaiting = (button: HTMLElement) =>
  waitFor(() => expect(button.ariaDisabled).toBe("true"));

beforeEach(async () => {
  closed.mockReset();
  await page.viewport(desk.width, desk.height);
});

afterEach(async () => {
  // An action that never ends would hold up the next test's.
  while (asked.length > 0) await answer({ error: "failed" });
  await page.viewport(phone.width, phone.height);
});

const item: QuotedItemFacts = {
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
const blank = blankQuote({ unit: "piece", today: item.today, reportingCurrency: "THB" });

const over = (panel: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} messages={words} timeZone="Asia/Bangkok">
    <BeneathProvider value="/tenders/a-tender">
      <PanelClose value={closed}>{panel}</PanelClose>
    </BeneathProvider>
  </NextIntlClientProvider>
);

const adding = (gaveUp = false, description: string | null = null) =>
  over(
    <AddQuote
      item={{ ...item, description }}
      itemId="an-item"
      defaults={blank}
      reportingCurrency="THB"
      photoAllowance={null}
      noSupplier={
        gaveUp
          ? [{ userId: anan.id, name: anan.name, note: null, createdAt: "2026-08-11T04:00:00Z" }]
          : []
      }
      assignees={[anan]}
      readerId={anan.id}
    />,
  );

const photo = (id: string): QuotePhoto => ({
  id,
  url: "",
  uploadedAt: "2026-08-12T07:00:00Z",
  uploadedByName: anan.name,
});

const correctingPanel = ({ photos = ["one", "two"], isSelected = false } = {}) => (
  <CorrectQuote
    item={item}
    itemId="an-item"
    quoteId="a-quote"
    supplierId="a-supplier"
    defaults={{ ...blank, supplierName: "Nakorn Automation", unitPrice: "640" }}
    conversion={null}
    finder={null}
    isSelected={isSelected}
    photos={photos.map(photo)}
    photoAllowance={null}
    reportingCurrency="THB"
    openMore
  />
);

const correcting = (changes?: Parameters<typeof correctingPanel>[0]) => over(correctingPanel(changes));

describe("the panel of a price, from the keyboard", () => {
  it("stays on Save while it saves, asks once, and is there for a refusal", async () => {
    render(correcting());

    const save = key("Save THB 640.00");

    await press(save);
    await isWaiting(save);
    expect(document.activeElement).toBe(save);
    await userEvent.keyboard("{Enter}");
    expect(asked).toHaveLength(1);

    // Closed meanwhile, it waits: the refusal is read, and then it goes.
    await userEvent.keyboard("{Escape}");
    await answer({ error: "failed" });
    expect((await screen.findByRole("alert")).textContent).toBe(w.error.failed);
    await new Promise((next) => setTimeout(next, 60));
    expect(closed).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(save);
    await userEvent.keyboard("{Escape}");
    expect(closed).toHaveBeenCalledOnce();
  });

  it("goes from Delete to the answer that costs nothing, and back", async () => {
    render(correcting({ isSelected: true }));

    await press(key(w.delete));
    expect(document.activeElement).toBe(key(w.deleteCancel));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(key(w.delete)));
  });

  it("goes on to No supplier found once that is taken back", async () => {
    const { rerender } = render(adding(true));
    const taken = key(w.noSupplier.clear);

    await press(taken);
    await isWaiting(taken);
    expect(document.activeElement).toBe(taken);
    rerender(adding());
    await answer({});
    await waitFor(() => expect(document.activeElement).toBe(key(w.noSupplier.title)));
  });

  it("goes from a removed photo to the next, and then to the picker", async () => {
    const { rerender } = render(correcting());
    const remove = (position: number) =>
      key(w.photos.removeNumbered.replace("{position}", String(position)));

    await press(remove(2));
    await press(key(w.photos.removeConfirm));
    expect(document.activeElement?.textContent).toBe(w.photos.removing);
    rerender(correcting({ photos: ["one"] }));
    await answer({});
    await waitFor(() => expect(document.activeElement).toBe(remove(1)));

    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(key(words.ask.keep));
    await press(key(w.photos.removeConfirm));
    rerender(correcting({ photos: [] }));
    await answer({});
    await waitFor(() => expect(document.activeElement).toBe(key(w.photos.choose)));
  });

  it("does the same with a photo that was picked and not sent yet", async () => {
    render(adding());
    await userEvent.click(screen.getByText(w.more));
    await userEvent.upload(
      screen.getByLabelText(w.photos.choose, { selector: "input" }),
      ["a.jpg", "b.jpg"].map((name) => new File(["x"], name, { type: "image/jpeg" })),
    );
    await press(key("Remove a.jpg"));
    await waitFor(() => expect(document.activeElement).toBe(key("Remove b.jpg")));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(key(w.photos.choose)));
  });
});

describe("a photo of a price that is being corrected", () => {
  it("holds up a save, which would close the panel over its refusal", async () => {
    render(correcting());

    const save = key("Save THB 640.00");

    await press(key(w.photos.removeNumbered.replace("{position}", "1")));
    await press(key(w.photos.removeConfirm));
    await isWaiting(save);
    expect(key(w.delete).ariaDisabled).toBe("true");
    screen.getByLabelText("Supplier").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(save, { force: true });
    expect(asked).toHaveLength(1);

    // Folded away meanwhile, the refusal opens what it is in.
    const more = document.querySelector("details")!;

    more.open = false;
    await answer({ error: "failed" });
    await waitFor(() => expect(more.open).toBe(true));
    expect(screen.getAllByRole("alert").at(-1)!.checkVisibility()).toBe(true);
    expect(save.ariaDisabled).not.toBe("true");
  });

  it("is neither added nor removed while the price is being saved", async () => {
    render(correcting());
    await press(key("Save THB 640.00"));
    await isWaiting(key(w.photos.choose));

    await press(key(w.photos.removeNumbered.replace("{position}", "1")));
    expect(asked).toHaveLength(1);
  });
});

/**
 * **What is asked or refused is read where the reader is**, over a form longer than the window:
 * the buttons stand still at its foot, and the words they are about scroll.
 */
describe.each(locales)("the question before deleting, on a phone, read in %s", (locale, language) => {
  const say = language.quotes;

  beforeEach(() => page.viewport(phone.width, phone.height));

  const drawIn = (isSelected: boolean) =>
    render(
      <NextIntlClientProvider locale={locale} messages={language} timeZone="Asia/Bangkok">
        <BeneathProvider value="/tenders/a-tender">
          <PanelClose value={closed}>{correctingPanel({ isSelected })}</PanelClose>
        </BeneathProvider>
      </NextIntlClientProvider>,
    );

  function expectAllInSight() {
    const question = screen.getByRole("alert").getBoundingClientRect();
    const fields = document.querySelector("footer")!.previousElementSibling!;

    expect(fields.scrollHeight).toBeGreaterThan(fields.clientHeight);
    expect(question.top).toBeGreaterThanOrEqual(fields.getBoundingClientRect().top);
    expect(question.bottom).toBeLessThanOrEqual(
      document.querySelector("footer")!.getBoundingClientRect().top,
    );
  }

  it("is in sight as soon as it is asked, from the top of the form", async () => {
    drawIn(true);
    await press(key(say.delete));

    expect(document.activeElement).toBe(key(say.deleteCancel));
    expect(screen.getByRole("alert").textContent).toContain(say.error.clears_selection);
    expectAllInSight();
  });

  it("is in sight when it is the server that asks", async () => {
    drawIn(false);
    await press(key(say.delete));
    await answer({ error: "clears_selection" });

    await screen.findByRole("alert");
    expectAllInSight();
  });
});

describe("a photo that was refused, on a phone", () => {
  beforeEach(() => page.viewport(phone.width, phone.height));

  it("says why in sight, out of a More that was folded and over it", async () => {
    render(correcting());
    await press(key(w.photos.removeNumbered.replace("{position}", "1")));
    await press(key(w.photos.removeConfirm));

    const more = document.querySelector("details")!;

    more.open = false;
    document.querySelector("footer")!.previousElementSibling!.scrollTop = 0;
    await answer({ error: "failed" });

    const why = (
      await screen.findByText(words.images.error.failed)
    ).getBoundingClientRect();

    expect(why.top).toBeGreaterThan(0);
    expect(why.bottom).toBeLessThanOrEqual(
      document.querySelector("footer")!.getBoundingClientRect().top,
    );
  });
});

describe("a price that may be saved already, on a phone", () => {
  beforeEach(() => page.viewport(phone.width, phone.height));

  it("says so in sight, and the way to look at the item too", async () => {
    render(correcting());
    await press(key("Save THB 640.00"));
    document.querySelector("footer")!.previousElementSibling!.scrollTop = 0;
    await answer(Promise.reject(new TypeError("Failed to fetch")));

    const why = await screen.findByText(w.notSaved.unanswered.correcting);
    const look = screen.getByRole("link", { name: w.notSaved.look });

    expect(isInSight(why)).toBe(true);
    expect(isInSight(look)).toBe(true);
    expect(undersized(look)).toBeNull();
  });
});

describe("a photo opened from the panel, from the keyboard", () => {
  // A real picture, so that what is behind it is behind it.
  const picture =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"/>');
  const thumbnail = (position: number) =>
    key(w.photos.alt.replace("{position}", String(position)));
  const viewer = () => document.querySelector<HTMLElement>('[role="dialog"] [role="dialog"]');
  const within = (name: string) =>
    [...viewer()!.querySelectorAll("button")].find((button) => button.textContent === name)!;

  it.each([1, 3])("keeps the keyboard with %i photos, and gives it back", async (count) => {
    const ids = ["one", "two", "three"].slice(0, count);

    render(
      over(
        <CorrectQuote
          {...correctingPanel({ photos: ids }).props}
          photos={ids.map((id) => ({ ...photo(id), url: picture }))}
        />,
      ),
    );
    await press(thumbnail(1));
    expect(document.activeElement).toBe(within(words.images.close));

    // Round and round, both ways, and never to what stands behind.
    for (const step of ["{Tab}", "{Shift>}{Tab}{/Shift}"]) {
      for (let press = 0; press < 7; press += 1) {
        await userEvent.keyboard(step);
        expect(viewer()!.contains(document.activeElement)).toBe(true);
      }
    }

    // At the last one, "Next" has nothing left to do and keeps the keyboard all the same.
    within(words.images.next).focus();
    for (let press = 0; press < 4; press += 1) await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(within(words.images.next));
    expect(viewer()!.getAttribute("aria-label")).toBe(`${count} of ${count}`);
    expect(asked).toHaveLength(0);

    await userEvent.keyboard("{Escape}");
    expect(viewer()).toBeNull();
    expect(document.activeElement).toBe(thumbnail(1));
    expect(closed).not.toHaveBeenCalled();
  });

  it("keeps it after a press beside the buttons, and saves nothing behind the picture", async () => {
    render(
      over(
        <CorrectQuote
          {...correctingPanel().props}
          photos={["one", "two"].map((id) => ({ ...photo(id), url: picture }))}
        />,
      ),
    );
    await press(thumbnail(1));

    const counter = () => viewer()!.querySelector("span")!;
    const places: [string, () => HTMLElement, { x: number; y: number }][] = [
      ["the counter", counter, { x: 4, y: 4 }],
      ["the edge", () => viewer()!, { x: 4, y: desk.height / 2 }],
      ["between the lower buttons", () => within(words.images.next).parentElement!, { x: 600, y: 8 }],
    ];

    for (const [place, where, position] of places) {
      for (const step of ["{Shift>}{Tab}{/Shift}", "{Tab}"]) {
        await userEvent.click(where(), { position });
        expect(viewer(), place).not.toBeNull();

        for (let press = 0; press < 4; press += 1) {
          await userEvent.keyboard(step);
          expect(viewer()!.contains(document.activeElement), `${place}, ${step}`).toBe(true);
          expect(document.activeElement?.tagName, `${place}, ${step}`).toBe("BUTTON");
        }
      }
      await userEvent.click(where(), { position });
      await userEvent.keyboard("{Enter}");
      expect(viewer(), place).not.toBeNull();
    }
    expect(asked).toHaveLength(0);
  });
});

/** Whether all of it is where the panel shows its fields, which scroll between head and foot. */
function isInSight(field: Element): boolean {
  const fields = document.querySelector("footer")!.previousElementSibling!.getBoundingClientRect();
  const { top, bottom } = field.getBoundingClientRect();

  return top >= fields.top && bottom <= fields.bottom;
}

describe("the keyboard, as the panel opens on a computer", () => {
  const long = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of what is asked`).join("\n");
  const panel = () => screen.getByRole("dialog");

  it("starts in the first field where that is in sight", () => {
    render(adding());
    expect(document.activeElement).toBe(screen.getByLabelText("Supplier"));
  });

  it("starts at the panel where a long brief has the first field below the window", async () => {
    await page.viewport(1100, 420);
    render(adding(false, long));

    expect(isInSight(screen.getByLabelText("Supplier"))).toBe(false);
    expect(document.activeElement).toBe(panel());

    // The other face starts with a field of its own, under the same brief.
    await userEvent.click(key(w.noSupplier.title));
    expect(isInSight(document.querySelector("#noSupplierNote")!)).toBe(false);
    expect(document.activeElement).toBe(panel());
  });

  it("comes back to a price that was scrolled down without going to a field above it", async () => {
    await page.viewport(1100, 420);
    render(adding());
    await userEvent.click(screen.getByText(w.more));

    const fields = document.querySelector("footer")!.previousElementSibling!;

    fields.scrollTop = fields.scrollHeight;
    await userEvent.click(key(w.noSupplier.title));
    await userEvent.click(key(w.noSupplier.instead));

    // Where the reader left it, or this proves nothing.
    expect(isInSight(screen.getByLabelText("Supplier"))).toBe(false);
    expect(document.activeElement).toBe(panel());
  });
});

describe.each([1024, desk.width])("the ways to add a photo at %i px", (width) => {
  it.each([
    ["adding", () => adding()],
    ["correcting", () => correcting()],
  ])("are both there on %s a price", async (_which, panel) => {
    await page.viewport(width, 768);
    render(panel());

    const more = document.querySelector("details")!;

    more.open = true;

    const [take, choose] = [w.photos.take, w.photos.choose].map((name) =>
      screen.getByRole("button", { name }),
    );

    for (const button of [take, choose]) {
      expect(button.checkVisibility()).toBe(true);
      expect(button.getBoundingClientRect().height).toBeGreaterThan(0);
    }

    // And each opens its own: the camera, or the pictures already there.
    const opened: string[] = [];

    for (const input of document.querySelectorAll<HTMLInputElement>("input[type=file]")) {
      input.click = () => void opened.push(input.getAttribute("capture") ?? "library");
    }
    await userEvent.click(take);
    await userEvent.click(choose);
    expect(opened).toEqual(["environment", "library"]);
  });
});
