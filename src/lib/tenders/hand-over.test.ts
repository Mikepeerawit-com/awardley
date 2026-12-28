import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { currentUser, signIn } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore } from "@/lib/supabase/session-client";

import { mayHandOver, updateTender } from "./tenders";

/**
 * Who may change a Tender's Owner (ADR-0044), asked of the function the edit form calls, by a
 * real signed-in member of every kind. `viewer.test.ts` asks the database the same directly.
 */

const service = createServiceClient();
const run = crypto.randomUUID().slice(0, 8);
const at = new Date("2026-08-10T02:00:00Z");
const planId = `hand-over-${run}`;

const roles = [
  "owner",
  "assignee",
  "bystander",
  // An Org Admin who is not the Owner.
  "admin",
  // A plain member here, and an Org Admin and an Owner in the other organisation.
  "inBoth",
  // Owns Tenders here, Disabled after they signed in.
  "disabled",
] as const;

type Role = (typeof roles)[number];

const ids = {} as Record<Role, string>;
const stores = Object.fromEntries(
  roles.map((role) => [role, memoryCookieStore()]),
) as Record<Role, ReturnType<typeof memoryCookieStore>>;

let org = "";
let otherOrg = "";

async function must(write: PromiseLike<{ error: unknown }>) {
  const { error } = await write;

  if (error) throw error;
}

async function staged(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await service.from(table).insert(row).select("id").single();

  if (error) throw error;

  return data.id;
}

const fields = {
  clientName: "Bangkok General",
  title: "Examination gloves",
  dateReceived: "2026-08-01",
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-28",
  expectedDecisionDate: null,
  notes: null,
};

async function ownedBy(owner: Role, org_id = org): Promise<string> {
  const tender = await staged("tenders", {
    org_id,
    client_name: fields.clientName,
    title: fields.title,
    date_received: fields.dateReceived,
    internal_quote_deadline: fields.internalQuoteDeadline,
    client_submission_deadline: fields.clientSubmissionDeadline,
    owner_user_id: ids[owner],
  });
  const item = await staged("tender_items", {
    ...{ org_id, tender_id: tender, ordinal: 0 },
    ...{ product_name: "Gloves", quantity: 500, unit: "box of 50" },
  });

  if (org_id === org) {
    const held = { org_id, tender_item_id: item, user_id: ids.assignee };

    await must(service.from("tender_item_assignees").insert(held));
  }

  return tender;
}

/** Save the form as `who`, naming `to` as the Owner, and say what it answered. */
async function give(who: Role, tenderId: string, to: Role) {
  const input = { ...fields, title: `Saved by ${who}`, tenderId, ownerUserId: ids[to] };
  const result = await updateTender(input, at, stores[who]);

  return result.ok ? "saved" : result.reason;
}

async function stored(tender: string) {
  const { data, error } = await service
    .from("tenders")
    .select("title, owner_user_id")
    .eq("id", tender)
    .single();

  if (error) throw error;

  return { title: data.title, owner: roles.find((role) => ids[role] === data.owner_user_id) };
}

/** Whether the edit page would draw `who` the picker. */
async function offered(who: Role, owner: Role) {
  const caller = await currentUser(stores[who]);

  return caller !== null && (await mayHandOver(ids[owner], caller, stores[who]));
}

const activeOrg = (role: Role, active_org_id: string) =>
  must(service.from("users").update({ active_org_id }).eq("id", ids[role]));

beforeAll(async () => {
  const caps = { membership_cap: null, open_tender_cap: null, photos_per_item_cap: null };

  await must(service.from("plans").insert({ id: planId, money_layer: true, ...caps }));
  org = await staged("orgs", { name: `Hand over ${run}`, plan_id: planId });
  otherOrg = await staged("orgs", { name: `Hand over other ${run}`, plan_id: planId });

  for (const role of roles) {
    const email = `hand-over-${role.toLowerCase()}-${run}@example.test`;
    const password = "correct-horse-battery-staple";
    const account = { email, password, email_confirm: true };
    const { data, error } = await service.auth.admin.createUser(account);

    if (error) throw error;

    ids[role] = data.user.id;
    await staged("users", { id: ids[role], active_org_id: org, name: role, email });
    await staged("memberships", {
      user_id: ids[role],
      org_id: org,
      is_org_admin: role === "admin",
    });
    expect(await signIn({ email, password }, stores[role])).toEqual({ ok: true });
  }

  await staged("memberships", { user_id: ids.inBoth, org_id: otherOrg, is_org_admin: true });
  await must(
    service
      .from("memberships")
      .update({ disabled_at: "2026-08-01T00:00:00Z" })
      .match({ user_id: ids.disabled, org_id: org }),
  );
});

afterAll(async () => {
  const orgs = [org, otherOrg].filter((id) => id !== "");

  await service.from("tenders").delete().in("org_id", orgs);

  for (const id of Object.values(ids)) {
    await service.from("users").delete().eq("id", id);
    await service.auth.admin.deleteUser(id);
  }

  await service.from("orgs").delete().in("id", orgs);
  await service.from("plans").delete().eq("id", planId);
});

describe("handing a Tender over", () => {
  let tender = "";

  beforeEach(async () => {
    tender = await ownedBy("owner");
  });

  it("is its Owner's, and nobody else's while they are there", async () => {
    const before = await stored(tender);

    for (const who of ["assignee", "bystander", "admin", "inBoth"] as const) {
      expect(await offered(who, "owner"), who).toBe(false);
      expect(await give(who, tender, who), who).toBe("not_owner");
      // Told whose it is to do before anything about the person they chose.
      expect(await give(who, tender, "disabled"), who).toBe("not_owner");
      expect(await stored(tender), who).toEqual(before);
    }

    expect(await offered("disabled", "owner")).toBe(false);
    expect(await give("disabled", tender, "disabled")).toBe("forbidden");

    expect(await offered("owner", "owner")).toBe(true);
    expect(await give("owner", tender, "bystander")).toBe("saved");
    expect(await stored(tender)).toEqual({ title: "Saved by owner", owner: "bystander" });
    // And it is theirs to give no longer.
    expect(await give("owner", tender, "owner")).toBe("not_owner");
  });

  it("is an Org Admin's once the Owner is Disabled", async () => {
    const left = await ownedBy("disabled");

    for (const who of ["owner", "assignee", "bystander", "inBoth"] as const) {
      expect(await offered(who, "disabled"), who).toBe(false);
      expect(await give(who, left, who), who).toBe("not_owner");
    }

    expect(await give("disabled", left, "bystander")).toBe("forbidden");
    expect(await stored(left)).toEqual({ title: fields.title, owner: "disabled" });

    expect(await offered("admin", "disabled")).toBe(true);
    expect(await give("admin", left, "bystander")).toBe("saved");
    expect((await stored(left)).owner).toBe("bystander");
    expect(await give("admin", left, "admin")).toBe("not_owner");
  });

  it("goes by the account too, when that is what was Disabled", async () => {
    const account = (disabled_at: string | null) =>
      must(service.from("users").update({ disabled_at }).eq("id", ids.bystander));
    const left = await ownedBy("bystander");

    await account("2026-08-01T00:00:00Z");

    try {
      // Nobody can be given it who cannot sign in, whichever of the two was ended.
      expect(await give("owner", tender, "bystander")).toBe("unassignable");
      expect(await offered("admin", "bystander")).toBe(true);
      expect(await give("admin", left, "owner")).toBe("saved");
      expect((await stored(left)).owner).toBe("owner");
    } finally {
      await account(null);
    }
  });

  it("goes by the organisation the Tender is in, for somebody in two", async () => {
    const theirs = await ownedBy("inBoth", otherOrg);

    // Not even seen from the first organisation, though they are its Owner.
    expect(await give("inBoth", theirs, "inBoth")).toBe("not_found");
    await activeOrg("inBoth", otherOrg);

    try {
      // An Org Admin there, which opens nothing here.
      expect(await give("inBoth", tender, "inBoth")).toBe("not_found");
      // Nobody from outside is made the Owner, even by the Owner.
      expect(await give("inBoth", theirs, "owner")).toBe("unassignable");
      expect(await give("inBoth", theirs, "inBoth")).toBe("saved");
    } finally {
      await activeOrg("inBoth", org);
    }

    expect((await stored(theirs)).owner).toBe("inBoth");
    expect((await stored(tender)).owner).toBe("owner");
  });

  it("is not undone by a form that names no Owner, and never leaves none", async () => {
    // What everybody without the picker sends, here after the Tender has changed hands.
    expect(await give("owner", tender, "assignee")).toBe("saved");

    for (const who of ["owner", "bystander", "admin", "inBoth"] as const) {
      const input = { ...fields, title: who, tenderId: tender };

      expect(await updateTender(input, at, stores[who]), who).toEqual({ ok: true });
      expect(await stored(tender), who).toEqual({ title: who, owner: "assignee" });
    }

    for (const [who, reason] of [["assignee", "incomplete"], ["admin", "not_owner"]] as const) {
      const input = { ...fields, tenderId: tender, ownerUserId: "" };

      expect(await updateTender(input, at, stores[who]), who).toEqual({ ok: false, reason });
    }

    expect((await stored(tender)).owner).toBe("assignee");
  });
});
