import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import type { PoFormView } from "@/lib/invoices/load";
import th from "@/messages/th.json";

import { InThai } from "./invoice-parts";
import { PoForm } from "./po-form";

/** What a PO is saved as, while something else on the page is still on its way. */
const server = vi.hoisted(() => ({ save: vi.fn(), sign: vi.fn(), client: vi.fn() }));

vi.mock("@/app/actions/tax-invoices", () => ({
  savePoAction: server.save,
  signPoUploadAction: server.sign,
  saveInvoiceClientAction: server.client,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/storage-client", () => ({
  createStorageClient: () => ({
    storage: { from: () => ({ uploadToSignedUrl: async () => ({ error: null }) }) },
  }),
}));

const t = th.taxInvoices;
const line = {
  id: null, label: "", poName: "", nameTh: "หลอดไฟ LED 18 วัตต์", nameEn: "", quantity: "40",
  unit: "หลอด", unitPrice: "95",
};
const typing: PoFormView = {
  po: null,
  clients: [{
    id: "lamps", name: "Siam Lamp Works Co., Ltd.", address: "99/1 Sample Road", branch: "",
    taxNumber: "0-0000-00000-00-0", isVatRegistered: true, paymentDays: null, version: 1,
  }],
  begun: {
    clientId: "lamps", number: "SL-1", orderedOn: "2027-01-11", vat: "7", fileId: null, lines: [line], total: "",
  },
  isRead: false,
  knownNames: {},
  unread: null,
  fileAddress: null,
  heldAs: "a-po",
};

const page = (view: PoFormView) => <InThai orgId="an-org"><PoForm view={view} /></InThai>;
const draw = (view: PoFormView) => render(page(view));
const save = () => screen.getByRole("button", { name: t.po.save });
/** The total that stands on the client's PO, for a person to type. */
const total = () => screen.queryByLabelText<HTMLInputElement>(t.po.poTotal);
const typeTotal = async (typed: string) => {
  await userEvent.clear(total()!);
  await userEvent.type(total()!, typed);
  await userEvent.tab();
};
const differs = (worked: string, said: string, apart: string) =>
  t.po.poTotalWrong.replace("{worked}", worked).replace("{said}", said).replace("{apart}", apart);
/** The box of the first line for it. */
const boxOf = (field: string) =>
  screen.getByLabelText<HTMLInputElement>(
    t.po.ofLine.replace("{field}", field).replace("{line}", "1"),
  );

beforeEach(() => {
  sessionStorage.clear();
  server.save.mockReset().mockResolvedValue({ error: "failed" });
  server.client.mockReset().mockResolvedValue({ status: "failed" });
});

it("keeps what is typed while the PO's file is being sent", async () => {
  let land: (signed: object) => void = () => {};

  server.sign.mockReturnValue(new Promise((resolve) => (land = resolve)));
  draw(typing);
  // Typed by hand, its total is not asked for. With the file it is.
  expect(total()).toBeNull();
  await userEvent.click(screen.getByText(t.po.more, { exact: false }));
  await userEvent.upload(
    screen.getByLabelText(t.po.attach),
    new File(["%PDF-1.4 sample"], "sample.pdf", { type: "application/pdf" }),
  );
  await userEvent.type(screen.getByLabelText(t.po.number), "-typed");
  await act(async () => land({ fileId: "a-file", path: "a-path", token: "a-token" }));
  await screen.findByText(t.po.attached);

  expect(screen.getByLabelText<HTMLInputElement>(t.po.number).value).toBe("SL-1-typed");
  expect(JSON.parse(sessionStorage.getItem("a-po")!)).toMatchObject({
    number: "SL-1-typed", fileId: "a-file",
  });

  await typeTotal("4066");
  await userEvent.click(save());
  expect(server.save.mock.calls[0][0].po).toMatchObject({ number: "SL-1-typed", fileId: "a-file" });
});

it("is not saved for the client chosen before, while a new one is being added", async () => {
  draw(typing);
  await userEvent.selectOptions(screen.getByLabelText(t.po.client), t.po.newClient);
  await userEvent.click(save());

  expect(server.save).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(t.problem.no_client);

  // Nor when the new one could not be saved. Without it, it is the one before again.
  await userEvent.click(screen.getByRole("button", { name: t.clientForm.save }));
  await userEvent.click(save());
  expect(server.save).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: t.clientForm.cancel }));
  await userEvent.click(save());
  expect(server.save.mock.calls[0][0].po).toMatchObject({ clientId: "lamps" });
});

it("is not saved with one VAT rate for all of it, where its file has two", async () => {
  draw({ ...typing, begun: { ...typing.begun, vat: "", fileId: "a-file" }, unread: "mixed_vat" });
  await userEvent.click(screen.getByRole("radio", { name: "7%" }));
  await userEvent.click(save());

  expect(screen.getByText(t.unread.mixed_vat)).toBeTruthy();
  expect(save().getAttribute("aria-disabled")).toBe("true");
  expect(server.save).not.toHaveBeenCalled();
});

it("begins again with the figures that stand, where the PO was invoiced while they were being changed", async () => {
  const saved = {
    ...typing,
    po: { id: "a-po", version: 1, isInvoiced: false },
    begun: { ...typing.begun, lines: [{ ...line, id: "a-line" }] },
  };
  const quantity = () => boxOf(t.po.quantity);
  const { rerender } = draw(saved);

  await userEvent.clear(quantity());
  await userEvent.type(quantity(), "50");
  await typeTotal("5082.50");
  server.save.mockResolvedValueOnce({ error: "invoiced" });
  await userEvent.click(save());
  rerender(page({ ...saved, po: { ...saved.po, isInvoiced: true } }));

  // The file they were made from stays as well.
  expect(screen.queryByText(t.po.attach)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: t.po.startAgain }));
  expect(quantity().value).toBe("40");
  await userEvent.click(save());
  expect(server.save.mock.lastCall![0].po.lines).toMatchObject([{ id: "a-line", quantity: "40" }]);
});

it("saves no line under another rate of VAT than its file gave it, whatever is chosen after it", async () => {
  draw({ ...typing, begun: { ...typing.begun, fileId: "a-file" }, isRead: true, lineVats: ["7"] });
  await userEvent.click(screen.getAllByRole("button", { name: t.po.changeFigures })[0]);
  await userEvent.click(screen.getByRole("radio", { name: "0%" }));
  await typeTotal("3800");
  expect(screen.getByText(t.po.poTotalRight)).toBeTruthy();
  expect(screen.getByText(t.po.otherVat.replace("{lines}", "1").replace("{vat}", "7"))).toBeTruthy();
  await userEvent.click(save());
  expect(server.save).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("radio", { name: "7%" }));
  await typeTotal("4,066.00");
  await userEvent.click(save());
  expect(server.save.mock.calls[0][0].po).toMatchObject({ vat: "7", total: "4,066.00" });
});

it("says it of a file in another money as well where no lines were found in it", () => {
  draw({ ...typing, unread: "no_lines", isInOtherMoney: true });

  expect(screen.getByText(t.unread.no_lines)).toBeTruthy();
  expect(screen.getByText(t.unread.other_currency)).toBeTruthy();
});

it("is not saved from a file until somebody types the PO's total and the lines come to it", async () => {
  draw({ ...typing, begun: { ...typing.begun, fileId: "a-file" }, isRead: true });

  // It is asked for, and what the lines come to is nowhere to be copied from.
  expect(total()!.value).toBe("");
  expect(screen.queryByText("4,066.00", { exact: false })).toBeNull();
  expect(save().getAttribute("aria-disabled")).toBe("true");
  await userEvent.type(total()!, "4");
  expect(screen.queryByText("4,066.00", { exact: false })).toBeNull();

  for (const [typed, said, apart] of [["4000", "4,000.00", "66.00"], ["4,066.01", "4,066.01", "0.01"]]) {
    await typeTotal(typed);
    expect(screen.getByText(differs("4,066.00", said, apart)), typed).toBeTruthy();
    await userEvent.click(save());
  }
  await typeTotal("-4066");
  expect(screen.getByText(t.problem.no_total)).toBeTruthy();
  await userEvent.click(save());
  expect(server.save).not.toHaveBeenCalled();

  await typeTotal("4,066.00");
  expect(screen.getByText(t.po.poTotalRight)).toBeTruthy();
  expect(screen.getByText("4,066.00 บาท")).toBeTruthy();
  await userEvent.click(save());
  expect(server.save.mock.calls[0][0].po).toMatchObject({ total: "4,066.00" });

  // A line or the rate that is changed after it is held against it again.
  await userEvent.click(screen.getAllByRole("button", { name: t.po.changeFigures })[0]);
  await userEvent.type(boxOf(t.po.price), "0");
  expect(screen.getByText(differs("40,660.00", "4,066.00", "36,594.00"))).toBeTruthy();
  await userEvent.click(save());
  await userEvent.clear(boxOf(t.po.price));
  await userEvent.type(boxOf(t.po.price), "95");
  expect(screen.getByText(t.po.poTotalRight)).toBeTruthy();
  await userEvent.click(screen.getByRole("radio", { name: "0%" }));
  expect(screen.getByText(differs("3,800.00", "4,066.00", "266.00"))).toBeTruthy();
  await userEvent.click(save());
  expect(server.save).toHaveBeenCalledOnce();
});

it("empties the total when another file is put to the PO", async () => {
  server.sign.mockResolvedValue({ fileId: "another", path: "a-path", token: "a-token" });
  draw({ ...typing, begun: { ...typing.begun, fileId: "a-file" } });
  await typeTotal("4066");
  await userEvent.click(screen.getByText(t.po.more, { exact: false }));
  await userEvent.upload(
    screen.getByLabelText(t.po.attach),
    new File(["%PDF-1.4 sample"], "sample.pdf", { type: "application/pdf" }),
  );
  await screen.findByText(t.po.poTotalHelp);

  expect(total()!.value).toBe("");
  expect(save().getAttribute("aria-disabled")).toBe("true");
});
