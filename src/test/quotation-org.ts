import postgres from "postgres";

import { signIn } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore, type SessionCookieStore } from "@/lib/supabase/session-client";

/**
 * The made-up company, client request and people the quotation is tried with, straight in the
 * local database. Every cost, supplier and note on it is a word or a figure that is easy to
 * look for in what the client gets.
 */

export const secrets = ["Secret Supplier", "Secret note", "111.11", "Secret colleague"];

const password = "correct-horse-battery-staple";

const items = [
  ["Cutting blade, 120 mm", 20, "piece", 260, null],
  ["Rubber drive belt, 50 mm", 12, "piece", 560, null],
  ["Pressure roller, 40 mm", 8, "piece", 1050, "Pressure roller, 42 mm"],
  ["Tape head spring set", 30, "set", 140, null],
  ["Gear motor, 90 W, 220 V", 2, "piece", 5200, null],
  ["Photo sensor, M18", 6, "piece", null, null],
] as const;

export type QuotationOrg = {
  orgId: string;
  tenderId: string;
  otherTenderId: string;
  owner: SessionCookieStore;
  ownerId: string;
  colleague: SessionCookieStore;
  colleagueId: string;
  stranger: SessionCookieStore;
  otherOrgId: string;
  /** One more member of the company, signed in. */
  join: (name: string) => Promise<{ id: string; store: SessionCookieStore }>;
  clean: () => Promise<void>;
};

/** T-1012 and a second request, Mali Chen who owns both, a colleague, and another company. */
export async function quotationOrg(): Promise<QuotationOrg> {
  const service = createServiceClient();
  const run = crypto.randomUUID().slice(0, 8);
  const userIds: string[] = [];

  async function row(table: string, values: object): Promise<string> {
    const { data, error } = await service.from(table).insert(values).select("id").single();

    if (error) throw error;

    return data.id as string;
  }

  async function person(org: string, name: string, admin: boolean) {
    const email = `${name.replace(/\W/g, "-").toLowerCase()}-${run}@example.test`;
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (error) throw error;

    userIds.push(data.user.id);
    await row("users", { id: data.user.id, active_org_id: org, name, email });
    await row("memberships", { user_id: data.user.id, org_id: org });
    if (admin) await makeAdministrator(data.user.id);

    const store = memoryCookieStore();
    const entered = await signIn({ email, password }, store);

    if (!entered.ok) throw new Error(`${name} could not sign in`);

    return { id: data.user.id, store };
  }

  const orgId = await row("orgs", { name: `Sample Trading ${run}`, plan_id: "paid" });
  const otherOrgId = await row("orgs", { name: `Another Sample ${run}`, plan_id: "paid" });
  const [owner, colleague, stranger] = await Promise.all([
    person(orgId, "Mali Chen", true),
    person(orgId, "Secret colleague", false),
    person(otherOrgId, "Somebody Else", true),
  ]);

  async function request(reference: string, title: string) {
    return row("tenders", {
      org_id: orgId,
      reference,
      client_name: "Laem Chabang Packaging",
      title,
      date_received: "2026-12-20",
      internal_quote_deadline: "2027-01-04",
      client_submission_deadline: "2027-01-06",
      owner_user_id: owner.id,
    });
  }

  const tenderId = await request("T-1012", "Carton sealer spare parts");
  const otherTenderId = await request("T-1013", "More spare parts");
  const supplierId = await row("suppliers", { org_id: orgId, name: "Secret Supplier" });

  for (const [ordinal, [name, quantity, unit, price, instead]] of items.entries()) {
    const itemId = await row("tender_items", {
      org_id: orgId, tender_id: tenderId, ordinal: ordinal + 1, product_name: name, quantity, unit,
    });
    const quoteId = await row("quotes", {
      org_id: orgId, tender_item_id: itemId, supplier_id: supplierId,
      created_by_user_id: colleague.id, unit_price: 111.11, currency: "THB", quoted_unit: unit,
      fx_rate_mid: 1, fx_rate_applied: 1, fx_rate_as_of: "2027-01-01",
      match_type: instead === null ? "exact" : "alternative", alternative_product_name: instead,
      detail_notes: "Secret note", quoted_at: "2027-01-01",
    });
    const { error } = await service
      .from("tender_items")
      .update({
        selected_quote_id: quoteId, landed_cost_per_unit: 111.11, selling_price_per_unit: price,
      })
      .eq("id", itemId);

    if (error) throw error;
  }

  return {
    orgId, tenderId, otherTenderId,
    owner: owner.store, ownerId: owner.id,
    colleague: colleague.store, colleagueId: colleague.id,
    stranger: stranger.store, otherOrgId,
    join: (name) => person(orgId, name, false),
    clean: () => clean([orgId, otherOrgId], userIds),
  };
}

/** By hand in the database, as README §6 has it: only signing up makes one in the app. */
async function makeAdministrator(userId: string) {
  const sql = postgres(process.env.SUPABASE_DB_URL!, {
    max: 1,
    onnotice: () => {},
  });

  try {
    await sql`update memberships set is_org_admin = true where user_id = ${userId}`;
  } finally {
    await sql.end();
  }
}

const papers = [
  "months_sent", "missing_number_reasons",
  "receipts", "receipt_series", "payment_files", "payment_lines", "payments", "imported_invoices",
  "import_batches", "import_columns", "bill_files", "supplier_bills",
  "tax_invoice_lines", "tax_invoices", "client_po_lines", "client_pos", "item_names",
  "invoice_series", "org_bank_details",
  "purchase_lines", "purchase_orders",
  "quotation_lines", "quotations", "document_counters", "clients", "signatures", "org_stamps",
  "org_paper_details",
];

/** Nothing in the app can remove a sent quotation, so what a test sent is removed past it. */
export async function clearPapers(orgs: string[]) {
  await remove(orgs, papers, []);
}

async function clean(orgs: string[], userIds: string[]) {
  await remove(
    orgs,
    [
      ...papers, "supplier_asks", "no_supplier_found", "tender_item_assignees", "quotes", "tender_items",
      "suppliers", "tenders", "memberships",
    ],
    userIds,
  );

  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

  try {
    await sql`delete from orgs where id in ${sql(orgs)}`;
  } finally {
    await sql.end();
  }

  const { auth } = createServiceClient();

  await Promise.all(userIds.map((id) => auth.admin.deleteUser(id)));
}

async function remove(orgs: string[], tables: string[], userIds: string[]) {
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });

  try {
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      for (const table of tables) {
        await tx`delete from ${tx(table)} where org_id in ${tx(orgs)}`;
      }
      if (userIds.length > 0) await tx`delete from users where id in ${tx(userIds)}`;
    });
  } finally {
    await sql.end();
  }
}
