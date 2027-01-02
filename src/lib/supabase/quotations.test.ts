import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { quotationOrg, secrets, type QuotationOrg } from "@/test/quotation-org";

/** What the database itself holds a quotation to (ADR-0047), past every screen. */

const service = createServiceClient();
const clientName = "Laem Chabang Packaging";
let its: QuotationOrg;

beforeAll(async () => {
  its = await quotationOrg();
});
afterAll(() => its?.clean());

const begin = (store: SessionCookieStore, tender = its.tenderId, over: object = {}) =>
  createSessionClient(store)
    .from("quotations")
    .insert({ org_id: its.orgId, tender_id: tender, good_until: "2027-02-04", request_client: clientName, ...over })
    .select("id, number, quoted_on, currency, vat")
    .single();

async function now(store: SessionCookieStore) {
  return (await createSessionClient(store).rpc("quotation_now", { tender: its.tenderId })).data;
}

const versionOf = async (id: string) =>
  (await service.from("quotations").select("version").eq("id", id).single()).data!.version;

const send = async (
  store: SessionCookieStore,
  quotation: string,
  over: { shown?: string; typed?: number } = {},
) =>
  (
    await createSessionClient(store).rpc("send_quotation", {
      quotation,
      shown: (await now(its.owner)).mark,
      typed: await versionOf(quotation),
      ...over,
    })
  ).data;

describe("the number on a quotation", () => {
  it("is another one for each of two saved at the same moment", async () => {
    const saved = await Promise.all([begin(its.owner), begin(its.owner, its.otherTenderId)]);

    expect(saved.map(({ error }) => error)).toEqual([null, null]);

    const [one, other] = saved.map(({ data }) => data!);
    const day = `QT${String(one.quoted_on).replaceAll("-", "")}`;

    expect([one.number, other.number].sort()).toEqual([`${day}0001`, `${day}0002`]);
  });

  it("starts again the next day, by the company's clock", async () => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
    // 23:59 and 00:01 in Bangkok, both on the 4th in UTC.
    const at = ["2030-01-04T16:59:00Z", "2030-01-04T16:59:30Z", "2030-01-04T17:01:00Z"];
    const numbers: string[] = [];

    try {
      for (const moment of at) {
        const [{ number }] = await sql`
          select given_number as number from public.next_document_number(${its.orgId}, 'QT', ${moment})`;

        numbers.push(number);
      }
    } finally {
      await sql.end();
    }

    expect(numbers).toEqual(["QT203001040001", "QT203001040002", "QT203001050001"]);
  });
});

describe("a quotation is its Owner's", () => {
  it("and a colleague or another company gets nothing of it", async () => {
    const { data: mine } = await createSessionClient(its.owner).from("quotations").select("id, number");

    expect(mine).toHaveLength(2);

    for (const [who, store] of [["colleague", its.colleague], ["stranger", its.stranger]] as const) {
      const client = createSessionClient(store);

      expect((await client.from("quotations").select("id")).data, who).toEqual([]);
      expect(await now(store), who).toBeNull();
      expect((await begin(store)).error?.code, who).toBe("42501");
      // The same answer, whoever the client is.
      expect(
        (await begin(store, its.tenderId, { request_client: "Another client" })).error?.code,
        who,
      ).toBe("42501");
      expect(await send(store, mine![0].id), who).toBe("not_found");
      expect(
        (await client.from("quotations").update({ note: "x" }).eq("id", mine![0].id).select("id")).data,
        who,
      ).toEqual([]);
      expect(
        (await client.from("quotations").delete().eq("id", mine![0].id).select("id")).data,
        who,
      ).toEqual([]);
      expect(
        (await client.rpc("last_quotation_note", { tender: its.tenderId })).data,
        who,
      ).toBeNull();
    }
  });

  it("and what it is made from names no cost, supplier, note or colleague", async () => {
    const says = JSON.stringify(await now(its.owner));

    expect(says).toContain("Cutting blade, 120 mm");
    for (const secret of secrets) expect(says).not.toContain(secret);
  });

  it("with the company's details an Administrator's, and the pictures nobody else's", async () => {
    const colleague = createSessionClient(its.colleague);
    const owner = createSessionClient(its.owner);
    const details = { org_id: its.orgId, name_en: "Sample Trading Co., Ltd." };
    const picture = `${crypto.randomUUID()}.png`;
    const stamp = { org_id: its.orgId, storage_path: `${its.orgId}/stamp/${picture}` };
    const signature = {
      org_id: its.orgId,
      user_id: its.ownerId,
      storage_path: `${its.orgId}/signatures/${its.ownerId}/${picture}`,
    };

    expect((await colleague.from("org_paper_details").insert(details)).error?.code).toBe("42501");
    expect((await colleague.from("org_stamps").insert(stamp)).error?.code).toBe("42501");
    expect((await colleague.from("signatures").insert(signature)).error?.code).toBe("42501");

    expect((await owner.from("org_paper_details").insert(details)).error).toBeNull();
    expect((await owner.from("org_stamps").insert(stamp)).error).toBeNull();
    expect((await owner.from("signatures").insert(signature)).error).toBeNull();

    expect((await colleague.from("org_paper_details").select("name_en")).data).toHaveLength(1);
    expect((await colleague.from("org_stamps").select("org_id")).data).toEqual([]);
    expect((await colleague.from("signatures").select("org_id")).data).toEqual([]);

    const bytes = new Blob(["picture"], { type: "image/png" });
    const bucket = (store: SessionCookieStore) => createSessionClient(store).storage.from("papers");
    const at = `${its.orgId}/signatures/${its.ownerId}/${crypto.randomUUID()}.png`;
    const logo = `${its.orgId}/logo/${crypto.randomUUID()}.png`;

    expect((await bucket(its.owner).upload(at, bytes)).error).toBeNull();
    expect((await bucket(its.owner).upload(logo, bytes)).error).toBeNull();
    expect((await bucket(its.colleague).download(at)).data).toBeNull();
    expect((await bucket(its.colleague).download(logo)).data).not.toBeNull();
    expect((await bucket(its.stranger).download(logo)).data).toBeNull();
    expect((await bucket(its.colleague).upload(`${its.orgId}/logo/${picture}`, bytes)).error).not.toBeNull();

    await bucket(its.owner).remove([at, logo]);
  });
});

describe("a sent quotation", () => {
  it("is kept as it was sent, and the one after it gets a number of its own", async () => {
    const owner = createSessionClient(its.owner);
    const draft = (await owner.from("quotations").select("id, number").eq("tender_id", its.tenderId).single()).data!;

    // More than the 34,920.00 on it.
    expect(
      (await owner.from("quotations").update({ discount: 34920.01 }).eq("id", draft.id)).error?.code,
    ).toBe("23514");
    const typed = await versionOf(draft.id);

    expect((await owner.from("quotations").update({ discount: 920 }).eq("id", draft.id)).error).toBeNull();

    const submitted = async () =>
      (await service.from("tenders").select("submitted_at").eq("id", its.tenderId).single()).data!
        .submitted_at;

    // Somebody else's page, or an old one.
    expect(await send(its.owner, draft.id, { shown: "another mark" })).toBe("changed");
    expect(await send(its.owner, draft.id, { typed })).toBe("changed");
    expect(await submitted()).toBeNull();

    // A note for one client is not kept, or sent, for another.
    const request = (client_name: string) =>
      service.from("tenders").update({ client_name }).eq("id", its.tenderId);
    const save = { note: "For the first", request_client: clientName };

    expect((await request("Another client")).error).toBeNull();
    expect((await owner.from("quotations").update(save).eq("id", draft.id)).error?.code).toBe("PT409");
    expect(await send(its.owner, draft.id)).toBe("changed");
    expect((await request(clientName)).error).toBeNull();

    expect(await send(its.owner, draft.id)).toBe("sent");

    const firstSubmitted = await submitted();

    expect(firstSubmitted).not.toBeNull();
    expect(await send(its.owner, draft.id)).toBe("already_sent");

    const kept = async () =>
      (
        await service
          .from("quotations")
          .select("*, lines:quotation_lines!quotation_lines_quotation_id_fkey(*)")
          .eq("id", draft.id)
          .single()
      ).data!;
    const before = await kept();

    expect(before.lines).toHaveLength(5);
    expect(before.seller_name).toBe("Mali Chen");
    expect(JSON.stringify(before)).not.toMatch(new RegExp(secrets.join("|")));

    // Through a session, and past it.
    for (const client of [owner, service]) {
      await client.from("quotations").update({ note: "x" }).eq("id", draft.id);
      await client.from("quotations").delete().eq("id", draft.id);
      await client.from("quotation_lines").update({ unit_price: 1 }).eq("quotation_id", draft.id);
      await client.from("quotation_lines").delete().eq("quotation_id", draft.id);
      await client.from("tenders").delete().eq("id", its.tenderId);
    }

    // The request goes on, and the paper does not follow it.
    await service.from("tender_items").update({ selling_price_per_unit: 300 }).eq("tender_id", its.tenderId).eq("ordinal", 1);
    expect(await kept()).toEqual(before);

    const next = (await begin(its.owner)).data!;

    expect(next.number).not.toBe(draft.number);
    expect((await kept()).replaced_by_id).toBeNull();
    expect(await send(its.owner, next.id)).toBe("sent");
    expect(await kept()).toEqual({ ...before, replaced_by_id: next.id });
    expect(await submitted()).toBe(firstSubmitted);
  });
});
