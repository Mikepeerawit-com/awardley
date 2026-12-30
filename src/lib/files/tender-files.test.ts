import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { cleanFileName, fileKind, filesBucket, maxFileBytes } from "@/lib/files/files";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { createStorageClient } from "@/lib/supabase/storage-client";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";
import { createTender } from "@/lib/tenders/tenders";

import {
  listTenderFiles,
  recordTenderFiles,
  removeTenderFile,
  signTenderFileUploads,
} from "./tender-files";

/**
 * Files on a Tender, against the real local Postgres and Storage.
 *
 * Who may do what is tested independently in the app, the database and Storage.
 */

const browser = vi.hoisted(() => ({ store: null as unknown, locale: "en" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    ...(browser.store as SessionCookieStore),
    get: (name: string) => (name === "NEXT_LOCALE" ? { name, value: browser.locale } : undefined),
  }),
  headers: async () => new Headers(),
}));

const { GET } = await import("@/app/(app)/tenders/[id]/files/[fileId]/route");

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);
const service = createServiceClient();
const planId = `plan-${run}-files`;

const people = {
  owner: { id: "", email: `files-owner-${run}@example.test` },
  mate: { id: "", email: `files-mate-${run}@example.test` },
  admin: { id: "", email: `files-admin-${run}@example.test` },
  disabled: { id: "", email: `files-disabled-${run}@example.test` },
  outsider: { id: "", email: `files-outsider-${run}@example.test` },
};
type Person = keyof typeof people;

const stores = {} as Record<Person, SessionCookieStore>;
const signedOut = () => memoryCookieStore();

let orgId = "";
let otherOrgId = "";
let tenderId = "";
let secondTenderId = "";
let otherTenderId = "";

async function createOrg(name: string): Promise<string> {
  const { data, error } = await service
    .from("orgs")
    .insert({ name, plan_id: planId })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

async function join(who: Person, org: string, isOrgAdmin = false) {
  const person = people[who];
  const { data, error } = await service.auth.admin.createUser({
    email: person.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  person.id = data.user.id;

  const profile = await service
    .from("users")
    .insert({ id: person.id, active_org_id: org, name: `Name of ${who}`, email: person.email });
  const membership = await service
    .from("memberships")
    .insert({ user_id: person.id, org_id: org, is_org_admin: isOrgAdmin });

  if (profile.error ?? membership.error) throw profile.error ?? membership.error;

  stores[who] = memoryCookieStore();

  const result = await signIn({ email: person.email, password }, stores[who]);

  if (!result.ok) throw new Error(`could not sign in as ${who}`);
}

async function aTender(who: Person): Promise<string> {
  const result = await createTender(
    {
      clientName: "Blue Heron Clinic",
      title: "Ward supplies",
      dateReceived: "2026-08-01",
      internalQuoteDeadline: "2026-08-20",
      clientSubmissionDeadline: "2026-08-28",
      expectedDecisionDate: null,
      ownerUserId: people[who].id,
      notes: null,
      items: [{ productName: "Gauze", description: null, quantity: 5, unit: "box" }],
    },
    stores[who],
  );

  if (!result.ok) throw new Error(`could not create a Tender: ${result.reason}`);

  return result.tenderId;
}

const pdf = "application/pdf";
const bytes = (size = 64) => new Uint8Array(size).fill(37);

/** Sign and upload, as the browser does: the token and no session. */
async function landed(
  name: string,
  who: Person,
  {
    to = tenderId,
    type = fileKind(name)!.contentType,
    body = bytes(),
  }: { to?: string; type?: string; body?: Uint8Array<ArrayBuffer> } = {},
): Promise<string> {
  const signed = await signTenderFileUploads(
    { tenderId: to, files: [{ name, byteSize: body.length, reportedType: "" }] },
    stores[who],
  );

  if (!signed.ok) throw new Error(`could not sign: ${signed.reason}`);

  const [{ storagePath, token }] = signed.uploads;
  const { error } = await createStorageClient()
    .storage.from(filesBucket)
    .uploadToSignedUrl(storagePath, token, new Blob([body], { type }));

  if (error) throw error;

  return storagePath;
}

/** A file somebody added, all the way through. */
async function added(name: string, who: Person): Promise<{ id: string; path: string }> {
  const path = await landed(name, who);
  const result = await recordTenderFiles(
    { tenderId, files: [{ storagePath: path, name }] },
    stores[who],
  );

  if (!result.ok) throw new Error(`could not record: ${result.reason}`);

  const { data } = await service
    .from("tender_files")
    .select("id")
    .eq("storage_path", path)
    .single();

  return { id: data!.id, path };
}

async function stored(path: string): Promise<boolean> {
  return (await service.storage.from(filesBucket).exists(path)).data;
}

async function listed(id: string): Promise<boolean> {
  return (await service.from("tender_files").select("id").eq("id", id)).data?.length === 1;
}

function open(id: string, store: SessionCookieStore, { of = tenderId, locale = "en" } = {}) {
  browser.store = store;
  browser.locale = locale;

  return GET(new Request(`http://localhost/tenders/${of}/files/${id}`), {
    params: Promise.resolve({ id: of, fileId: id }),
  });
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    org_id: orgId,
    tender_id: tenderId,
    storage_path: `${orgId}/tenders/${tenderId}/${crypto.randomUUID()}.pdf`,
    file_name: "plan.pdf",
    content_type: pdf,
    byte_size: 10,
    uploaded_by_user_id: people.owner.id,
    ...overrides,
  };
}

const session = (who: Person): SupabaseClient => createSessionClient(stores[who]);

beforeAll(async () => {
  const { error } = await service.from("plans").insert({
    id: planId,
    open_tender_cap: null,
    membership_cap: null,
    // One picture a Tender, so that files counted as pictures would be refused below.
    photos_per_item_cap: 1,
    money_layer: false,
  });

  if (error) throw error;

  orgId = await createOrg(`Files ${run}`);
  otherOrgId = await createOrg(`Files other ${run}`);
  await join("owner", orgId);
  await join("mate", orgId);
  await join("admin", orgId, true);
  await join("disabled", orgId);
  await join("outsider", otherOrgId);

  tenderId = await aTender("owner");
  secondTenderId = await aTender("owner");
  otherTenderId = await aTender("outsider");

  // Disabled after signing in: the session is still good, and must buy nothing.
  const { error: disabling } = await service
    .from("memberships")
    .update({ disabled_at: "2026-08-02T00:00:00Z" })
    .eq("user_id", people.disabled.id);

  if (disabling) throw disabling;
});

afterAll(async () => {
  for (const [org, tender] of [
    [orgId, tenderId],
    [orgId, secondTenderId],
    [otherOrgId, otherTenderId],
  ]) {
    const folder = `${org}/tenders/${tender}`;
    const { data } = await service.storage.from(filesBucket).list(folder);

    await service.from("tenders").delete().eq("id", tender);

    if (data?.length) {
      await service.storage.from(filesBucket).remove(data.map(({ name }) => `${folder}/${name}`));
    }
  }

  const ids = Object.values(people).map(({ id }) => id).filter(Boolean);

  await service.from("users").delete().in("id", ids);

  for (const id of ids) await service.auth.admin.deleteUser(id);

  await service.from("orgs").delete().in("id", [orgId, otherOrgId].filter(Boolean));
  await service.from("plans").delete().eq("id", planId);
});

describe("a file added to a Tender", () => {
  it("is shown to a colleague with its name, its size, who added it and when", async () => {
    const { id } = await added("Ward list.pdf", "mate");
    const file = (await listTenderFiles(tenderId, people.admin.id, stores.admin))!.find(
      (one) => one.id === id,
    );

    expect(file).toEqual({
      id,
      name: "Ward list.pdf",
      byteSize: 64,
      uploadedAt: expect.any(String),
      uploadedByName: "Name of mate",
      mayRemove: false,
    });
  });

  it("reaches both the Owner's screen and everybody else's", async () => {
    const { id } = await added("Both screens.pdf", "owner");
    const owners = await loadTenderScreen(tenderId, { id: people.owner.id, orgId }, stores.owner);
    const mates = await loadTenderScreen(tenderId, { id: people.mate.id, orgId }, stores.mate);

    expect([owners.screen, mates.screen]).toEqual(["comparison", "sourcing"]);
    expect(owners.files?.find((file) => file.id === id)?.mayRemove).toBe(true);
    expect(mates.files?.find((file) => file.id === id)?.mayRemove).toBe(false);
  });

  it("never lends its name to the stored path", async () => {
    const { path } = await added("Confidential plan.docx", "owner");

    expect(path).toMatch(new RegExp(`^${orgId}/tenders/${tenderId}/[0-9a-f-]{36}\\.docx$`));
  });

  it("cannot be recorded a second time, and the attempt costs it nothing", async () => {
    const { id, path } = await added("Once.pdf", "owner");
    const again = { tenderId, files: [{ storagePath: path, name: "Twice.pdf" }] };

    expect(await recordTenderFiles(again, stores.owner)).toEqual({ ok: false, reason: "failed" });
    // And refused for a different reason, by the path that tidies up after itself.
    expect(
      await recordTenderFiles(
        { tenderId, files: [{ storagePath: path, name: "Twice.docx" }] },
        stores.owner,
      ),
    ).toEqual({ ok: false, reason: "wrong_type" });
    expect(await stored(path)).toBe(true);
    expect(await listed(id)).toBe(true);
  });
});

describe("opening a file", () => {
  it("sends a PDF to a short link on Storage's address, to be read there", async () => {
    const { id } = await added("Read me.pdf", "owner");
    const answer = await open(id, stores.mate);
    const link = new URL(answer.headers.get("location")!);

    expect(answer.status).toBe(303);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(link.origin).toBe(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin);

    const token = JSON.parse(
      Buffer.from(link.searchParams.get("token")!.split(".")[1], "base64url").toString(),
    );

    expect(token.exp - token.iat).toBe(60);

    const file = await fetch(link);

    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe(pdf);
    expect(file.headers.get("content-disposition") ?? "").not.toContain("attachment");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes());
  });

  it.each(["产品清单 A&B #1 100%.xlsx", 'Terms "final".doc', "Letter.docx", "Old.xls"])(
    "downloads %s under its own name",
    async (name) => {
      const { id } = await added(name, "owner");
      const answer = await open(id, stores.mate);
      const file = await fetch(answer.headers.get("location")!);
      const disposition = file.headers.get("content-disposition")!;

      await file.arrayBuffer();
      expect(file.status).toBe(200);
      expect(disposition).toMatch(/^attachment/);
      expect(decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(disposition)![1])).toBe(name);
    },
  );

  it("refuses everybody else with one plain sentence, in their language", async () => {
    const { id } = await added("Private.pdf", "owner");

    for (const store of [stores.outsider, stores.disabled, signedOut()]) {
      const answer = await open(id, store);

      expect(answer.status).toBe(404);
      expect(answer.headers.get("location")).toBeNull();
      expect(await answer.text()).toBe("This file cannot be opened. Go back and refresh the page.");
    }

    expect(await (await open(id, signedOut(), { locale: "zh-Hans" })).text()).toBe(
      "无法打开此文件，请返回并刷新页面。",
    );
  });

  it("answers only at the address of its own Tender", async () => {
    const { id } = await added("Here.pdf", "owner");

    expect((await open(id, stores.owner, { of: secondTenderId })).status).toBe(404);
    expect((await open("not-an-id", stores.owner)).status).toBe(404);
  });
});

describe("a file that is not one we take", () => {
  it.each([
    ["wrong_type", { name: "photo.jpg", byteSize: 10, reportedType: "" }],
    ["wrong_type", { name: "macros.xlsm", byteSize: 10, reportedType: "" }],
    ["wrong_type", { name: "pdf", byteSize: 10, reportedType: "" }],
    ["wrong_type", { name: "invoice.pdf.exe", byteSize: 10, reportedType: "" }],
    ["too_large", { name: "big.pdf", byteSize: maxFileBytes + 1, reportedType: "" }],
    ["wrong_type", { name: "picture.pdf", byteSize: 10, reportedType: "image/jpeg" }],
    ["wrong_type", { name: "words.pdf", byteSize: 10, reportedType: "application/msword" }],
    ["empty", { name: "nothing.pdf", byteSize: 0, reportedType: "" }],
  ] as const)("is refused as %s before any link is given: %o", async (reason, file) => {
    // Beside one that is fine, because a batch is one act.
    expect(
      await signTenderFileUploads(
        { tenderId, files: [{ name: "fine.pdf", byteSize: 10, reportedType: "" }, file] },
        stores.owner,
      ),
    ).toEqual({ ok: false, reason });
  });

  it("takes exactly 20 MB, and no more than ten at once", async () => {
    const full = { name: "FULL.PDF", byteSize: maxFileBytes, reportedType: "" };

    expect((await signTenderFileUploads({ tenderId, files: [full] }, stores.owner)).ok).toBe(true);
    expect(
      await signTenderFileUploads({ tenderId, files: Array(11).fill(full) }, stores.owner),
    ).toEqual({ ok: false, reason: "too_many" });
  });

  it("is refused by the bucket itself, whatever was said when the link was given", async () => {
    await expect(landed("lie.pdf", "owner", { type: "image/jpeg" })).rejects.toThrow(/mime/i);

    const signed = await signTenderFileUploads(
      { tenderId, files: [{ name: "small.pdf", byteSize: 1, reportedType: "" }] },
      stores.owner,
    );

    if (!signed.ok) throw new Error(signed.reason);

    const [{ storagePath, token }] = signed.uploads;
    const { error } = await createStorageClient()
      .storage.from(filesBucket)
      .uploadToSignedUrl(storagePath, token, new Blob([bytes(maxFileBytes + 1)], { type: pdf }));

    expect(error?.message).toMatch(/size/i);
    expect(await stored(storagePath)).toBe(false);
  });

  it("is refused when what landed is another type than its name, and is not kept", async () => {
    const path = await landed("really.pdf", "owner", { type: "application/msword" });

    expect(
      await recordTenderFiles(
        { tenderId, files: [{ storagePath: path, name: "really.pdf" }] },
        stores.owner,
      ),
    ).toEqual({ ok: false, reason: "wrong_type" });
    expect(await stored(path)).toBe(false);
  });

  it("is refused when nothing landed, or when it landed on another Tender", async () => {
    const folder = `${orgId}/tenders/${tenderId}`;
    const elsewhere = await landed("there.pdf", "owner", { to: secondTenderId });

    expect(
      await recordTenderFiles(
        { tenderId, files: [{ storagePath: `${folder}/${crypto.randomUUID()}.pdf`, name: "a.pdf" }] },
        stores.owner,
      ),
    ).toEqual({ ok: false, reason: "not_uploaded" });

    for (const storagePath of [elsewhere, `${folder}/../${secondTenderId}/x.pdf`]) {
      expect(
        await recordTenderFiles({ tenderId, files: [{ storagePath, name: "a.pdf" }] }, stores.owner),
      ).toEqual({ ok: false, reason: "not_found" });
    }

    expect(await stored(elsewhere)).toBe(false);
  });

  it("keeps nothing of a batch that is too many, except what is listed or a colleague's", async () => {
    const { path: kept } = await added("Kept.pdf", "mate");
    const theirs = await landed("Theirs.pdf", "owner");
    const mine = await landed("Mine.pdf", "mate");
    const files = [kept, theirs, ...Array(9).fill(mine)].map((storagePath) => ({
      storagePath,
      name: "a.pdf",
    }));

    expect(await recordTenderFiles({ tenderId, files }, stores.mate)).toEqual({
      ok: false,
      reason: "too_many",
    });
    expect(await Promise.all([kept, theirs, mine].map(stored))).toEqual([true, true, false]);
  });
});

describe("removing a file", () => {
  it.each(["mate", "owner"] as const)("works for whoever added it or owns the Tender: %s", async (who) => {
    const { id, path } = await added("Going.pdf", "mate");

    expect(await removeTenderFile(id, stores[who])).toEqual({ ok: true });
    expect(await listed(id)).toBe(false);
    expect(await stored(path)).toBe(false);
  });

  it("is refused to a colleague who is neither, an Org Admin included", async () => {
    const { id, path } = await added("Staying.pdf", "owner");

    for (const who of ["mate", "admin"] as const) {
      expect(await removeTenderFile(id, stores[who])).toEqual({ ok: false, reason: "not_yours" });
      // The database and Storage, each on its own.
      await session(who).from("tender_files").delete().eq("id", id);
      await session(who).storage.from(filesBucket).remove([path]);
    }

    expect(await listed(id)).toBe(true);
    expect(await stored(path)).toBe(true);
  });

  /** Answer the first removal at this address in the server's place, and pass on the rest. */
  function failingOnce(path: string, answer: () => Response) {
    const real = globalThis.fetch;
    let failed = false;

    return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = input instanceof Request ? input.url : String(input);

      if (!failed && init?.method === "DELETE" && url.includes(path)) {
        failed = true;

        return Promise.resolve(answer());
      }

      return real(input, init);
    });
  }

  const broken = () => Response.json({ message: "no" }, { status: 500 });

  it.each([
    ["Storage refuses", "/storage/v1/object/files", broken, true],
    ["Storage removes nothing and says nothing", "/storage/v1/object/files", () => Response.json([]), true],
    ["the bytes went and the row did not", "/rest/v1/tender_files", broken, false],
  ])("can be asked again when %s", async (_what, address, answer, bytesLeft) => {
    const { id, path } = await added("Again.pdf", "mate");
    const fetching = failingOnce(address, answer);

    try {
      // The Tender's Owner on a colleague's file: the longer of the two ways in.
      expect(await removeTenderFile(id, stores.owner)).toEqual({ ok: false, reason: "not_removed" });
      expect(await stored(path)).toBe(bytesLeft);
      expect(
        (await listTenderFiles(tenderId, people.owner.id, stores.owner))?.find(
          (file) => file.id === id,
        ),
      ).toMatchObject({ mayRemove: true });

      expect(await removeTenderFile(id, stores.owner)).toEqual({ ok: true });
    } finally {
      fetching.mockRestore();
    }

    expect(await listed(id)).toBe(false);
    expect(await stored(path)).toBe(false);
  });

  it("cannot be started or finished by a colleague, in the app or in the database", async () => {
    const { id, path } = await added("Unmarked.pdf", "owner");
    const mark = (who: Person) =>
      session(who).from("tender_files").update({ being_removed: true }).eq("id", id).select("id");

    expect((await mark("mate")).data).toEqual([]);
    expect((await mark("owner")).data).toHaveLength(1);

    // Started by the Owner, and still not a colleague's to take.
    await session("mate").storage.from(filesBucket).remove([path]);
    expect(await stored(path)).toBe(true);
  });

  it("leaves no bytes a colleague can open once a file is off its Tender", async () => {
    const { id, path } = await added("Leftover.pdf", "owner");
    const reading = () => session("mate").storage.from(filesBucket).createSignedUrl(path, 60);

    expect((await reading()).error).toBeNull();
    // The row alone, by the database's own rule.
    await session("owner").from("tender_files").delete().eq("id", id);
    expect(await stored(path)).toBe(true);
    expect((await reading()).error).not.toBeNull();
  });

  it("cannot take the bytes and leave the file on its Tender", async () => {
    const { path } = await added("Whole.pdf", "owner");

    await session("owner").storage.from(filesBucket).remove([path]);

    expect(await stored(path)).toBe(true);
  });
});

describe("the bytes of a listed file", () => {
  const other = () => new Blob([bytes(7)], { type: pdf });
  const everybody = ["owner", "mate", "admin"] as const;

  async function kept(path: string) {
    const { data } = await service.storage.from(filesBucket).download(path);

    return new Uint8Array(await data!.arrayBuffer());
  }

  it("stay the ones that were listed, whoever asks", async () => {
    const { path } = await added("Listed.pdf", "mate");

    for (const who of everybody) {
      const bucket = session(who).storage.from(filesBucket);

      for (const upsert of [false, true]) {
        expect((await bucket.createSignedUploadUrl(path, { upsert })).error).not.toBeNull();
        expect((await bucket.upload(path, other(), { upsert })).error).not.toBeNull();
      }
    }

    expect(await kept(path)).toEqual(bytes());
  });

  it("are not put back by anybody while the file is being removed", async () => {
    const { id, path } = await added("Half gone.pdf", "mate");

    await session("mate").from("tender_files").update({ being_removed: true }).eq("id", id);
    await session("mate").storage.from(filesBucket).remove([path]);
    expect(await stored(path)).toBe(false);

    for (const who of everybody) {
      const bucket = session(who).storage.from(filesBucket);

      expect((await bucket.createSignedUploadUrl(path)).error).not.toBeNull();
      expect((await bucket.upload(path, other())).error).not.toBeNull();
    }

    expect(await listed(id)).toBe(true);
    expect(await stored(path)).toBe(false);
  });
});

describe("somebody with no business here", () => {
  it.each([
    ["another organisation", "outsider"],
    ["a Disabled colleague", "disabled"],
    ["nobody signed in", null],
  ] as const)("%s can neither see, add nor remove", async (_who, person) => {
    const { id, path } = await added("Ours.pdf", "owner");
    const loose = await landed("Loose.pdf", "owner");
    const store = person === null ? signedOut() : stores[person];
    const client = createSessionClient(store);
    const reason = person === "outsider" ? "not_found" : "forbidden";

    // Through the app. Signed out, the table itself says no, which reads as null.
    expect((await listTenderFiles(tenderId, people.owner.id, store)) ?? []).toEqual([]);
    expect(
      await signTenderFileUploads({ tenderId, files: [{ name: "a.pdf", byteSize: 1, reportedType: "" }] }, store),
    ).toEqual({ ok: false, reason });
    expect(
      await recordTenderFiles({ tenderId, files: [{ storagePath: loose, name: "a.pdf" }] }, store),
    ).toEqual({ ok: false, reason });
    expect(await removeTenderFile(id, store)).toEqual({ ok: false, reason });

    // The database and Storage, each on its own.
    const mine = row({ uploaded_by_user_id: person ? people[person].id : people.owner.id });

    expect((await client.from("tender_files").select("id").eq("id", id)).data ?? []).toEqual([]);
    expect((await client.from("tender_files").insert(mine)).error?.code).toBe("42501");
    await client.from("tender_files").delete().eq("id", id);

    const bucket = client.storage.from(filesBucket);

    expect((await bucket.createSignedUrl(path, 60)).error).not.toBeNull();
    expect((await bucket.list(`${orgId}/tenders/${tenderId}`)).data ?? []).toEqual([]);
    expect((await bucket.createSignedUploadUrl(mine.storage_path)).error).not.toBeNull();
    await bucket.remove([path, loose]);

    expect(await listed(id)).toBe(true);
    expect(await stored(path)).toBe(true);
    expect(await stored(loose)).toBe(true);
  });
});

describe("the table", () => {
  it("lets nobody add in a colleague's name, set the time or edit a file", async () => {
    const { id, path } = await added("Fixed.pdf", "mate");
    const table = () => session("mate").from("tender_files");
    const mine = row({ uploaded_by_user_id: people.mate.id });

    expect((await table().insert(row())).error?.code).toBe("42501");
    expect((await table().insert({ ...mine, uploaded_at: "2020-01-01" })).error?.code).toBe("42501");
    expect((await table().update({ file_name: "x.pdf" }).eq("id", id)).error?.code).toBe("42501");
    expect(
      (
        await session("mate")
          .storage.from(filesBucket)
          .upload(path, new Blob([bytes(1)], { type: pdf }), { upsert: true })
      ).error,
    ).not.toBeNull();
  });

  // The table's own keys and checks.
  it.each([
    [
      "tender_files_tender_id_fkey",
      () =>
        row({
          tender_id: otherTenderId,
          storage_path: `${orgId}/tenders/${otherTenderId}/${crypto.randomUUID()}.pdf`,
        }),
    ],
    [
      "tender_files_uploaded_by_membership_fkey",
      () => row({ uploaded_by_user_id: people.outsider.id }),
    ],
    [
      "tender_files_path_is_its_tenders",
      () => row({ storage_path: `${orgId}/tenders/${secondTenderId}/${crypto.randomUUID()}.pdf` }),
    ],
    [
      "tender_files_path_is_its_tenders",
      () => row({ storage_path: `${orgId}/tenders/${tenderId}/plan.pdf` }),
    ],
    ["tender_files_name_is_text", () => row({ file_name: "two\nlines.pdf" })],
    ["tender_files_type_is_known", () => row({ content_type: "text/html" })],
    ["tender_files_size_is_allowed", () => row({ byte_size: maxFileBytes + 1 })],
  ])("holds %s", async (constraint, wrong) => {
    const { error } = await service.from("tender_files").insert(wrong());

    expect(error?.message).toContain(`"${constraint}"`);
  });

  it("goes with its Tender", async () => {
    const gone = await aTender("owner");
    const path = await landed("With it.pdf", "owner", { to: gone });

    await recordTenderFiles(
      { tenderId: gone, files: [{ storagePath: path, name: "With it.pdf" }] },
      stores.owner,
    );
    expect(await listTenderFiles(gone, people.owner.id, stores.owner)).toHaveLength(1);

    const { error } = await service.from("tenders").delete().eq("id", gone);

    expect(error).toBeNull();
    expect(
      (await service.from("tender_files").select("id").eq("tender_id", gone)).data,
    ).toEqual([]);
    await service.storage.from(filesBucket).remove([path]);
  });

  it("keeps its bucket private", async () => {
    expect((await service.storage.getBucket(filesBucket)).data).toMatchObject({
      public: false,
      file_size_limit: maxFileBytes,
    });
  });
});

describe("the name shown", () => {
  it("is text only: no folders, no control characters, no reversed ending", () => {
    expect(cleanFileName("C:\\work\\plan.pdf")).toBe("plan.pdf");
    expect(cleanFileName("two\nlines.pdf")).toBe("twolines.pdf");
    // U+202E turns what follows around, so this one is drawn as "plan-exe.pdf".
    expect(cleanFileName("plan-\u202Efdp.exe")).toBe("plan-fdp.exe");
  });

  it("keeps its ending when it is too long", () => {
    const name = cleanFileName(`${"长".repeat(300)}.xlsx`);

    expect([...name]).toHaveLength(255);
    expect(name.endsWith("长.xlsx")).toBe(true);
  });
});
