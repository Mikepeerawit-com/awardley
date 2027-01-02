import { beforeEach, expect, it, vi } from "vitest";

import type { AskedBill } from "@/lib/accounting/save-bills";

/** When the pages of money out are drawn again after a save of a bill. */
const { revalidatePath, saveBill } = vi.hoisted(() => ({ revalidatePath: vi.fn(), saveBill: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/accounting/save-bills", () => ({ saveBill }));

const { saveBillAction } = await import("./bills");

beforeEach(() => revalidatePath.mockReset());

it.each([
  ["a saved bill that was refused is shown as it is by now", { id: "a-bill", version: 1 }, { ok: false, reason: "changed" }, 1],
  ["a saved bill that was changed is left for the page that comes next", { id: "a-bill", version: 1 }, { ok: true, id: "a-bill" }, 0],
  ["a new one that was refused stays as it was typed", null, { ok: false, reason: "no_number" }, 0],
])("%s", async (_, known, answer, times) => {
  saveBill.mockResolvedValue(answer);
  await saveBillAction({ known } as AskedBill);

  expect(revalidatePath).toHaveBeenCalledTimes(times);
});
