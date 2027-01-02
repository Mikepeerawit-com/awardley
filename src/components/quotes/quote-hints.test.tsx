import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { locales as shipped } from "@/i18n/config";
import { blankQuote } from "@/lib/quotes/quote-form";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { QuoteForm } from "./quote-form";

/**
 * What the form asks somebody to read before they can write down a price: **nothing**.
 *
 * It was nine sentences, one under nearly every field, until #91 left two of them. The form
 * that replaced it says what those two said in its labels: "This is a different product", and
 * the count of photos once one is picked (ADR-0045).
 *
 * This counts the sentences rather than naming the keys that were deleted, because the
 * fault it guards against is the form filling back up, with these hints or with new ones
 * written under some later field. They are read by the class a hint is drawn with
 * (`.type-quiet`), so a new one is counted whether or not anybody thought to add it here.
 *
 * Both locales, because a hint is prose, and prose is what a translation is free to keep
 * after English has dropped it. And with the different product ticked, because that is the
 * branch a hint would come back through first.
 */

vi.mock("@/app/actions/suppliers", () => ({}));
vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: () => ({}),
}));

vi.mock("@/app/actions/quote-photos", () => ({
  signQuotePhotoUploadsAction: () => ({ ok: true, uploads: [] }),
  recordQuotePhotosAction: () => ({}),
}));

/** Written out by hand, and so held to naming every locale by the assertion below. */
const locales = [
  ["en", en],
  ["zh-Hans", zhHans],
] as const;

/** Every hint the form drew, in the order a reader meets them. */
function hints(container: HTMLElement): string[] {
  return [...container.querySelectorAll(".type-quiet")].map(
    (paragraph) => paragraph.textContent ?? "",
  );
}

it("counts the form in every locale the app ships", () => {
  expect(locales.map(([locale]) => locale).sort()).toEqual([...shipped].sort());
});

describe.each(locales)("the quote form in %s", (locale, messages) => {
  it("asks nobody to read a sentence first, whatever is ticked", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
        <QuoteForm
          tenderId="a-tender"
          tenderItemId="an-item"
          defaults={blankQuote({
            unit: "box of 50",
            today: "2026-08-21",
            reportingCurrency: "THB",
          })}
          reportingCurrency="THB"
          photoAllowance={null}
        />
      </NextIntlClientProvider>,
    );

    expect(hints(container)).toEqual([]);

    await user.click(container.querySelector("input[name='matchType']")!);

    // The field it reveals is really there, and no sentence came with it.
    expect(container.querySelector("#alternativeProductName")).not.toBeNull();
    expect(hints(container)).toEqual([]);

    // So this cannot pass on a form that draws its hints some other way: the one sentence it
    // does say is about photos that were picked, and it is found here.
    await user.upload(
      container.querySelector<HTMLInputElement>("input[type=file][multiple]")!,
      new File([new Uint8Array([0xff, 0xd8])], "box.jpg", { type: "image/jpeg" }),
    );
    expect(hints(container)).toHaveLength(1);
  });
});
