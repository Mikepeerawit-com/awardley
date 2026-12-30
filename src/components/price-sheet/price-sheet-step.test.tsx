import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { PriceSheetStep } from "./price-sheet-step";

/** One button, one short step, and what the Owner is told before the client is. */

async function opened(
  changes: Partial<PriceSheetSummary> | "unreadable" = {},
  locale: "en" | "zh-Hans" = "en",
) {
  const messages = locale === "en" ? en : zhHans;

  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <PriceSheetStep
        tenderId="a-tender"
        summary={
          changes === "unreadable"
            ? changes
            : {
                priced: 15,
                total: 18,
                leftOut: 0,
                alternatives: [],
                mark: "0123456789abcdef",
                ...changes,
              }
        }
      />
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: messages.priceSheet.open }));
}

const vat = () => screen.getByRole("textbox", { name: "VAT %" });
const download = () => screen.getByRole("button", { name: "Download" });

/** Whether the browser would go and fetch the file. */
function submits(): boolean {
  const event = createEvent.submit(vat().closest("form")!);

  fireEvent(vat().closest("form")!, event);

  return !event.defaultPrevented;
}

describe("the step", () => {
  it("is one button until it is pressed, and again when it is pressed twice", async () => {
    await opened();

    const button = screen.getByRole("button", { name: "Price sheet" });

    expect(button.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(button);
    expect(screen.queryByText("15 of 18 items have a selling price")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("closes when Close is pressed and returns focus to the button", async () => {
    await opened();

    const toggle = screen.getByRole("button", { name: "Price sheet" });
    const close = screen.getByRole("button", { name: "Close" });

    await userEvent.click(close);

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("says how many Items have a price, and what becomes of the rest", async () => {
    await opened({ leftOut: 2 });

    screen.getByText("15 of 18 items have a selling price");
    screen.getByText(/^3 items stay on the sheet with no selling price/);
    screen.getByText(/^2 items are left out/);
  });

  it("uses singular English when one Item is priced, unpriced, left out or a different product", async () => {
    await opened({
      priced: 1,
      total: 2,
      leftOut: 1,
      alternatives: [{ productName: "Gloves M", offeredInstead: "Gloves M (Latex-free)" }],
    });

    screen.getByText("1 of 2 items has a selling price");
    screen.getByText(/^1 item stays on the sheet with no selling price/);
    screen.getByText(/^1 item is left out/);
    screen.getByText(/^1 item is a different product/);
  });

  it("says nothing of what is not there", async () => {
    await opened({ priced: 18 });

    expect(screen.queryByText(/no price|left out|different product/)).toBeNull();
  });

  it("names every Item offered as something else, ten at first", async () => {
    await opened({
      alternatives: Array.from({ length: 12 }, (_unused, index) => ({
        productName: `Asked ${index + 1}.`,
        offeredInstead: `Other ${index + 1}.`,
      })),
    });

    screen.getByText("Offered instead: Other 10.");
    expect(screen.queryByText("Offered instead: Other 11.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    screen.getByText("Asked 12.");
    screen.getByText("Offered instead: Other 12.");
  });
});

it("sends with the download the mark of what it shows, and no amount", async () => {
  await opened();

  const posted = new FormData(vat().closest("form")!);

  expect(Object.fromEntries(posted)).toEqual({ shown: "0123456789abcdef", vat: "7" });
});

describe("empty and single-item states", () => {
  it.each([
    ["en", "No item has a selling price yet. The totals will be 0.", /^2 items stay on the sheet with no selling price/, "Offered instead: Paper cap"],
    ["zh-Hans", "还没有产品项有售价，合计为 0。", /^2 个产品项没有售价：保留在表中/, "提供的替代品：Paper cap"],
  ] as const)("still offers the sheet when no Item has a price, and says so in %s", async (locale, none, blank, instead) => {
    await opened(
      { priced: 0, total: 2, alternatives: [{ productName: "Cap", offeredInstead: "Paper cap" }] },
      locale,
    );

    screen.getByText(none);
    screen.getByText(blank);
    screen.getByText(instead);
    screen.getByRole("button", { name: locale === "en" ? "Download" : "下载" });
  });

  it.each([
    ["en", "Could not read the items. Reload the page."],
    ["zh-Hans", "无法读取产品项，请刷新页面。"],
  ] as const)("offers no download of what it could not read, in %s", async (locale, sentence) => {
    await opened("unreadable", locale);

    screen.getByText(sentence);
    expect(document.querySelector("form")).toBeNull();
    screen.getByRole("button", { name: locale === "en" ? "Close" : "关闭" });
  });

  it("shows its own sentence when every Item is marked No bid or Cancelled", async () => {
    await opened({ priced: 0, total: 0, leftOut: 4 });

    screen.getByText("Every item is either not offered or cancelled. There is nothing to put on a price sheet.");
    expect(screen.queryByText(/0 of 0/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    screen.getByRole("button", { name: "Close" });
  });

  it("shows its own sentence when every Item is marked No bid or Cancelled in Chinese", async () => {
    await opened({ priced: 0, total: 0, leftOut: 4 }, "zh-Hans");

    screen.getByText("所有产品项不是未报价，就是已被客户取消，没有可以放进价格表的内容。");
    expect(screen.queryByRole("button", { name: "下载" })).toBeNull();
    screen.getByRole("button", { name: "关闭" });
  });

  it("shows its own sentence when there is exactly one Item", async () => {
    await opened({ priced: 1, total: 1 });

    screen.getByText("1 item has a selling price");
    expect(screen.queryByText(/1 of 1/)).toBeNull();
    expect(download().getAttribute("type")).toBe("submit");
  });

  it("shows its own sentence when there is exactly one Item in Chinese", async () => {
    await opened({ priced: 1, total: 1 }, "zh-Hans");

    screen.getByText("1 个产品项已有售价");
    screen.getByRole("button", { name: "下载" });
  });
});

describe("the download", () => {
  it("asks the server for the file, with 7 filled in", async () => {
    await opened();

    const form = vat().closest("form")!;

    expect(form.getAttribute("action")).toBe("/tenders/a-tender/price-sheet");
    expect(form.getAttribute("method")).toBe("get");
    expect(new FormData(form).get("vat")).toBe("7");
    expect(download().getAttribute("type")).toBe("submit");
    expect(submits()).toBe(true);
  });

  it("announces that the download is starting and leaves Download usable for a second try", async () => {
    await opened();

    const status = document.querySelector("[role='status']")!;

    expect(status.textContent).toBe("");

    expect(submits()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Your download is starting.");
    expect((download() as HTMLButtonElement).disabled).toBe(false);

    // A second try works without closing or reloading the step.
    expect(submits()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Your download is starting.");
    expect((download() as HTMLButtonElement).disabled).toBe(false);

    // Changing the VAT clears the stale status until Download is pressed again.
    await userEvent.clear(vat());
    await userEvent.type(vat(), "0");
    expect(status.textContent).toBe("");
    expect(submits()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Your download is starting.");
  });

  it("waits for a VAT rate it can read, and says so", async () => {
    await opened();
    await userEvent.clear(vat());
    await userEvent.type(vat(), "7,5");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submits()).toBe(false);
    expect(screen.getByRole("alert").textContent).toMatch(/from 0 to 100/);
    expect(document.querySelector("[role='status']")?.textContent).toBe("");
    expect(document.activeElement).toBe(vat());

    await userEvent.clear(vat());
    await userEvent.type(vat(), "7.5");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submits()).toBe(true);
  });
});
