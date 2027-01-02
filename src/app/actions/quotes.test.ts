import { expect, it, vi } from "vitest";

const update = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

vi.mock("next/headers", () => ({ cookies: async () => ({}), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/quotes/quotes", () => ({ updateQuote: update }));

const { updateQuoteAction } = await import("./quotes");

/** What the form posts beside the name (`SupplierShown`), for `supplierOfQuote` to compare. */
it.each([
  [{ supplierId: "thana", supplierShownAs: "Thana Tools" }, { id: "thana", name: "Thana Tools" }],
  [{ supplierId: "", supplierShownAs: "" }, null],
  [{}, null],
])("hands on whose name stood in the field of the supplier: %j", async (beside, supplierShown) => {
  const posted = new FormData();

  for (const [name, value] of Object.entries({ supplierName: "Thana Tools", ...beside })) posted.set(name, value);
  await updateQuoteAction({}, posted);

  expect(update).toHaveBeenLastCalledWith(
    expect.objectContaining({ supplierName: "Thana Tools", supplierShown }),
    expect.anything(),
  );
});
