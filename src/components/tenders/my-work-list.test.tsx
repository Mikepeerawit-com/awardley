import { existsSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import type { MyWorkRow } from "@/lib/tenders/my-work";
import en from "@/messages/en.json";

import { MyWorkList } from "./my-work-list";

/**
 * Where a row on **My work** actually goes: its button to the form (ADR-0021), and its name to
 * the Item in its client request (ADR-0045).
 *
 * The one claim ADR-0021 makes that no other test in this repo can see. The layout guard
 * measures this screen and the read decides what is on it; neither looks at an `href`, and
 * a row pointing at the Tender instead of the quote form would pass both while leaving an
 * Assignee exactly where they started — three levels down, navigating a Tender to reach
 * an Item the reminder already named.
 *
 * So the destination is asserted twice over: that the row builds the Item's quote-form
 * path, and that a page really sits at that path on disk. The second half is what makes
 * the first mean anything — a `<Link>` to a route nobody has written is a 404 no type
 * checks and no render can notice, and this list is the only screen in the app that links
 * straight into an Item.
 */

const row: MyWorkRow = {
  itemId: "9a1f8c3e-2b47-4d10-8e56-7c0b3d9f4a21",
  tenderId: "8f14e45f-ceea-4d67-b4a7-4c5e2f6a1b90",
  productName: "Nitrile examination gloves, powder-free, size M",
  clientName: "Bangkok Metropolitan Administration",
  reference: "TR-2026-0142",
  internalQuoteDeadline: "2026-08-13",
  status: { tone: "signal", days: 1 },
};

/** Its button, which is a link drawn and read out as one. */
const addPrice = () =>
  screen.getByRole("button", { name: `Add price: ${row.productName}, ${row.reference}` });

function renderList(items: MyWorkRow[] = [row]) {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Bangkok">
      <MyWorkList items={items} today="2026-08-12" />
    </NextIntlClientProvider>,
  );
}

describe("a row on My work", () => {
  it("links straight to the quote form for its own Item", () => {
    renderList();

    expect(addPrice().getAttribute("href")).toBe(
      `/tenders/${row.tenderId}/items/${row.itemId}/quote`,
    );
  });

  it("opens the Item in its client request from its name", () => {
    renderList();

    expect(screen.getByRole("link", { name: `${row.productName}, ${row.reference}` }).getAttribute("href")).toBe(
      `/tenders/${row.tenderId}?item=${row.itemId}#item-${row.itemId}`,
    );
  });

  it("is told apart by its name alone from the same product for another client", () => {
    renderList([row, { ...row, itemId: "another", tenderId: "other", reference: "TR-2026-0151" }]);

    for (const role of ["button", "link"]) {
      const names = screen.getAllByRole(role).map((control) => control.getAttribute("aria-label"));

      expect(new Set(names).size, role).toBe(2);
    }
  });

  it("links at a path this app actually serves", () => {
    // The route the href above is built for, held against the file on disk. Moving the
    // quote form and leaving this list behind is the failure; nothing else would report
    // it until somebody tapped a row in production.
    expect(
      existsSync(
        join(
          process.cwd(),
          "src/app/(app)/tenders/[id]/items/[itemId]/quote/page.tsx",
        ),
      ),
    ).toBe(true);
  });

  it("says so when there is nothing left, rather than drawing an empty box", () => {
    renderList([]);

    // The requirement, not a fallback: the list is meant to reach zero, and a reader who
    // has finished has to be told they have.
    expect(screen.getByText(en.myWork.empty)).toBeDefined();
    expect(screen.queryAllByRole("link")).toEqual([]);
  });

  it("names the Item, its client and its Tender reference", () => {
    renderList();

    // Read off the row rather than the document, so that a string drawn *beside* it would
    // not satisfy it.
    const said = screen.getByRole("listitem").textContent ?? "";

    // The Item is the subject — it is what the reminder that summoned somebody named —
    // and the other two say which supplier conversation the row belongs to.
    expect(said).toContain(row.productName);
    expect(said).toContain(row.clientName);
    expect(said).toContain(row.reference);
    // The day the price is needed, and nothing louder while there is time.
    expect(said).toContain("13 Aug");
    expect(said).not.toContain(en.tenders.due.late);
  });

  it("says late once the day has gone by, and how many prices there are to find", () => {
    renderList([
      { ...row, internalQuoteDeadline: "2026-08-07", status: { tone: "alarm", days: -5 } },
    ]);

    expect(screen.getByRole("listitem").textContent).toContain(en.tenders.due.late);
    expect(screen.getByRole("heading", { name: `${en.myWork.toFind} 1` })).toBeDefined();
  });
});
