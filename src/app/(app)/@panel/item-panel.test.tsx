import { expect, it, vi } from "vitest";

import { ItemPanel } from "./item-panel";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  currentUser: async () => ({ id: "reader", orgId: "company" }),
}));
vi.mock("@/lib/tenders/tenders", () => ({
  getTender: async () => ({
    id: "request",
    clientName: "Northside",
    reference: "R-12",
    ownerUserId: "owner",
    items: [{ id: "first", materialCode: "A" }, { id: "second" }],
  }),
}));
vi.mock("@/lib/org/members", () => ({ listMembers: async () => [] }));
vi.mock("@/lib/images/reference-images", () => ({ listReferenceImages: async () => [] }));
vi.mock("@/lib/images/quote-photos", () => ({
  quotesWithPhotos: async () => new Set(["other-photo"]),
}));
vi.mock("@/lib/quotes/quotes", () => ({
  listQuotesByItem: async () =>
    new Map([
      [
        "second",
        [
          { id: "own", sourcedByUserId: "reader", sourcedByName: "Alex" },
          { id: "other-photo", sourcedByUserId: "another", sourcedByName: "Sam" },
        ],
      ],
    ]),
}));
vi.mock("@/components/tenders/tender-item-forms", () => ({
  AddTenderItemsForm: () => null,
  EditTenderItemForm: () => null,
}));

it("passes only the reader's own prices to a colleague's removal question", async () => {
  const page = await ItemPanel({ id: "request", itemId: "second" });
  expect(page.props.children.props).toMatchObject({
    panel: { number: 2 },
    isOwner: false,
    prices: [{ userId: "reader", name: "Alex", count: 1, hasPhotos: false }],
  });
  expect(JSON.stringify(page.props.children.props)).not.toContain("Sam");
});

it("gives the add panel the count and codes without loading the items into it", async () => {
  const page = await ItemPanel({ id: "request" });
  expect(page.props.children.props).toEqual({
    tenderId: "request",
    panel: { number: 2, reference: "R-12", client: "Northside" },
    takenCodes: ["A"],
  });
});
