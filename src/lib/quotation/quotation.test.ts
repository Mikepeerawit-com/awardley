import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import { pdfPages } from "@/test/pdf-text";
import { quotationOrg, secrets, type QuotationOrg } from "@/test/quotation-org";

import { loadQuotation } from "./load";
import { quotationPaper } from "./paper";
import {
  changeSentQuotation,
  deleteDraftQuotation,
  saveClientDetails,
  saveQuotation,
  sendQuotation,
} from "./save";

/** A quotation from the request to sent, through what the screen calls. */

const jar = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@/i18n/locale", () => ({ getLocale: async () => "en" }));
vi.mock("next/headers", () => ({
  cookies: async () => jar.current,
  headers: async () => new Headers({ "x-run-instant": "2027-01-05T03:00:00Z" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const at = new Date("2027-01-05T03:00:00Z");
const terms = {
  discount: "920",
  goodUntil: "2027-02-04",
  note: "ส่งภายใน 7 วัน",
  vat: "before",
};
const { changeSentQuotationAction } = await import("@/app/actions/papers");

const clientName = "Laem Chabang Packaging";
let its: QuotationOrg;

beforeAll(async () => {
  its = await quotationOrg();
});
afterAll(() => its?.clean());

const load = (store: SessionCookieStore, quotationId?: string) =>
  loadQuotation({ tenderId: its.tenderId, quotationId, at }, store);

async function download(store: SessionCookieStore, quotationId: string, asked: string) {
  const { GET } = await import("@/app/(app)/tenders/[id]/quotation/[quotationId]/route");

  jar.current = store;

  return GET(new Request(`http://localhost/?${asked}`), {
    params: Promise.resolve({ id: its.tenderId, quotationId }),
  });
}

type View = NonNullable<Awaited<ReturnType<typeof load>>>;

/** What the page beside `view` asks a download with. */
const askedOf = ({ mark, quotation }: View) => `shown=${mark}&version=${quotation!.version}`;

const knownOf = ({ tender, client }: View) => ({ name: tender.clientName, ...client });

function paperOf(view: View) {
  return quotationPaper(view.says, view.terms, {
    number: view.quotation?.number ?? null,
    date: view.date,
    currency: view.tender.currency,
    vatRate: view.vatRate,
  })!;
}

describe("a quotation", () => {
  it("is filled in and has no number until it is saved", async () => {
    const view = (await load(its.owner))!;

    expect(view).toMatchObject({
      quotation: null,
      date: "2027-01-05",
      terms: {
        discount: "0.00",
        goodUntil: "2027-02-04",
        note: "",
        vat: "before",
      },
      leftOff: ["Photo sensor, M18"],
    });
    expect(view.says.seller).toBe("Mali Chen");
    expect(view.says.lines).toHaveLength(5);

    const { count } = await createServiceClient()
      .from("document_counters")
      .select("*", { count: "exact", head: true })
      .eq("org_id", its.orgId);

    expect(count).toBe(0);
  });

  it("goes to the client with its figures, and with no cost, supplier, note or colleague", async () => {
    const client = {
      name: "Laem Chabang Packaging Co., Ltd.",
      address: "99/1 Sample Road, Bangkok 10000",
      taxNumber: "0-0000-00000-00-0",
      branch: "",
    };
    const asked = { tenderId: its.tenderId, known: knownOf((await load(its.owner))!), client };

    expect(await saveClientDetails(asked, its.colleague)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await saveClientDetails(asked, its.owner)).toEqual({ ok: true });

    const first = { tenderId: its.tenderId, draft: null, clientName, terms, at };

    expect(
      await saveQuotation({ ...first, terms: { ...terms, discount: "34,920.01" } }, its.owner),
    ).toEqual({
      ok: false,
      reason: "discount_too_large",
    });

    const saved = await saveQuotation(first, its.owner);

    if (!saved.ok) throw new Error(saved.reason);

    const draft = (await load(its.owner))!;
    const paper = paperOf(draft);

    expect(paper).toMatchObject({
      to: client,
      inWords: "สามหมื่นหกพันสามร้อยแปดสิบบาทถ้วน",
      total: { amount: "36,380.00 บาท" },
      note: terms.note,
    });
    expect(paper.totals.map(({ amount }) => amount)).toEqual([
      "34,920.00",
      "920.00",
      "34,000.00",
      "2,380.00",
    ]);
    expect(paper.lines[2].instead).toBe("Pressure roller, 42 mm");

    // Nor the Item that is left off, which only the screen says.
    const words = JSON.stringify(paper);

    for (const secret of [...secrets, "Photo sensor"]) expect(words).not.toContain(secret);

    for (const store of [its.colleague, its.stranger]) {
      expect(await load(store)).toBeNull();
      expect(await load(store, saved.id)).toBeNull();
      expect(await saveQuotation(first, store)).toEqual({
        ok: false,
        reason: "not_found",
      });

      const answer = await download(store, saved.id, `${askedOf(draft)}&sign=${draft.signMark}`);

      expect(answer.status).toBe(404);
      expect(await answer.text()).not.toContain("%PDF");
    }

    // The file says what the page beside the form says, and nothing beside it.
    const answer = await download(its.owner, saved.id, askedOf(draft));

    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-disposition")).toBe(
      `attachment; filename="${paper.number}.pdf"`,
    );

    const bytes = new Uint8Array(await answer.arrayBuffer());
    const pages = pdfPages(bytes);
    const file = pages.join("\n");

    expect(pages).toHaveLength(1);
    for (const said of [
      paper.number!,
      ...paper.facts.map(({ value }) => value),
      client.name,
      client.address,
      terms.note,
      paper.total.amount,
      `(${paper.inWords})`,
      ...paper.totals.map(({ amount }) => amount),
      ...paper.lines.flatMap(({ name, quantity, unit, price, amount }) => [
        name,
        quantity,
        unit,
        price,
        amount,
      ]),
      "Offered instead: Pressure roller, 42 mm",
    ]) {
      expect(file).toContain(said.normalize("NFKC"));
    }

    const raw = Buffer.from(bytes).toString("latin1");

    for (const secret of [...secrets, "Photo sensor"]) expect(file).not.toContain(secret);
    for (const inside of ["Mali", "Chen", its.orgId, its.ownerId, its.tenderId, saved.id]) {
      expect(raw).not.toContain(inside);
    }

    expect(await sendQuotation({ draft: saved, shown: draft.mark }, its.owner)).toEqual({
      ok: true,
    });
    // The page of the draft, still open elsewhere, where other terms may be on it.
    expect((await download(its.owner, saved.id, askedOf(draft))).status).toBe(409);

    const { data } = await createServiceClient()
      .from("tenders")
      .select("submitted_at")
      .eq("id", its.tenderId)
      .single();

    expect(data?.submitted_at).not.toBeNull();
  });

  it("has its Owner's signature on the file that it was ticked for, and on no other", async () => {
    const service = createServiceClient();
    const path = `${its.orgId}/signatures/${its.ownerId}/${crypto.randomUUID()}.png`;
    const stamp = path.replace(/signatures.*\//, "stamp/");
    const dot =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const put = await service.storage
      .from("papers")
      .upload(path, Buffer.from(dot, "base64"), { contentType: "image/png" });
    const signed = await service
      .from("signatures")
      .insert({ org_id: its.orgId, user_id: its.ownerId, storage_path: path });

    expect([put.error, signed.error]).toEqual([null, null]);

    try {
      const { quotation, signMark } = (await load(its.owner))!;
      const version = `version=${quotation!.version}`;
      const pictureOn = async (sign: string) => {
        const answer = await download(its.owner, quotation!.id, `${version}${sign}`);

        expect(answer.status).toBe(200);

        return Buffer.from(await answer.arrayBuffer()).includes("/Subtype /Image");
      };

      expect(await pictureOn(`&sign=${signMark}`)).toBe(true);
      expect(await pictureOn("")).toBe(false);

      // Since the box was ticked the company got a stamp.
      const stamped = await service
        .from("org_stamps")
        .insert({ org_id: its.orgId, storage_path: stamp });
      const statusOf = async (sign: string) =>
        (await download(its.owner, quotation!.id, `${version}${sign}`)).status;

      expect(stamped.error).toBeNull();
      // It can't be read, so the page offers the signature alone. Only a signed file needs it.
      const unread = (await load(its.owner))!;

      expect(unread.pictures).toMatchObject({ signature: expect.any(String), stamp: null });
      expect(await statusOf("")).toBe(200);
      expect(await statusOf(`&sign=${unread.signMark}`)).toBe(500);

      const putToo = await service.storage
        .from("papers")
        .upload(stamp, Buffer.from(dot, "base64"), { contentType: "image/png" });

      expect(putToo.error).toBeNull();
      expect(await statusOf(`&sign=${unread.signMark}`)).toBe(409);
    } finally {
      await service.from("signatures").delete().eq("storage_path", path);
      await service.from("org_stamps").delete().eq("org_id", its.orgId);
      await service.storage.from("papers").remove([path, stamp]);
    }
  });

  it("is replaced by a new one once that is sent, and says so", async () => {
    const before = (await load(its.owner))!;
    const sent = before.quotation!;
    const wasPaper = paperOf(before);
    const asked = { tenderId: its.tenderId, quotationId: sent.id };
    const named = new FormData();

    for (const [name, value] of Object.entries(asked)) named.set(name, value);

    expect(
      await saveQuotation({ tenderId: its.tenderId, draft: sent, clientName, terms, at }, its.owner),
    ).toEqual({
      ok: false,
      reason: "changed",
    });
    expect(await deleteDraftQuotation({ tenderId: its.tenderId, draft: sent }, its.owner)).toEqual({
      ok: false,
      reason: "changed",
    });
    // To the new one, also from the address of the old.
    jar.current = its.owner;
    await expect(changeSentQuotationAction({}, named)).rejects.toThrow(
      `redirect:/tenders/${its.tenderId}/quotation`,
    );

    const draft = (await load(its.owner))!;

    expect(draft.quotation!.number).not.toBe(sent.number);
    expect(draft.terms).toMatchObject({ discount: "920.00", note: terms.note });
    expect(await load(its.owner, sent.id)).toMatchObject({
      quotation: { replacedBy: null },
      draft: draft.quotation!.number,
    });

    // The same prices, with what another tab had typed before.
    const older = { ...draft, quotation: { ...draft.quotation!, version: 0 } };

    expect((await download(its.owner, draft.quotation!.id, askedOf(draft))).status).toBe(200);
    expect((await download(its.owner, draft.quotation!.id, askedOf(older))).status).toBe(409);

    await sendQuotation({ draft: draft.quotation!, shown: draft.mark }, its.owner);

    const old = (await load(its.owner, sent.id))!;

    expect(old.quotation!.replacedBy).toBe(draft.quotation!.number);
    expect(paperOf(old)).toEqual(wasPaper);
  });

  it("begins with the last note to the same client, and with none to another", async () => {
    const asFor = async (client_name: string) => {
      const { error } = await createServiceClient()
        .from("tenders")
        .update({ client_name })
        .eq("id", its.otherTenderId);

      expect(error).toBeNull();

      return loadQuotation({ tenderId: its.otherTenderId, at }, its.owner);
    };

    const other = await asFor("Another client");

    expect(other).toMatchObject({ terms: { note: "" }, noteIsTheLast: false });
    // From a page that still has the first client, with the note for them.
    expect(
      await saveQuotation(
        { tenderId: its.otherTenderId, draft: null, clientName, terms, at },
        its.owner,
      ),
    ).toEqual({ ok: false, reason: "changed" });
    expect((await asFor("Another client"))!.quotation).toBeNull();
    // Written another way, and the same client, as it is for the client's details.
    expect(await asFor(" laem chabang PACKAGING ")).toMatchObject({
      terms: { note: terms.note },
      noteIsTheLast: true,
    });
  });

  it("is saved and sent only as the page that asks shows it", async () => {
    const asked = { tenderId: its.otherTenderId, at };
    const open = async () => (await loadQuotation(asked, its.owner))!;
    const mine = { ...terms, discount: "0" };
    const { clientName } = (await open()).tender;
    const first = await saveQuotation({ ...asked, draft: null, clientName, terms: mine }, its.owner);

    if (!first.ok) throw new Error(first.reason);

    const page = await open();
    const other = { ...mine, note: "From another tab" };

    expect(await saveQuotation({ ...asked, draft: first, clientName, terms: other }, its.owner)).toMatchObject({
      ok: true,
    });

    expect(await saveQuotation({ ...asked, draft: first, clientName, terms: mine }, its.owner)).toEqual({
      ok: false,
      reason: "changed",
    });
    expect(await deleteDraftQuotation({ ...asked, draft: first }, its.owner)).toEqual({
      ok: false,
      reason: "changed",
    });
    expect((await open()).terms.note).toBe(other.note);
    expect(await sendQuotation({ draft: first, shown: page.mark }, its.owner)).toEqual({
      ok: false,
      reason: "changed",
    });
  });

  it("opens without its note once the request is for another client, and says whose it was", async () => {
    const service = createServiceClient();
    const open = async () => (await loadQuotation({ tenderId: its.otherTenderId, at }, its.owner))!;
    const request = async (id: string, client_name: string) => {
      const { error } = await service.from("tenders").update({ client_name }).eq("id", id);

      expect(error).toBeNull();
    };
    const { tender } = await open();

    await request(its.otherTenderId, "Another client");
    expect(await open()).toMatchObject({
      terms: { note: "" },
      noteIsTheLast: false,
      noteOfAnother: { clientName: tender.clientName.trim(), note: "From another tab" },
    });
    await request(its.otherTenderId, tender.clientName);
    expect(await open()).toMatchObject({
      terms: { note: "From another tab" },
      noteOfAnother: null,
    });

    // Nor does a new one that is made from what was sent to the first.
    const sent = (await load(its.owner))!;
    const asked = { tenderId: its.tenderId, quotationId: sent.quotation!.id, at };

    expect(sent.terms.note).toBe(terms.note);
    await request(its.tenderId, "Another client");
    expect(await changeSentQuotation(asked, its.owner)).toMatchObject({ ok: true });

    const draft = (await load(its.owner))!;

    expect(draft.terms).toMatchObject({ discount: "920.00", note: "" });

    // That one has no note, and the first client's last is not on it until it is saved for them.
    await request(its.tenderId, clientName);

    const unsaved = (await load(its.owner))!;

    expect(unsaved).toMatchObject({ terms: { note: terms.note }, noteOfAnother: null });
    expect((await download(its.owner, draft.quotation!.id, askedOf(unsaved))).status).toBe(409);
    expect(
      await deleteDraftQuotation({ tenderId: its.tenderId, draft: draft.quotation }, its.owner),
    ).toMatchObject({ ok: true });

    // And no file of a draft is made with its note gone.
    expect(await changeSentQuotation(asked, its.owner)).toMatchObject({ ok: true });
    await request(its.tenderId, "Another client");

    const held = (await load(its.owner))!;

    expect((await download(its.owner, held.quotation!.id, askedOf(held))).status).toBe(409);
    expect(
      await deleteDraftQuotation({ tenderId: its.tenderId, draft: held.quotation }, its.owner),
    ).toMatchObject({ ok: true });
    await request(its.tenderId, clientName);
  });

  it("is not made without a logo that could not be read", async () => {
    const service = createServiceClient();
    const logo = `${its.orgId}/logo/${crypto.randomUUID()}.png`;
    const details = await service
      .from("org_paper_details")
      .insert({ org_id: its.orgId, logo_path: logo });
    const sent = (await load(its.owner))!.quotation!;
    const asked = { tenderId: its.tenderId, quotationId: sent.id, at };

    expect(await changeSentQuotation(asked, its.owner)).toMatchObject({ ok: true });

    const view = (await load(its.owner))!;
    const answer = await download(its.owner, view.quotation!.id, askedOf(view));

    expect(details.error).toBeNull();
    expect(answer.status).toBe(500);
  });

  it("keeps a client's details only for the client that was on the page", async () => {
    const view = (await load(its.owner))!;
    const change = (known: ReturnType<typeof knownOf>, address: string) =>
      saveClientDetails(
        { tenderId: its.tenderId, known, client: { ...view.says.client, address } },
        its.owner,
      );
    const changed = { ok: false, reason: "changed" };

    expect(await change(knownOf(view), "First")).toEqual({ ok: true });
    // The same page again, which has not seen that.
    expect(await change(knownOf(view), "Second")).toEqual(changed);

    const seen = knownOf((await load(its.owner))!);
    const renamed = await createServiceClient()
      .from("tenders")
      .update({ client_name: "Another client" })
      .eq("id", its.tenderId);

    expect(renamed.error).toBeNull();
    expect(await change(seen, "Third")).toEqual(changed);
    expect(await change({ name: "A third client", id: null, version: null }, "Third")).toEqual(
      changed,
    );

    const { data } = await createServiceClient()
      .from("clients")
      .select("address")
      .eq("org_id", its.orgId);

    expect(data).toEqual([{ address: "First" }]);
  });

  it("begins with no note of a draft, of a colleague's, or from before the client was changed", async () => {
    const note = async (tender: string) =>
      (await createSessionClient(its.owner).rpc("last_quotation_note", { tender })).data;
    const request = async (values: object) => {
      const { error } = await createServiceClient()
        .from("tenders")
        .update(values)
        .eq("id", its.tenderId);

      expect(error).toBeNull();
    };

    // That request is for another client by now, and what was sent on it was not.
    expect(await note(its.tenderId)).toBeNull();
    // The draft on this one has a note too, and was never sent.
    expect(await note(its.otherTenderId)).toBe(terms.note);

    await request({ owner_user_id: its.colleagueId, client_name: clientName });
    expect(await note(its.otherTenderId)).toBeNull();

    // The colleague goes on with the draft that is there, sends it, and hands the request back.
    const left = (await load(its.colleague))!.quotation!;
    const made = await saveQuotation(
      {
        tenderId: its.tenderId,
        at,
        draft: left,
        clientName,
        terms: { ...terms, note: "A colleague's" },
      },
      its.colleague,
    );

    if (!made.ok) throw new Error(made.reason);

    const shown = (await load(its.colleague))!.mark;

    expect(await sendQuotation({ draft: made, shown }, its.colleague)).toEqual({ ok: true });
    await request({ owner_user_id: its.ownerId });
    expect(await note(its.otherTenderId)).toBe(terms.note);
  });
});
