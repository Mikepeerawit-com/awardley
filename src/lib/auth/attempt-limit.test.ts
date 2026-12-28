import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, memoryCookieStore } from "@/lib/supabase/session-client";

import { beginAttempt, releaseAttempt, visitorAddress } from "./attempt-limit";

/**
 * The attempt limit, against the real table and function. Every email and address is
 * unique to the run, so nothing here can use up a try another suite is counting on.
 */

const run = crypto.randomUUID().slice(0, 8);
const service = createServiceClient();

/** Written out rather than imported, so the stored form is checked and not assumed. */
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

const emailKeys = new Set<string>();
let made = 0;

function freshEmail(): string {
  const email = `limit-${run}-${(made += 1)}@example.test`;

  emailKeys.add(hash(email));

  return email;
}

const freshAddress = () => `visitor-${run}-${(made += 1)}`;

const begin = (email: string, address: string | null = null) =>
  beginAttempt({ email, visitorAddress: address });

async function use(times: number, email: string): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await expect(begin(email)).resolves.toMatchObject({ allowed: true });
  }
}

/** Move every try on an email into the past, as waiting would. */
async function age(email: string, minutes: number): Promise<void> {
  const { data, error } = await service
    .from("sign_in_attempts")
    .select("id, attempted_at")
    .eq("email_key", hash(email));

  if (error) throw error;

  for (const row of data) {
    const { error: updateError } = await service
      .from("sign_in_attempts")
      .update({
        attempted_at: new Date(
          Date.parse(row.attempted_at) - minutes * 60_000,
        ).toISOString(),
      })
      .eq("id", row.id);

    if (updateError) throw updateError;
  }
}

afterAll(async () => {
  const { error } = await service
    .from("sign_in_attempts")
    .delete()
    .in("email_key", [...emailKeys]);

  if (error) throw error;
});

describe("the limit per email", () => {
  it("blocks the sixth try, however the email is typed", async () => {
    const email = freshEmail();

    await use(5, email);

    await expect(begin(email)).resolves.toEqual({ allowed: false });
    await expect(begin(`  ${email.toUpperCase()} `)).resolves.toEqual({
      allowed: false,
    });
    await expect(begin(freshEmail())).resolves.toMatchObject({ allowed: true });
  });

  it("admits exactly five of twenty tries made at once", async () => {
    const email = freshEmail();
    const attempts = await Promise.all(Array.from({ length: 20 }, () => begin(email)));

    expect(attempts.filter((attempt) => attempt.allowed)).toHaveLength(5);
    // And they were counted, rather than let through by a limiter that was failing.
    expect(attempts).not.toContainEqual({ allowed: true, id: null });
  });

  it("still limits an email too long for the index to hold", async () => {
    const email = `${"x".repeat(100_000)}${freshEmail()}`;

    emailKeys.add(hash(email));
    await use(5, email);

    await expect(begin(email)).resolves.toEqual({ allowed: false });
  });

  it("forgets tries after 15 minutes and not before", async () => {
    const email = freshEmail();

    await use(5, email);

    await age(email, 14);
    await expect(begin(email)).resolves.toEqual({ allowed: false });

    await age(email, 2);
    await expect(begin(email)).resolves.toMatchObject({ allowed: true });
  });

  it("does not extend a block when somebody keeps trying", async () => {
    const email = freshEmail();

    await use(5, email);
    await begin(email);

    const { count } = await service
      .from("sign_in_attempts")
      .select("id", { count: "exact", head: true })
      .eq("email_key", hash(email));

    expect(count).toBe(5);
  });
});

describe("the limit per visitor address", () => {
  it("blocks the 31st try from one address and leaves another alone", async () => {
    const address = freshAddress();

    for (let i = 0; i < 30; i += 1) {
      await expect(begin(freshEmail(), address)).resolves.toMatchObject({
        allowed: true,
      });
    }

    await expect(begin(freshEmail(), address)).resolves.toEqual({ allowed: false });
    await expect(begin(freshEmail(), freshAddress())).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("does not put visitors with no address in one shared allowance", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 31 }, () => begin(freshEmail(), null)),
    );

    expect(attempts.filter((attempt) => !attempt.allowed)).toEqual([]);
    expect(attempts).not.toContainEqual({ allowed: true, id: null });
  });
});

describe("two tries at the same instant", () => {
  /**
   * Holds the last free try open in an uncommitted transaction, where nobody else can see
   * its row, and asks for another meanwhile. The second must wait for the first and then
   * be refused. Counting without the locks answers at once, and answers yes — every time,
   * where twenty parallel tries only usually overlap enough to show it.
   */
  async function askWhileTheLastTryIsOpen(
    last: { email: string; address: string | null },
    next: { email: string; address: string | null },
  ) {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 });

    try {
      const second = await sql.begin(async (tx) => {
        const [{ id }] = await tx`
          select public.begin_sign_in_attempt(
            ${hash(last.email)}, ${last.address === null ? null : hash(last.address)}
          ) as id`;

        expect(id).not.toBeNull();

        const asked = begin(next.email, next.address);

        // Long enough for an answer that is not waiting for anything to arrive.
        await Promise.race([asked, new Promise((done) => setTimeout(done, 500))]);

        // Wrapped, because returning the promise itself would wait on it in here, while
        // it waits for this transaction to end.
        return { asked };
      });

      return await second.asked;
    } finally {
      await sql.end();
    }
  }

  it("cannot both take an email's last one", async () => {
    const email = freshEmail();

    await use(4, email);

    await expect(
      askWhileTheLastTryIsOpen({ email, address: null }, { email, address: null }),
    ).resolves.toEqual({ allowed: false });
  });

  it("cannot both take a visitor's last one, on different emails", async () => {
    const address = freshAddress();

    for (let i = 0; i < 29; i += 1) await begin(freshEmail(), address);

    await expect(
      askWhileTheLastTryIsOpen(
        { email: freshEmail(), address },
        { email: freshEmail(), address },
      ),
    ).resolves.toEqual({ allowed: false });
  });
});

describe("releasing a try", () => {
  it("frees that one and keeps the failures before it", async () => {
    const email = freshEmail();

    await use(4, email);

    const fifth = await begin(email);

    if (!fifth.allowed) throw new Error("the fifth try should have been allowed");

    await expect(begin(email)).resolves.toEqual({ allowed: false });
    await releaseAttempt(fifth.id);

    await expect(begin(email)).resolves.toMatchObject({ allowed: true });
    await expect(begin(email)).resolves.toEqual({ allowed: false });
  });
});

describe("the visitor's address", () => {
  const from = (headers: Record<string, string>) => visitorAddress(new Headers(headers));

  it("prefers the header a proxy on top of Vercel cannot overwrite", () => {
    const all = {
      "x-vercel-forwarded-for": "203.0.113.1",
      "x-real-ip": "203.0.113.2",
      "x-forwarded-for": "203.0.113.3, 10.0.0.1",
    };

    expect(from(all)).toBe("203.0.113.1");
    expect(from({ ...all, "x-vercel-forwarded-for": "" })).toBe("203.0.113.2");
    expect(from({ "x-forwarded-for": all["x-forwarded-for"] })).toBe("203.0.113.3");
  });

  it("is null when no header carries one", () => {
    expect(from({ host: "localhost:3000" })).toBeNull();
  });
});

describe("who can reach the count", () => {
  /** The anon key and whatever session signs in on it: all a browser can hold. */
  const browserClient = () => createSessionClient(memoryCookieStore());

  async function expectRefused(client: ReturnType<typeof browserClient>) {
    const read = await client.from("sign_in_attempts").select("id");
    const call = await client.rpc("begin_sign_in_attempt", {
      p_email_key: hash(freshEmail()),
      p_visitor_key: null,
    });

    // The code, so an empty answer from RLS alone cannot pass for a closed grant.
    expect(read.error?.code).toBe("42501");
    expect(call.error?.code).toBe("42501");
  }

  it("is not somebody signed out", async () => {
    await expectRefused(browserClient());
  });

  it("is not a signed-in member either", async () => {
    const credentials = {
      email: `limit-member-${run}@example.test`,
      password: "correct-horse-battery-staple",
    };
    const orgId = crypto.randomUUID();
    const { data, error } = await service.auth.admin.createUser({
      ...credentials,
      email_confirm: true,
    });

    if (error) throw error;

    const userId = data.user.id;

    try {
      const org = await service
        .from("orgs")
        .insert({ id: orgId, name: `Attempt limit ${run}` });
      const profile = await service.from("users").insert({
        id: userId,
        active_org_id: orgId,
        name: "Member",
        email: credentials.email,
      });
      const membership = await service
        .from("memberships")
        .insert({ user_id: userId, org_id: orgId });

      expect([org.error, profile.error, membership.error]).toEqual([null, null, null]);

      const client = browserClient();
      const { error: signInError } = await client.auth.signInWithPassword(credentials);

      expect(signInError).toBeNull();
      // They can read what a member can, so the refusals below are about this table.
      await expect(client.from("orgs").select("id")).resolves.toMatchObject({
        data: [{ id: orgId }],
      });
      await expectRefused(client);
    } finally {
      await service.from("users").delete().eq("id", userId);
      await service.auth.admin.deleteUser(userId);
      await service.from("orgs").delete().eq("id", orgId);
    }
  });
});

describe("the password floor", () => {
  it("is 8 at the platform too, as the app's own forms say", () => {
    const config = readFileSync(join(process.cwd(), "supabase", "config.toml"), "utf8");

    expect(/^minimum_password_length = (\d+)$/m.exec(config)?.[1]).toBe("8");
  });

  it("is the number the README tells the owner to set on the hosted project", () => {
    const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");

    expect(/\*\*Minimum password length\*\* to `(\d+)`/.exec(readme)?.[1]).toBe("8");
  });
});
