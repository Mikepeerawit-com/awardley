import { beforeEach, expect, it, vi } from "vitest";

import type { SessionCookieStore } from "@/lib/supabase/session-client";

import { loadImport, loadMoneyIn, loadPayment, loadPaymentForm, loadReceived } from "./load";
import { saveImport, savePayment, usedNumbers, type AskedImport, type AskedPayment } from "./save";

/** What the pages of money in say when the database does not answer, and who may sign a receipt. */
const server = vi.hoisted(() => ({ rpc: vi.fn(), receipt: vi.fn(), isAccountant: false }));

vi.mock("@/lib/invoices/access", () => ({
  invoiceAccess: async () => ({
    user: { id: "a-user", orgId: "an-org" }, isAccountant: server.isAccountant,
  }),
}));
vi.mock("@/lib/papers/pictures", () => ({
  paperPicturePaths: async () => ({ signature: "a-signature", stamp: null }),
  pagePictures: async (_logo: string | null, paths: object) => ({ pictures: paths }),
}));
vi.mock("@/lib/supabase/session-client", () => ({
  createSessionClient: () => ({
    rpc: server.rpc,
    from: () => ({
      select: () => ({
        match: () => ({ maybeSingle: () => ({ overrideTypes: server.receipt }) }),
      }),
    }),
  }),
}));

const store = {} as SessionCookieStore;
const id = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  server.isAccountant = false;
  server.receipt.mockResolvedValue({ data: null, error: null });
});

it("does not say that nobody paid, owes or has a number when the database did not answer", async () => {
  server.rpc.mockResolvedValue({ data: null, error: new Error("no answer") });

  for (const load of [
    () => loadMoneyIn(store), () => loadReceived(0, store), () => loadImport(store),
    () => loadPaymentForm({ client: id, invoice: null }, store), () => loadPayment(id, store),
    () => usedNumbers(["INV-2612001"], store),
  ]) {
    await expect(load()).rejects.toThrow("no answer");
  }
});

it("does not call an import refused when nobody knows whether it was saved", async () => {
  const asked = { rows: [{ total: "107.00", paid: "0.00" }], fileName: "sales.xls" } as AskedImport;
  const answer = (code: string) => {
    server.rpc.mockResolvedValue({ data: null, error: Object.assign(new Error("no answer"), { code }) });

    return saveImport({ asked, shownOrgId: "an-org" }, store);
  };

  await expect(answer("")).rejects.toThrow("no answer");
  expect(await answer("23514")).toEqual({ ok: false, reason: "failed" });
});

it("does not call a payment refused when nobody knows whether it was saved", async () => {
  const asked = {
    paidOn: "2027-01-02", amount: "107.00", withheld: "0.00", lines: [{ id, amount: "107.00" }], files: [],
  } as Partial<AskedPayment> as AskedPayment;
  const answer = (code: string) => {
    server.rpc.mockResolvedValue({ data: null, error: Object.assign(new Error("no answer"), { code }) });

    return savePayment(asked, store);
  };

  await expect(answer("")).rejects.toThrow("no answer");
  expect(await answer("42501")).toEqual({ ok: false, reason: "not_found" });
});

it("offers the signature on a receipt that stands, and on none that was cancelled", async () => {
  const sign = async (undone_on: string | null) => {
    const payment = {
      id, client: "Siam Lamp Works", paid_on: "2027-01-02", amount: "107.00", withheld: "0.00",
      imported: false, undone_on, undone_why: undone_on && "ลูกค้ารายอื่นโอนมา", lines: [], files: [],
      receipt: { id, number: "RC-2700001" },
    };

    server.rpc.mockResolvedValue({ data: payment, error: null });
    server.receipt.mockResolvedValue({ data: { number: "RC-2700001", lines: [] }, error: null });

    return (await loadPayment(id, store))!.receipt;
  };

  expect(await sign(null)).toMatchObject({ maySign: true, pictures: { signature: "a-signature" } });
  expect(await sign("2027-01-03")).toMatchObject({ maySign: false, pictures: { signature: null } });

  server.isAccountant = true;
  expect(await sign(null)).toMatchObject({ maySign: false, pictures: { signature: null } });
});
