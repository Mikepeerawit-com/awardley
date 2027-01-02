import { expect, it, vi } from "vitest";

const { remove, save } = vi.hoisted(() => ({ remove: vi.fn(), save: vi.fn() }));

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  RedirectType: { replace: "replace" },
  redirect: (to: string, type: string) => {
    throw new Error(`${type}:${to}`);
  },
}));
vi.mock("@/lib/suppliers/details", () => ({ deleteSupplier: remove, saveSupplier: save }));

const { deleteSupplierAction, saveSupplierAction } = await import("./suppliers");

/** Pressed on the supplier's own page, which has nothing to draw any more once it is deleted. */
it("leaves for the list once a supplier is deleted, and stays to say why one is not", async () => {
  const pressed = new FormData();

  pressed.set("supplierId", "thana");
  pressed.set("knownVersion", "3");

  remove.mockResolvedValueOnce("in_use");
  expect(await deleteSupplierAction({}, pressed)).toEqual({ error: "in_use" });

  remove.mockResolvedValueOnce("deleted");
  await expect(deleteSupplierAction({}, pressed)).rejects.toThrow("replace:/suppliers");
});

it("hands on the two IDs that the box began with", async () => {
  const typed = new FormData();

  for (const [name, value] of Object.entries({
    shownOrgId: "an-org", name: "Thana Tools", chat: "LINE id, WeChat sample-ploy",
    knownLineId: "id", knownWechatId: "sample-ploy",
  })) typed.set(name, value);
  await saveSupplierAction(typed);

  expect(save.mock.lastCall![0].typed).toMatchObject({
    chat: "LINE id, WeChat sample-ploy", chatBefore: { lineId: "id", wechatId: "sample-ploy" },
  });
});
