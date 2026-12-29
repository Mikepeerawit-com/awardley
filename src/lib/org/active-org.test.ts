import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { currentUser, signIn } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";

import { switchActiveOrg } from "./active-org";

/**
 * Switching Active Org (ADR-0037) against the real local Postgres.
 *
 * `switchActiveOrg` writes `users.active_org_id` with the service role because
 * `authenticated` is not allowed to update that column directly. The Membership check
 * beside the write is therefore the gate that keeps a caller out of an organisation they
 * left (Disabled) or never belonged to.
 *
 * A second person holds live Memberships of both refused organisations (C and D) so that
 * dropping the `user_id` filter from the Membership check is caught rather than masked by
 * empty organisations (ADR-0016).
 */

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

const member = { id: "", email: `active-org-member-${run}@example.test` };
const other = { id: "", email: `active-org-other-${run}@example.test` };

let orgA = "";
let orgB = "";
let orgC = "";
let orgD = "";

let memberStore: SessionCookieStore;

async function createOrg(label: string): Promise<string> {
  const { data, error } = await service
    .from("orgs")
    .insert({ name: `ActiveOrg ${label} ${run}` })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

async function createUser(
  who: { id: string; email: string },
  activeOrgId: string,
): Promise<void> {
  const { data, error } = await service.auth.admin.createUser({
    email: who.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  who.id = data.user.id;

  const { error: profileError } = await service.from("users").insert({
    id: who.id,
    active_org_id: activeOrgId,
    name: who.email,
    email: who.email,
  });

  if (profileError) throw profileError;
}

async function addMembership(
  userId: string,
  orgId: string,
  disabledAt: string | null = null,
): Promise<void> {
  const { error } = await service.from("memberships").insert({
    user_id: userId,
    org_id: orgId,
    disabled_at: disabledAt,
  });

  if (error) throw error;
}

async function setActiveOrg(userId: string, orgId: string): Promise<void> {
  const { error } = await service
    .from("users")
    .update({ active_org_id: orgId })
    .eq("id", userId);

  if (error) throw error;
}

async function storedActiveOrgId(userId: string): Promise<string | null> {
  const { data, error } = await service
    .from("users")
    .select("active_org_id")
    .eq("id", userId)
    .single();

  if (error) throw error;

  return data.active_org_id as string | null;
}

beforeAll(async () => {
  orgA = await createOrg("A");
  orgB = await createOrg("B");
  orgC = await createOrg("C");
  orgD = await createOrg("D");

  await createUser(member, orgA);
  await addMembership(member.id, orgA);
  await addMembership(member.id, orgB);
  await addMembership(member.id, orgC, "2026-08-01T00:00:00.000Z");

  await createUser(other, orgD);
  await addMembership(other.id, orgC);
  await addMembership(other.id, orgD);

  const store = memoryCookieStore();
  const signedIn = await signIn({ email: member.email, password }, store);

  if (!signedIn.ok) {
    throw new Error(`could not sign in as ${member.email}: ${signedIn.reason}`);
  }

  memberStore = store;
});

beforeEach(async () => {
  await setActiveOrg(member.id, orgB);
});

afterAll(async () => {
  const userIds = [member.id, other.id].filter((id) => id !== "");

  if (userIds.length > 0) {
    await service.from("users").delete().in("id", userIds);

    for (const id of userIds) {
      await service.auth.admin.deleteUser(id);
    }
  }

  const orgIds = [orgA, orgB, orgC, orgD].filter((id) => id !== "");

  if (orgIds.length > 0) {
    await service.from("orgs").delete().in("id", orgIds);
  }
});

describe("switchActiveOrg", () => {
  it("switches to another organisation the caller holds a live Membership of", async () => {
    await setActiveOrg(member.id, orgA);

    await expect(switchActiveOrg(orgB, memberStore)).resolves.toBe(true);
    await expect(currentUser(memberStore)).resolves.toMatchObject({
      id: member.id,
      orgId: orgB,
    });
    await expect(storedActiveOrgId(member.id)).resolves.toBe(orgB);
  });

  it("refuses an organisation where the caller's Membership is Disabled", async () => {
    await expect(switchActiveOrg(orgC, memberStore)).resolves.toBe(false);
    await expect(storedActiveOrgId(member.id)).resolves.toBe(orgB);
    await expect(currentUser(memberStore)).resolves.toMatchObject({
      id: member.id,
      orgId: orgB,
    });
  });

  it("refuses an organisation the caller holds no Membership of", async () => {
    await expect(switchActiveOrg(orgD, memberStore)).resolves.toBe(false);
    await expect(storedActiveOrgId(member.id)).resolves.toBe(orgB);
    await expect(currentUser(memberStore)).resolves.toMatchObject({
      id: member.id,
      orgId: orgB,
    });
  });

  it("refuses a signed-out caller", async () => {
    await expect(switchActiveOrg(orgA, memoryCookieStore())).resolves.toBe(false);
    await expect(storedActiveOrgId(member.id)).resolves.toBe(orgB);
  });
});
