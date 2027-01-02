import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { currentUser } from "@/lib/auth/session";
import { listMembers } from "@/lib/org/members";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient } from "@/lib/supabase/session-client";
import { outcomeAudience } from "@/lib/tenders/outcome-news";
import { invoiceOrg, issue, lamps, lineIds, savePo, type InvoiceOrg } from "@/test/invoice-org";
import { bringIn, invoiceOver, pay } from "@/test/money-in";
import { markSent } from "@/test/month";
import { aSupplier, saveBill, sendFile } from "@/test/supplier-bills";

/**
 * What the accountant's role opens, and that the database refuses it all the rest (ADR-0049).
 *
 * A table, a function or a store of files that is added later fails here until it stands in one
 * of these lists.
 */

/** Everything in these is the accountant's to read, in their own Org. */
const opens = {
  tables: [
    "bill_files", "client_po_lines", "client_pos", "import_batches", "import_columns", "imported_invoices", "item_names",
    "missing_number_reasons", "months_sent", "org_bank_details", "payment_files", "payment_lines", "payments", "receipts", "supplier_bills",
    "tax_invoice_lines", "tax_invoices", "tax_rates",
  ],
  functions: [
    "add_bill_file", "add_bill_supplier", "add_payment_file", "add_tax_invoice", "bill_file_waits", "bill_now", "bill_orders",
    "bill_payment_form", "bill_payment_now", "bill_start", "bill_suppliers", "bill_with_number", "bills_paid",
    "cancel_bill", "client_po_file_is_kept", "client_po_now", "import_invoices", "import_months", "import_start",
    "invoice_clients", "invoice_numbers_used", "invoice_org_id", "issue_tax_invoice", "known_item_names",
    "mark_month_sent", "money_in", "money_out", "money_received", "month_end", "month_pack", "next_invoice_number", "offered_receipt_number", "pay_bills",
    "payment_file_is_kept", "payment_form", "payment_now", "picture_is_on_an_invoice", "remove_bill_file",
    "save_bill", "save_client_po", "save_invoice_client", "save_payment", "save_tax_invoice",
    "say_why_missing", "sent_months", "set_bill_file_read", "tax_invoice_start", "undo_bill_payment", "undo_import", "undo_payment",
  ],
};
/** Of these, their own row and no other. */
const ownRow = ["memberships", "users"];
const refused = {
  tables: [
    "chat_calls", "chat_link_codes", "chat_links", "clients", "document_counters", "fx_rates", "group_robots",
    "invite_sends", "invoice_series", "no_supplier_found", "notifications", "org_paper_details", "org_stamps",
    "orgs", "plans", "purchase_lines", "purchase_orders", "quotation_lines", "quotations", "quote_photos",
    "quotes", "receipt_series", "reference_images", "reminder_deliveries", "reminders", "sign_in_attempts", "signatures",
    "signup_requests", "supplier_asks", "suppliers", "tender_files", "tender_item_assignees", "tender_items",
    "tender_reference_counters", "tenders",
  ],
  functions: [
    "ask_supplier", "asks_waiting", "current_org_id", "delete_supplier", "find_or_create_supplier", "i_am_org_admin", "items_i_own", "items_with_quotes",
    "last_quotation_note", "may_change_paper_picture", "paper_picture_is_kept",
    "picture_is_on_an_order", "purchase_order_now", "purchasing_now", "quotation_now", "quote_photo_count",
    "quote_rulings", "remove_item_as_seen", "save_company_details", "save_purchase_order", "save_supplier", "send_purchase_order",
    "send_quotation", "set_accountant", "shares_current_org", "supplier_is_ours", "supplier_last_change",
    "supplier_now", "supplier_standings", "suppliers_for_item", "suppliers_listed", "take_back_ask",
    "tender_item_decisions",
  ],
};
/** They read nothing, or are a trigger's. */
const sayNothing = [
  "health_check", "pin_tender_immutables", "share_a_word", "supplier_key", "touch_updated_at", "words_of",
];

const service = createServiceClient();
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
let its: InvoiceOrg;

beforeAll(async () => {
  its = await invoiceOrg();

  // A row in each table of money in, of money out and of month end.
  const id = await invoiceOver(its, its.lampWorks, 100);
  const path = `${its.orgId}/${randomUUID()}.pdf`;
  const slips = service.storage.from("payment-files");

  await slips.upload(path, new Blob(["%PDF-1.4 sample"], { type: "application/pdf" }));

  const files = [{ kind: "slip", path }];
  const paid = await pay(its.owner, its.lampWorks, [{ id, amount: "107.00" }], { amount: "107.00" }, { files });

  await slips.remove([path]);

  const old = await bringIn(its.owner, [{ client_id: its.lampWorks, number: "INV-2611001", total: "107.00" }]);

  const bill = await saveBill(its.owner, await aSupplier(its.orgId, "Rayong Bolts"), { files: [(await sendFile(its.owner, its.orgId)).id] });

  // Two numbers apart, so that one is missing between them.
  for (const number of ["INV-2610001", "INV-2610003"]) {
    await invoiceOver(its, its.lampWorks, 100, { number, invoiced_on: "2026-10-05" });
  }
  const why = await createSessionClient(its.owner).rpc("say_why_missing", {
    request: randomUUID(), month: "2026-10-01", series: "inv-2610", first: 2, last: 2, why: "Spoilt",
  });
  const sent = await markSent(its.owner, "2026-10-01");

  expect([paid.data, old.data, bill.data, why.data, sent.data]).toMatchObject([
    { answer: "saved" }, { answer: "imported" }, { answer: "saved" }, { answer: "saved" }, { answer: "sent" },
  ]);
});
afterAll(async () => {
  await sql.end();
  await its?.clean();
});

const accountant = () => createSessionClient(its.accountant);
const setRole = async (person: string, is = true, store = its.owner) =>
  createSessionClient(store).rpc("set_accountant", { person, accountant: is });

const called = async (tender: string) =>
  (await service.from("tenders").select("reference").eq("id", tender).single()).data!.reference;

/** Every company's own, so the other tests add to them and take away at any moment. */
const shared = ["fx_rates", "plans"];

/**
 * How many rows of each table somebody signed in can read, asked in the database itself. `there` is
 * how many the shared ones have at that same moment.
 */
async function rowsReadBy(person: string, tables: string[]) {
  return sql.begin("isolation level repeatable read", async (tx) => {
    const found: Record<string, number> = {};
    const there: Record<string, number> = {};

    for (const table of shared) {
      there[table] = (await tx`select count(*)::integer as rows from ${tx(table)}`)[0].rows;
    }
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: person, role: "authenticated" })}, true)`;
    await tx`set local role authenticated`;

    for (const table of tables) {
      found[table] = await tx
        .savepoint(async (each) => (await each`select count(*)::integer as rows from ${each(table)}`)[0].rows)
        .catch((error: { code: string }) => {
          if (error.code === "42501") return 0;
          throw error;
        }) as number;
    }

    return { found, there };
  });
}

describe("everything in the database is decided for the accountant", () => {
  it("every table and view", async () => {
    const found = await sql`
      select relname::text as name from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')`;

    expect(found.map(({ name }) => name).sort()).toEqual([...opens.tables, ...ownRow, ...refused.tables].sort());
  });

  it("every function somebody signed in may call", async () => {
    const found = await sql`
      select distinct proname::text as name from pg_proc
      where pronamespace = 'public'::regnamespace
        and has_function_privilege('authenticated', oid, 'execute')
        and not exists (
          select 1 from pg_depend d where d.objid = pg_proc.oid and d.deptype = 'e'
        )`;

    expect(found.map(({ name }) => name).sort()).toEqual(
      [...opens.functions, ...refused.functions, ...sayNothing].sort(),
    );
  });

  it("every store of files", async () => {
    const found = await sql`select id from storage.buckets order by id`;

    expect(found.map(({ id }) => id)).toEqual(["bill-files", "client-pos", "files", "images", "papers", "payment-files"]);
  });

  it("and every rule of a refused table asks whose Org it is", async () => {
    const found = await sql`
      select tablename, policyname, coalesce(qual, '') || coalesce(with_check, '') as says from pg_policies
      where schemaname = 'public' and permissive = 'PERMISSIVE' and tablename in ${sql(refused.tables)}`;

    for (const { tablename, policyname, says } of found) {
      expect(says, `${tablename} ${policyname}`).toMatch(/current_org_id\(\)/);
    }
  });
});

describe("the accountant", () => {
  it("is refused table by table what the same person read as a member", async () => {
    const tables = [...refused.tables, ...opens.tables, ...ownRow];
    const { data: item } = await service.from("tender_items").select("id").eq("tender_id", its.tenderId).limit(1).single();
    const { data: supplier } = await service.from("suppliers").select("id").eq("org_id", its.orgId).limit(1).single();

    await service.from("supplier_asks").insert({
      org_id: its.orgId, tender_item_id: item!.id, supplier_id: supplier!.id, asked_by_user_id: its.colleagueId,
    }).throwOnError();

    const { found: before } = await rowsReadBy(its.colleagueId, tables);

    for (const table of ["tenders", "tender_items", "quotes", "suppliers", "supplier_asks", "clients", "orgs", "plans", "org_paper_details"]) {
      expect(before[table], table).toBeGreaterThan(0);
    }
    for (const table of opens.tables) expect(before[table], table).toBe(0);

    expect((await setRole(its.colleagueId)).data).toEqual({ answer: "saved" });

    try {
      const { found: after } = await rowsReadBy(its.colleagueId, tables);

      for (const table of refused.tables) expect(after[table], table).toBe(0);
      for (const table of opens.tables) expect(after[table], table).toBeGreaterThan(0);
      expect(after).toMatchObject({ users: 1, memberships: 1 });
    } finally {
      await setRole(its.colleagueId, false);
    }

    const again = await rowsReadBy(its.colleagueId, tables);

    expect(again.found.plans).toBeGreaterThan(0);
    expect(again.found).toEqual({ ...before, ...again.there });
  });

  it("is refused function by function", async () => {
    const { data: item } = await service.from("tender_items").select("id, selected_quote_id").eq("tender_id", its.tenderId).limit(1).single();
    const { data: supplier } = await service.from("suppliers").select("id").eq("org_id", its.orgId).limit(1).single();
    const logo = `${its.orgId}/logo/${randomUUID()}.png`;
    const tender = its.tenderId;
    const order = { tender, purchase_order: null, known: null, shown: "", source: "", terms: {}, lines: [{ item_id: item!.id }] };
    const args: Record<string, object> = {
      ask_supplier: { item: item!.id, supplier: supplier!.id },
      delete_supplier: { supplier: supplier!.id, known: 1 },
      find_or_create_supplier: { supplier_name: "Secret Supplier" },
      items_with_quotes: { items: [item!.id] },
      last_quotation_note: { tender },
      may_change_paper_picture: { path: logo },
      paper_picture_is_kept: { path: logo },
      picture_is_on_an_order: { path: logo },
      purchase_order_now: { purchase_order: randomUUID() },
      purchasing_now: { tender },
      quotation_now: { tender },
      quote_photo_count: { item: item!.id },
      quote_rulings: { tender },
      remove_item_as_seen: { item: item!.id, seen: "" },
      save_company_details: { known: {}, says: { bank_th: "000-0-00000-1" } },
      save_purchase_order: order,
      save_supplier: { supplier: null, known: null, says: { name: "Secret" }, sure: true, in_org: its.orgId },
      send_purchase_order: order,
      send_quotation: { quotation: randomUUID(), shown: "", typed: 1 },
      set_accountant: { person: its.accountantId, accountant: false },
      shares_current_org: { candidate: its.ownerId },
      supplier_is_ours: { supplier: supplier!.id },
      supplier_last_change: { supplier: supplier!.id },
      supplier_now: { supplier: supplier!.id },
      supplier_standings: { supplier: supplier!.id },
      suppliers_for_item: { item: item!.id, typed: "Secret" },
      take_back_ask: { item: item!.id, supplier: supplier!.id },
      tender_item_decisions: { tender },
    };

    await service.from("org_paper_details").update({ logo_path: logo }).eq("org_id", its.orgId);

    for (const name of refused.functions) {
      const { data, error } = await accountant().rpc(name, args[name] ?? {});

      if (error) expect(["42501", "P0002", "P0001"], `${name} ${error.message}`).toContain(error.code);
      // `quotation_now` and the like answer nothing; `send_quotation` has a word for it.
      else expect([null, false, 0, "", "not_found"].includes(data) || (Array.isArray(data) && data.length === 0), `${name} ${JSON.stringify(data)}`).toBe(true);
    }

    // The same questions have an answer.
    const owner = createSessionClient(its.owner);

    expect(JSON.stringify((await owner.rpc("quotation_now", { tender })).data)).toContain("Cutting blade");
    expect((await owner.rpc("tender_item_decisions", { tender })).data.length).toBeGreaterThan(0);
    expect((await owner.rpc("paper_picture_is_kept", { path: logo })).data).toBe(true);
    await service.from("org_paper_details").update({ logo_path: null }).eq("org_id", its.orgId);
  });

  it("is refused file by file, and sees of the pictures only the logo", async () => {
    const pdf = new Blob(["%PDF-1.4 sample"], { type: "application/pdf" });
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const id = randomUUID();
    const no = [
      ["files", `${its.orgId}/tenders/${its.tenderId}/${id}.pdf`, pdf],
      ["images", `${its.orgId}/tenders/${its.tenderId}/${id}.png`, png],
      ["papers", `${its.orgId}/stamp/${id}.png`, png],
      ["papers", `${its.orgId}/signatures/${its.ownerId}/${id}.png`, png],
      ["papers", `${its.orgId}/signatures/${its.accountantId}/${id}.png`, png],
    ] as const;
    const yes = [
      ["papers", `${its.orgId}/logo/${id}.png`, png],
      ["client-pos", `${its.orgId}/${id}.pdf`, pdf],
    ] as const;

    for (const [bucket, path, body] of [...no, ...yes]) {
      expect((await service.storage.from(bucket).upload(path, body)).error, path).toBeNull();
    }

    for (const [bucket, path, body] of no) {
      const store = accountant().storage.from(bucket);

      expect((await store.download(path)).error, path).not.toBeNull();
      expect((await store.upload(path.replace(id, randomUUID()), body)).error, path).not.toBeNull();
      await store.remove([path]);
      expect((await service.storage.from(bucket).info(path)).error, path).toBeNull();
    }
    for (const [bucket, path] of yes) {
      expect((await accountant().storage.from(bucket).download(path)).error, path).toBeNull();
    }

    expect((await accountant().storage.from("papers").upload(`${its.orgId}/logo/${randomUUID()}.png`, png)).error).not.toBeNull();
    for (const [bucket, path] of [...no, ...yes]) await service.storage.from(bucket).remove([path]);
  });

  it("makes an invoice from a PO, and changes their own name and a client's details", async () => {
    const po = (await savePo(its.accountant, its.lampWorks, `SL-${randomUUID().slice(0, 8)}`, lamps)).data;
    const [lamp] = await lineIds(po.id);

    expect((await issue(its.accountant, po.id, { [lamp]: 40 })).data).toMatchObject({ answer: "issued" });
    // A PO of theirs points at no request.
    expect((await savePo(its.accountant, its.lampWorks, "1", lamps, { tender_id: its.tenderId })).error?.code).toBe("42501");

    expect(await currentUser(its.accountant)).toMatchObject({ id: its.accountantId, orgId: its.orgId, isOrgAdmin: false });
    expect((await accountant().from("users").update({ name: "Somsri D." }).eq("id", its.accountantId).select("name")).data).toHaveLength(1);
    expect((await accountant().from("users").update({ name: "x" }).eq("id", its.ownerId).select("name")).data).toEqual([]);
    expect((await accountant().from("users").update({ active_org_id: its.otherOrgId }).eq("id", its.accountantId)).error?.code).toBe("42501");

    const client = (await accountant().rpc("invoice_clients")).data.find(({ id }: { id: string }) => id === its.lampWorks);

    expect((await accountant().rpc("save_invoice_client", {
      client: its.lampWorks, known: client.version, says: { ...client, branch: "สาขา 1" },
    })).data).toMatchObject({ answer: "saved" });
    for (const write of [
      accountant().from("org_paper_details").update({ tax_number: "1" }).eq("org_id", its.orgId).select("org_id"),
      accountant().from("org_bank_details").update({ bank_th: "1" }).eq("org_id", its.orgId).select("org_id"),
    ]) {
      expect((await write).data).toEqual([]);
    }
  });

  it("is not taken for a member of the other organisation they are in", async () => {
    const place = { user_id: its.accountantId, org_id: its.otherOrgId };

    await service.from("memberships").insert(place);

    try {
      expect((await accountant().rpc("current_org_id")).data).toBeNull();
      expect((await accountant().rpc("invoice_org_id")).data).toBe(its.orgId);
      await service.from("users").update({ active_org_id: its.otherOrgId }).eq("id", its.accountantId);
      expect((await accountant().rpc("current_org_id")).data).toBe(its.otherOrgId);
      expect((await accountant().rpc("invoice_org_id")).data).toBeNull();
    } finally {
      await service.from("users").update({ active_org_id: its.orgId }).eq("id", its.accountantId);
      await service.from("memberships").delete().match(place);
    }
  });
});

describe("the role", () => {
  it("is an Administrator's to give, and nobody's to take", async () => {
    for (const store of [its.colleague, its.accountant]) {
      expect((await setRole(its.colleagueId, true, store)).error?.code).toBe("42501");
      expect(
        (await createSessionClient(store).from("memberships").update({ is_accountant: true }).eq("user_id", its.colleagueId)).error?.code,
      ).toBe("42501");
    }

    expect((await setRole(its.colleagueId, true, its.stranger)).data).toEqual({ answer: "not_found" });
    expect((await setRole(its.ownerId)).data).toEqual({ answer: "is_admin" });
    expect(
      (await service.from("memberships").update({ is_accountant: true }).eq("user_id", its.ownerId)).error?.code,
    ).toBe("23514");
  });

  it("waits until their requests and Items are somebody else's, and then keeps new ones away", async () => {
    const person = await its.join("Nid Suk");
    const { data: item } = await service.from("tender_items").select("id").eq("tender_id", its.tenderId).limit(1).single();
    const assigned = { org_id: its.orgId, tender_item_id: item!.id, user_id: person.id };
    const tender = service.from("tenders");

    await service.from("tender_item_assignees").insert(assigned);
    await tender.update({ owner_user_id: person.id }).eq("id", its.otherTenderId);

    expect((await setRole(person.id)).data).toEqual({ answer: "has_work", owned: [await called(its.otherTenderId)], assigned: [await called(its.tenderId)] });
    expect(
      (await service.from("memberships").update({ is_accountant: true }).eq("user_id", person.id)).error?.code,
    ).toBe("23514");

    await tender.update({ owner_user_id: its.ownerId }).eq("id", its.otherTenderId);
    await service.from("tender_item_assignees").delete().match(assigned);
    expect((await setRole(person.id)).data).toEqual({ answer: "saved" });

    expect((await tender.update({ owner_user_id: person.id }).eq("id", its.otherTenderId)).error?.code).toBe("23514");
    expect((await service.from("tender_item_assignees").insert(assigned)).error?.code).toBe("23514");
    expect((await service.from("chat_link_codes").insert({
      code_hash: randomUUID(), user_id: person.id, org_id: its.orgId, expires_at: "2027-01-02",
    })).error?.code).toBe("23514");
  });

  it("never comes with work given at the same moment", async () => {
    const person = await its.join("Ploy Jai");
    const other = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

    try {
      const role = await sql.begin(async (tx) => {
        await tx`update tenders set owner_user_id = ${person.id} where id = ${its.otherTenderId}`;

        // Asked while the request is being given, and answered once it has been.
        const asked = other`update memberships set is_accountant = true where user_id = ${person.id}`.then(
          () => "given",
          (error: { code: string }) => error.code,
        );

        expect(await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, 200, "waits"))])).toBe("waits");

        return { asked };
      });

      expect(await role.asked).toBe("23514");
    } finally {
      await other.end();
      await service.from("tenders").update({ owner_user_id: its.ownerId }).eq("id", its.otherTenderId);
    }
  });

  it("leaves them out of the pickers, and of the news about a price they gave before", async () => {
    const { data: item } = await service.from("tender_items").select("id").eq("tender_id", its.tenderId).limit(1).single();
    const told = async () =>
      (await outcomeAudience({ itemId: item!.id, productName: "x" }, its.orgId))!.toldIds;

    expect(await told()).toEqual([its.colleagueId]);
    expect((await listMembers(its.orgId)).map(({ id }) => id)).not.toContain(its.accountantId);
    await setRole(its.colleagueId);

    try {
      expect(await told()).toEqual([]);
    } finally {
      await setRole(its.colleagueId, false);
    }
  });
});
