import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import type { ImportView } from "@/lib/accounting/load";
import th from "@/messages/th.json";
import { row, workbook } from "@/test/workbook";

import { ImportScreen } from "./import-screen";
import { useOldList } from "./use-old-list";

/** What the page of an old list asks a person, and what it says after the import has answered. */
const server = vi.hoisted(() => ({ used: vi.fn(), bringIn: vi.fn() }));

vi.mock("@/app/actions/accounting", () => ({
  usedNumbersAction: server.used,
  importInvoicesAction: server.bringIn,
  undoImportAction: vi.fn(),
}));
vi.mock("@/app/actions/tax-invoices", () => ({ saveInvoiceClientAction: vi.fn() }));

beforeEach(() => {
  server.used.mockReset().mockResolvedValue([]);
  server.bringIn.mockReset();
});

const view: ImportView = {
  today: "2027-01-20", remembered: {}, prefix: "INV-", batches: [],
  clients: [{
    id: "lamps", name: "Siam Lamp Works Co., Ltd.", address: "99/3 Sample Road", taxNumber: "", branch: "",
    paymentDays: 30,
  }] as ImportView["clients"],
};
const words = th.accounting.old;
const button = (name: string) => screen.findByRole("button", { name });
const count = (text: string, by: number) => text.replace("{count}", String(by));

const bytesOf = (rows: (string | number)[][]) =>
  workbook([{ data: rows.map((cells) => row(cells)).join("") }]);
const fileOf = (rows: (string | number)[][]) => new File([bytesOf(rows) as BlobPart], "sales.xlsx");

async function pick(rows: (string | number)[][]) {
  render(<InThai orgId="an-org"><ImportScreen view={view} /></InThai>);
  await userEvent.upload(screen.getByLabelText(words.choose, { selector: "input" }), fileOf(rows));
}

const heading = ["วันที่", "เลขที่บิล", "ลูกค้า", "จำนวนเงิน", "จ่ายแล้ว", "Terms end"];
const client = view.clients[0].name;

it("lets a person take back that nothing stands in front, say where the due day is, and sees a part", async () => {
  await pick([heading, ["3/12/2026", "2612009", client, 100, 40, "9/1/2027"]]);

  const typed = await screen.findByLabelText(words.prefix.replace("{example}", "2612009"));

  await userEvent.clear(typed);
  await userEvent.click(await button(words.usePrefix));
  expect(screen.getByText(words.prefixNone)).toBeTruthy();
  expect(screen.getByText(words.paidPart.replace("{amount}", "40.00"))).toBeTruthy();

  await userEvent.selectOptions(
    screen.getByLabelText(words.columnOf.replace("{column}", words.column.dueOn)), "Terms end",
  );
  expect(screen.getAllByText(/09\/01\/2027/).length).toBeGreaterThan(0);

  await userEvent.click(await button(words.change));
  expect(screen.getByLabelText(words.prefix.replace("{example}", "2612009"))).toBeTruthy();
});

const two = [
  heading.map((name) => (name === "Terms end" ? "วันที่จ่าย" : name)),
  ["3/12/2026", "2612009", client, 100, 100, "4/12/2026"],
  ["3/12/2026", "2612010", client, 100, "", "5/12/2026"],
];
const asked = () =>
  server.bringIn.mock.calls.map(([{ asked: { request, rows } }]) => ({
    request, rows: rows.map(({ at, number }: { at: number; number: string }) => [at, number]),
  }));
const resolveThePaidOne = async () => {
  await userEvent.click(await button(words.press.fix));
  await userEvent.click(await button(count(words.paidWhole, 1)));
};
const prefixed = async (prefix: string) => {
  const typed = await screen.findByLabelText(/^เลขที่ในไฟล์เป็นตัวเลขอย่างเดียว/);

  await userEvent.clear(typed);
  if (prefix) await userEvent.type(typed, prefix);
  await userEvent.click(await button(words.usePrefix));
};
/** Nothing can be changed until the import has answered, and a press before that is lost. */
const changeAfterImport = async () => {
  await waitFor(async () => expect((await button(words.change)).matches(":disabled")).toBe(false));
  await userEvent.click(await button(words.change));
};

it("sends a row that went in no second time, whatever is changed for the rest", async () => {
  server.bringIn.mockResolvedValueOnce({ added: 1, used: [{ number: "2612009", clientId: "lamps" }] });
  server.bringIn.mockResolvedValueOnce({ added: 1, used: [{ number: "inv-2612010", clientId: "lamps" }] });
  await pick(two);
  await prefixed("");
  await userEvent.click(await button(count(words.import, 1)));

  await changeAfterImport();
  await prefixed("INV-");
  await resolveThePaidOne();
  await userEvent.click(await button(count(words.import, 1)));

  expect(asked().map(({ rows }) => rows)).toEqual([[[2, "2612009"]], [[3, "INV-2612010"]]]);
  expect(await screen.findByText(count(words.added, 2))).toBeTruthy();
});

it("asks the same again when the answer of an import was lost, and lets nothing be changed before", async () => {
  server.bringIn.mockRejectedValueOnce(new Error("no answer"));
  server.bringIn.mockResolvedValueOnce({ added: 1, used: [{ number: "2612009", clientId: "lamps" }] });
  await pick(two);
  await prefixed("");
  await userEvent.click(await button(count(words.import, 1)));
  expect(await screen.findByText(th.accounting.problem.unanswered)).toBeTruthy();

  await userEvent.click(await button(words.change));
  await userEvent.selectOptions(
    screen.getByLabelText(words.columnOf.replace("{column}", words.column.number)), "ลูกค้า",
  ).catch(() => undefined);
  await userEvent.click(await button(count(words.import, 1)));

  const [first, second] = asked();

  expect(second).toEqual(first);
  await changeAfterImport();
  expect(await screen.findByLabelText(/^เลขที่ในไฟล์เป็นตัวเลขอย่างเดียว/)).toBeTruthy();
});

const another = () => screen.getByLabelText<HTMLInputElement>(words.another, { selector: "input" });
/** A second file, with one invoice, that is read when the test says so. */
function slowFile() {
  const bytes = bytesOf([heading, ["3/12/2026", "INV-B", client, 100, "", ""]]);
  const file = new File(["later"], "another.xlsx");
  let read = () => {};

  file.arrayBuffer = () =>
    new Promise((done) => {
      read = () => done(new Uint8Array(bytes).buffer);
    });

  return { file, read: () => act(async () => read()) };
}
const listA = [heading, ["3/12/2026", "INV-A", client, 100, 100, ""]];

it("takes no other file while the answer of an import is missing, and a refusal is not that answer", async () => {
  server.bringIn.mockRejectedValueOnce(new Error("no answer"));
  server.bringIn.mockResolvedValue({ error: "other_org" });
  await pick(two);
  await prefixed("");
  await userEvent.click(await button(count(words.import, 1)));
  expect(await screen.findByText(th.accounting.problem.unanswered)).toBeTruthy();

  const again = async () => {
    await userEvent.upload(another(), new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.xlsx"));
    await act(async () => {});
    await userEvent.click(await button(words.change));
    await userEvent.click(await button(count(words.import, 1)));
    expect(await screen.findByText(th.accounting.problem.other_org)).toBeTruthy();
  };

  await again();
  await again();

  const [first, ...others] = asked();

  expect(others).toEqual([first, first]);
});

it("brings nothing in while another file is read, and then what is in that one", async () => {
  const { file, read } = slowFile();

  server.bringIn.mockResolvedValue({ added: 1, used: [{ number: "inv-b", clientId: "lamps" }] });
  await pick(listA);
  await button(count(words.import, 1));
  await userEvent.upload(another(), file);
  await userEvent.click(await button(count(words.import, 1)));
  expect(server.bringIn).not.toHaveBeenCalled();

  await read();
  await userEvent.click(await button(count(words.import, 1)));
  expect(asked().map(({ rows }) => rows)).toEqual([[[2, "INV-B"]]]);
});

it("keeps an answer away from a list that it is not about", async () => {
  const { file, read } = slowFile();
  let answer: (said: object) => void = () => {};

  server.bringIn.mockReturnValueOnce(new Promise((done) => (answer = done)));

  const { result } = renderHook(() => useOldList(view), {
    wrapper: ({ children }) => <InThai orgId="an-org">{children}</InThai>,
  });

  await act(async () => result.current.pick(fileOf(listA)));
  await waitFor(() => expect(result.current.isChecking).toBe(false));

  // Both from the page as it was, before either button is drawn as off.
  const { pick: pickNow, bringIn } = result.current;

  await act(async () => {
    void pickNow(file);
    bringIn();
  });
  await read();
  await act(async () => answer({ added: 1, used: [{ number: "inv-a", clientId: "lamps" }] }));

  expect(result.current.added).toBeNull();
  expect(result.current.ready.map(({ number }) => number)).toEqual(["INV-B"]);
});

it("says why a row was passed over when the numbers could not be looked up before", async () => {
  server.used.mockRejectedValue(new Error("no answer"));
  server.bringIn.mockResolvedValue({
    added: 1, used: [{ number: "inv-1", clientId: "lamps" }, { number: "inv-2", clientId: "another" }],
  });
  await pick([heading, ["3/12/2026", "INV-1", client, 100, "", ""], ["3/12/2026", "INV-2", client, 100, "", ""]]);

  await userEvent.click(await button(count(words.import, 2)));
  await act(async () => {});

  expect(await screen.findByText(count(words.added, 1))).toBeTruthy();
  expect(screen.getByText(count(words.problem.other_client, 1))).toBeTruthy();
  expect(await button(count(words.import, 0))).toBeTruthy();
});

it("begins again with its questions when another file is picked, or another column", async () => {
  const list = (number: string, paid: string) =>
    [heading, ["3/12/2026", number, client, 100, paid, "60\n70"], ["3/12/2026", `${number}-2`, "", 100, "", ""]];
  const paidBox = () => screen.findByLabelText<HTMLInputElement>(words.column.paid, { selector: "input" });
  const lines = async () => userEvent.click((await screen.findAllByRole("button", { name: words.press.fix }))[0]);

  await pick(list("INV-A", "20\n30"));
  await lines();
  // On one line, and still two amounts.
  expect((await paidBox()).value).toBe("20 30");
  await userEvent.clear(await paidBox());
  await userEvent.type(await paidBox(), "50");

  await userEvent.upload(another(), fileOf(list("INV-B", "40\n50")));
  expect((await screen.findAllByText(/INV-B/)).length).toBeGreaterThan(0);
  expect(screen.queryByLabelText(words.column.paid, { selector: "input" })).toBeNull();
  await lines();
  expect((await paidBox()).value).toBe("40 50");

  await userEvent.selectOptions(
    screen.getByLabelText(words.columnOf.replace("{column}", words.column.paid)), "Terms end",
  );
  await lines();
  expect((await paidBox()).value).toBe("60 70");
});

it("asks again what was put right on a column that is taken from elsewhere, and keeps the rest", async () => {
  const { result } = renderHook(() => useOldList(view), {
    wrapper: ({ children }) => <InThai orgId="an-org">{children}</InThai>,
  });
  const on = () => result.current;
  const row = (at: number) => on().list!.rows.find((each) => each.at === at);
  const [number, name, spare] = [1, 2, 5];

  await act(async () =>
    on().pick(fileOf([
      heading, ["3/12/2026", "INV-A", "", 100, "20\n30", 75], ["3/12/2026", "2612002", "", 100, "x", 80],
    ])),
  );
  act(() => on().fix([2], { paid: "50", clientId: "lamps" }));
  act(() => on().fix([3], { leftOutFor: "paid", number: "2612003" }));
  act(() => on().set({ prefix: "INV-" }));
  expect([row(2), row(3)]).toMatchObject([{ paid: "50.00", state: "ready" }, { number: "INV-2612003", state: "out" }]);

  act(() => on().match("paid", spare));
  expect([row(2), row(3)]).toMatchObject([
    { paid: "75.00", state: "ready" }, { paid: "80.00", number: "INV-2612003", state: "waiting" },
  ]);

  // The column of one goes to another, and neither keeps what was said of it.
  act(() => on().match("client", number));
  expect([row(2), row(3)]).toMatchObject([{ clientId: null, number: "" }, { clientId: null, number: "" }]);
  act(() => on().match("client", name));
  act(() => on().match("number", number));
  expect(row(3)!.problems.map(({ is }) => is)).toEqual(["short_number", "no_client"]);
});
