import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadInvoiceStart } from "@/lib/invoices/load";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import {
  cutting, invoiceOrg, issue, lamps, lineIds, poLines, savePo, terms, type InvoiceOrg,
} from "@/test/invoice-org";

/** What the database itself holds a client's PO and its tax invoices to (ADR-0049). */

const service = createServiceClient();
const visitor = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false } },
);
let its: InvoiceOrg;

beforeAll(async () => {
  its = await invoiceOrg();
});
afterAll(() => its?.clean());

const as = (store: SessionCookieStore) => createSessionClient(store);
const now = async (po = its.po, store = its.owner) =>
  (await as(store).rpc("client_po_now", { client_po: po })).data;
const answers = (asked: { data: { answer?: string } | null; error: { code: string } | null }[]) =>
  asked.map(({ data, error }) => error?.code ?? data?.answer).sort();
const invoice = async (id: string) =>
  (await service.from("tax_invoices").select("*, lines:tax_invoice_lines!tax_invoice_lines_tax_invoice_id_fkey(*)").eq("id", id).single()).data!;
/** A PO of its own, so that no test counts on what another invoiced. */
const freshPo = async (lines: Parameters<typeof savePo>[3] = lamps) => {
  const id = (await savePo(its.owner, its.lampWorks, `SL-${randomUUID().slice(0, 8)}`, lines)).data.id as string;

  return { id, lines: await lineIds(id) };
};

describe("what is invoiced", () => {
  it("never comes to more than was ordered, when two people issue the last goods at once", async () => {
    const po = await freshPo();
    const supabase = as(its.owner);
    const { mark } = await now(po.id);
    const both = { client_po: po.id, shown: mark, says: { ...terms, quantities: { [po.lines[0]]: 40 } } };

    // Two tabs on the same draft, and then one more that read the page after the first was issued.
    const kept = (await supabase.rpc("save_tax_invoice", {
      client_po: po.id, tax_invoice: null, known: null, says: both.says,
    })).data;
    const tried = await Promise.all([
      supabase.rpc("issue_tax_invoice", { ...both, tax_invoice: kept.id, known: kept.version }),
      supabase.rpc("issue_tax_invoice", { ...both, tax_invoice: null, known: null }),
      supabase.rpc("issue_tax_invoice", { ...both, tax_invoice: kept.id, known: kept.version }),
    ]);

    expect(answers(tried).filter((answer) => answer === "issued")).toHaveLength(1);
    expect((await now(po.id)).quantities[po.lines[0]]).toEqual({ ordered: 40, invoiced: 40 });
    expect((await issue(its.owner, po.id, { [po.lines[0]]: 1 })).data.answer).toBe("too_many");
    expect((await now(po.id)).quantities[po.lines[0]].invoiced).toBe(40);
  });

  it("is issued once for one press, also when the answer was lost and it is sent again", async () => {
    const po = await freshPo();
    const { mark } = await now(po.id);
    const press = async () =>
      (await as(its.owner).rpc("issue_tax_invoice", {
        client_po: po.id, tax_invoice: null, known: null, shown: mark,
        says: { ...terms, quantities: { [po.lines[0]]: 10 } },
      })).data.answer;

    expect([await press(), await press()]).toEqual(["issued", "changed"]);

    const after = await now(po.id);

    expect(after.quantities[po.lines[0]]).toEqual({ ordered: 40, invoiced: 10 });
    // Nothing is left to be issued by the next press.
    expect(after.draft).toBeNull();
  });

  it("adds up as its invoices do, each of them rounded by itself", async () => {
    const po = await freshPo([["", "", "น็อต", "", "ตัว", 3, 1.005]]);

    for (const delivery of [1, 2]) {
      expect((await issue(its.owner, po.id, { [po.lines[0]]: 1 })).data.answer, `${delivery}`).toBe("issued");
    }

    const start = await loadInvoiceStart(its.owner);

    expect(start!.latest.slice(0, 2).map(({ amount }) => amount)).toEqual(["1.01", "1.01"]);
    expect(start!.open.find(({ id }) => id === po.id)).toMatchObject({ invoiced: "2.02", left: "1.01" });
  });

  it("is refused past the screen as well, and a PO's line stays above it", async () => {
    const [disc, , roller] = its.lines;
    const draft = await service
      .from("tax_invoices")
      .insert({
        org_id: its.orgId, client_po_id: its.po, created_by_user_id: its.ownerId,
        invoiced_on: "2027-01-12", due_on: "2027-01-12",
      })
      .select("id")
      .single();
    const line = { org_id: its.orgId, client_po_id: its.po, tax_invoice_id: draft.data!.id };
    const copied = {
      number: `INV-${randomUUID().slice(0, 8)}`, po_number: "x", vat_rate: 700, client_name: "x", client_address: "x",
      client_tax_number: "x", client_branch: "x", company_name_th: "x", company_name_en: "x", company_address_th: "x",
      company_address_en: "x", company_tax_number: "x", company_branch: "x", bank_th: "", bank_en: "",
      issued_at: "2027-01-12",
    };

    await service.from("tax_invoice_lines").insert({ ...line, client_po_line_id: disc, quantity: 101 });
    expect(
      (await service.from("tax_invoices").update(copied).eq("id", line.tax_invoice_id)).error?.message,
    ).toBe("more than was ordered");
    await service.from("tax_invoices").delete().eq("id", line.tax_invoice_id);

    const lines = service.from("client_po_lines");

    expect((await lines.update({ quantity: 99 }).eq("id", disc)).error?.code).toBe("23514");
    expect((await lines.update({ unit_price: 1 }).eq("id", disc)).error?.code).toBe("23514");
    expect((await lines.delete().eq("id", disc)).error?.code).toBe("23514");
    expect((await lines.update({ quantity: 9 }).eq("id", roller)).error).toBeNull();
    await lines.update({ quantity: 8 }).eq("id", roller);
  });
});

describe("the number", () => {
  it("is another one for each of two people issuing at the same moment", async () => {
    const pos = await Promise.all([freshPo(), freshPo()]);
    const issued = await Promise.all(
      pos.map((po) => issue(its.owner, po.id, { [po.lines[0]]: 1 }, { invoiced_on: "2027-03-02", due_on: "2027-03-02" })),
    );

    expect(issued.map(({ data }) => data.number).sort()).toEqual(["INV-2703001", "INV-2703002"]);
  });

  it("follows on from a changed one, never goes back, and is refused when it is used", async () => {
    const po = await freshPo();
    const next = async (day = "2027-04-09") =>
      (await as(its.owner).rpc("next_invoice_number", { day })).data;
    const take = async (number: string | null) =>
      (await issue(its.owner, po.id, { [po.lines[2]]: 1 }, { number, invoiced_on: "2027-04-09", due_on: "2027-04-09" })).data;

    expect(await next()).toBe("INV-2704001");
    expect(await take("INV-2704020")).toMatchObject({ answer: "issued", number: "INV-2704020" });
    expect(await next()).toBe("INV-2704021");
    expect(await take("INV-2704007")).toMatchObject({ answer: "issued" });
    expect(await next()).toBe("INV-2704021");
    // Used, also in other letters; the draft is kept and has no number.
    expect(await take("inv-2704020")).toMatchObject({ answer: "number_used" });
    expect(await next()).toBe("INV-2704021");
    // One that is not of the usual form is taken as it is, and moves nothing.
    expect(await take("A/17")).toMatchObject({ answer: "issued", number: "A/17" });
    expect(await next()).toBe("INV-2704021");
    // A number given ahead of its month is stepped over when that month comes.
    expect(await take("INV-2705001")).toMatchObject({ answer: "issued" });
    expect(await next("2027-05-01")).toBe("INV-2705002");
  });
});

describe("an issued invoice", () => {
  it("is kept as it was issued, lines and all, also straight in the database", async () => {
    const po = (await savePo(its.owner, its.packaging, "8800005678", cutting)).data.id as string;
    const lines = await lineIds(po);
    const { data } = await issue(its.owner, po, { [lines[0]]: 60, [lines[2]]: 8, [lines[3]]: 20 });
    const kept = await invoice(data.id);

    expect(kept).toMatchObject({
      number: data.number, po_number: "8800005678", vat_rate: 700,
      client_name: "Laem Chabang Packaging Co., Ltd.", company_name_en: "Sample Trading Co., Ltd.",
    });

    await service.from("clients").update({ address: "Somewhere else" }).eq("id", its.packaging);
    await service.from("client_po_lines").update({ name_th: "ชื่อใหม่" }).eq("id", lines[0]);

    for (const client of [as(its.owner), service]) {
      const its = [
        await client.from("tax_invoices").update({ client_name: "Somebody else" }).eq("id", data.id),
        await client.from("tax_invoices").update({ issued_at: null }).eq("id", data.id),
        await client.from("tax_invoices").delete().eq("id", data.id),
        await client.from("tax_invoice_lines").update({ quantity: 1 }).eq("tax_invoice_id", data.id),
        await client.from("tax_invoice_lines").delete().eq("tax_invoice_id", data.id),
        await client.from("tax_invoice_lines").insert({
          org_id: kept.org_id, client_po_id: po, tax_invoice_id: data.id, client_po_line_id: lines[4], quantity: 1,
        }),
      ];

      expect(its.map(({ error }) => error?.code)).toEqual(Array(6).fill("42501"));
    }

    expect((await service.from("client_pos").delete().eq("id", po)).error?.code).toBe("23503");
    expect((await service.from("client_pos").update({ vat_rate: 0 }).eq("id", po)).error?.code).toBe("23514");
    expect(await invoice(data.id)).toEqual(kept);

    await service.from("clients").update({ address: "99/1 Sample Road, Bangkok 10000" }).eq("id", its.packaging);
  });

  it("goes out as its page showed it, with nothing missing", async () => {
    const po = await freshPo();
    const supabase = as(its.owner);
    const says = { ...terms, quantities: { [po.lines[0]]: 1 } };
    const { mark } = await now(po.id);

    await service.from("clients").update({ branch: "สาขา 2" }).eq("id", its.lampWorks);

    const late = await supabase.rpc("issue_tax_invoice", {
      client_po: po.id, tax_invoice: null, known: null, shown: mark, says,
    });

    expect(late.data).toMatchObject({ answer: "changed" });
    expect((await issue(its.owner, po.id, { [po.lines[0]]: 1 }, { language: "en" })).data.answer).toBe("no_english");
    expect((await issue(its.owner, po.id, {})).data.answer).toBe("nothing_on_it");
    expect((await now(po.id)).draft).toMatchObject({ number: null, quantities: {} });
  });
});

describe("what a tax invoice cannot go without", () => {
  const says = {
    name: "Rayong Sample Tools Co., Ltd.", address: "99/1 Sample Road, Bangkok 10000",
    tax_number: "0-0000-00000-00-0", branch: "สาขาที่ 2", payment_days: null, is_vat_registered: true,
  };

  it("is the company's own branch, and the number and branch of a client registered for VAT", async () => {
    const supabase = as(its.owner);
    const { data: client } = await supabase.rpc("save_invoice_client", { client: null, known: null, says });
    const po = (await savePo(its.owner, client.id, "RY-1", lamps)).data.id as string;
    const [line] = await lineIds(po);
    const change = async (changed: object) => {
      const { version } = (await supabase.rpc("invoice_clients")).data.find(
        ({ id }: { id: string }) => id === client.id,
      );

      return (await supabase.rpc("save_invoice_client", {
        client: client.id, known: version, says: { ...says, ...changed },
      })).data.answer;
    };
    const answer = async () => (await issue(its.owner, po, { [line]: 1 })).data.answer;

    for (const blank of [{ tax_number: "" }, { branch: " " }, { address: "", is_vat_registered: false }]) {
      expect(await change(blank)).toBe("saved");
      expect(await answer(), JSON.stringify(blank)).toBe("client_missing");
    }

    expect(await change({ tax_number: "", branch: "", is_vat_registered: false })).toBe("saved");

    const branch = (kept: string) =>
      service.from("org_paper_details").update({ branch: kept }).eq("org_id", its.orgId);

    await branch("");
    expect(await answer()).toBe("company_missing");
    await branch("สำนักงานใหญ่");
    expect(await answer()).toBe("issued");
  });
});

describe("a PO", () => {
  it("is one for a number and a client, also when two people save it at once", async () => {
    const both = await Promise.all([
      savePo(its.owner, its.lampWorks, "SL-2701-003", lamps),
      savePo(its.owner, its.lampWorks, " sl-2701-003", lamps),
    ]);

    expect(answers(both)).toEqual(["already", "saved"]);
    expect(both[0].data.id).toBe(both[1].data.id);
    expect(await lineIds(both[0].data.id)).toHaveLength(3);
    expect((await savePo(its.owner, its.packaging, "SL-2701-003", lamps)).data.answer).toBe("saved");
  });

  it("keeps its figures once it is invoiced, and may still get a name", async () => {
    const { id, version, lines, quantities } = await now();
    const named = lines.map((line: { id: string; name_en: string }) => ({
      ...line, quantity: quantities[line.id].ordered,
    }));
    const save = async (changed: object[], known = version, more = {}) =>
      (await as(its.owner).rpc("save_client_po", {
        client_po: id, known, lines: changed,
        says: { client_id: its.packaging, number: "8800001234", ordered_on: "2027-01-05", vat_rate: 700, ...more },
      })).data.answer;

    expect(await save(named.slice(1))).toBe("invoiced");
    // As many lines as there are, one of them twice and the last of them not.
    expect(await save([named[0], ...named.slice(0, -1)])).toBe("invoiced");
    expect(await save(named.map((line: object) => ({ ...line, unit_price: 1 })))).toBe("invoiced");
    expect(await save(named.map((line: object) => ({ ...line, name_en: "Cutting disc" })))).toBe("saved");
    expect(await save(named)).toBe("changed");
    expect(await save(named, version + 1)).toBe("saved");

    // The file they were made from is the PO too, also straight in the database.
    const file_path = `${its.orgId}/${randomUUID()}.pdf`;

    expect(await save(named, version + 2, { file_path })).toBe("invoiced");
    expect((await service.from("client_pos").update({ file_path }).eq("id", id)).error?.code).toBe("23514");
  });

  it("remembers a checked name by the exact words, for this company alone", async () => {
    const known = async (store = its.owner) =>
      (await as(store).rpc("known_item_names", { names: [cutting[0][1], `${cutting[0][1]} `, "没见过"] })).data;

    expect(await known()).toEqual({
      [cutting[0][1]]: { name_th: cutting[0][2], name_en: cutting[0][3] },
    });
    expect(await known(its.stranger)).toEqual({});
  });
});

describe("the invoices are not for everybody", () => {
  const tables = [
    "org_bank_details", "client_pos", "client_po_lines", "item_names", "tax_invoices", "tax_invoice_lines",
    "invoice_series",
  ];
  const path = () => `${its.orgId}/${randomUUID()}.pdf`;
  const pdf = new Blob(["%PDF-1.4 sample"], { type: "application/pdf" });

  it("another company, an ordinary member and a visitor get no row, answer or file", async () => {
    const kept = path();

    expect((await service.storage.from("client-pos").upload(kept, pdf)).error).toBeNull();
    expect((await as(its.owner).storage.from("client-pos").download(kept)).error).toBeNull();

    for (const [who, client] of [
      ["another company", as(its.stranger)], ["a member", as(its.colleague)], ["a visitor", visitor],
    ] as const) {
      for (const table of tables) {
        const { data } = await client.from(table).select("org_id").eq("org_id", its.orgId);

        expect(data ?? [], `${who} ${table}`).toEqual([]);
      }

      const ask = async (name: string, args: object) => (await client.rpc(name, args)).data;
      const calls = {
        now: await ask("client_po_now", { client_po: its.po }),
        names: await ask("known_item_names", { names: [cutting[0][1]] }),
        clients: await ask("invoice_clients", {}),
        start: await ask("tax_invoice_start", {}),
      };

      expect(JSON.stringify(calls), who).not.toMatch(/88000|Laem|ใบตัด|INV-/);

      for (const { error } of [
        await client.rpc("save_client_po", {
          client_po: null, known: null, lines: poLines(lamps),
          says: { client_id: its.packaging, number: "1", ordered_on: "2027-01-05", vat_rate: 700 },
        }),
        await client.rpc("issue_tax_invoice", {
          client_po: its.po, tax_invoice: null, known: null, shown: "", says: { ...terms, quantities: { [its.lines[0]]: 1 } },
        }),
        await client.rpc("save_invoice_client", { client: its.packaging, known: 1, says: {} }),
      ]) {
        // The stranger is an Administrator, of a company without this client.
        if (error === null) expect(who).toBe("another company");
        else expect(["42501", "23503"], who).toContain(error.code);
      }

      expect((await client.storage.from("client-pos").download(kept)).error, who).not.toBeNull();
      expect((await client.storage.from("client-pos").upload(path(), pdf)).error, who).not.toBeNull();
      await client.storage.from("client-pos").remove([kept]);
    }

    expect((await as(its.owner).storage.from("client-pos").download(kept)).error).toBeNull();
    await service.storage.from("client-pos").remove([kept]);
  });

  it("says nothing of the request a PO belongs to, and a member reads what they read before", async () => {
    const { data } = await savePo(its.owner, its.packaging, "8800009999", lamps, { tender_id: its.tenderId });

    expect((await service.from("client_pos").select("tender_id").eq("id", data.id).single()).data).toEqual({
      tender_id: its.tenderId,
    });
    expect((await as(its.owner).from("client_pos").select("tender_id")).error?.code).toBe("42501");
    expect((await as(its.colleague).from("clients").select("payment_days")).error?.code).toBe("42501");
    expect((await as(its.colleague).from("clients").select("name, address")).data).toHaveLength(3);
  });
});
