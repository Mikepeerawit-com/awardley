import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { recordingEmail, unreachableEmail } from "@/lib/email/email-stub";
import { createServiceClient } from "@/lib/supabase/service-client";
import { createSessionClient, memoryCookieStore } from "@/lib/supabase/session-client";

import { signIn } from "./session";
import {
  pendingSignUp,
  requestSignUp,
  signUp,
  signupDailyLimit,
  signupIsOpen,
  signupRepeatMinutes,
} from "./signup";

/**
 * Signing up, exercised against the real local Postgres.
 *
 * Not `.exclusive` the way the setup suite it replaces was: that screen's guard was
 * "`users` is empty", which could only be tested by emptying the table. This one's guard
 * is a code the deployment holds, and what it writes is namespaced like every other
 * fixture — so it runs beside the RLS suites rather than after them.
 *
 * The claim that matters most is the one the glossary makes: signing up creates a new,
 * empty organisation and never joins an existing one. It is asked below in the strongest
 * form available — two people naming their organisation identically get two
 * organisations, and neither can see the other's.
 */

const code = "a-beta-code-nobody-would-guess";
const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);

const service = createServiceClient();

/** Everything this file creates, so it can be removed however the test ended. */
const createdUsers: string[] = [];
const createdOrgs: string[] = [];

/** The run instant every request here is made at, and the link's last working moment. */
const instant = new Date("2026-12-27T09:00:00Z");
const hoursLater = (hours: number) => new Date(instant.getTime() + hours * 60 * 60 * 1000);

const minutesLater = (minutes: number) => new Date(instant.getTime() + minutes * 60 * 1000);

const refused = (reason: string) => ({ ok: false, reason });

type Typed = Parameters<typeof requestSignUp>[0];

function form(overrides: Partial<Typed> = {}): Typed {
  return {
    email: `founder-${run}-${crypto.randomUUID().slice(0, 8)}@example.test`,
    name: "Founder",
    organisation: `Org ${run}`,
    // Not the column's THB default, so that the value read back can only have come from
    // the form (ADR-0036).
    reportingCurrency: "SGD",
    code,
    locale: "en",
    ...overrides,
  };
}

/** Submits the form and hands back the token, read out of the email as its reader would. */
async function requested(overrides: Partial<Typed> = {}, at = instant): Promise<string> {
  const boundary = recordingEmail();
  const result = await requestSignUp(form(overrides), at, boundary);

  if (!result.ok) throw new Error(`the request was refused: ${result.reason}`);

  const link = /https:\S+/.exec(boundary.sent[0].payload.text)?.[0];

  return new URL(link!).searchParams.get("token")!;
}

/** The whole way through: the form, the email, and the page its link opens. */
async function attempt(overrides: Partial<Typed> = {}, at = instant) {
  const token = await requested(overrides, at);

  return signUp({ token, password }, new Date(at.getTime() + 60 * 60 * 1000));
}

/** This run's requests, and the replaced ones, which no longer carry the run in an address. */
async function clearRequests() {
  for (const mine of [`%${run}%`, "replaced-by:%"]) {
    await service.from("signup_requests").delete().like("email", mine).throwOnError();
  }
}

/** The address a link is for, or `null` when the link no longer works. */
async function addressBehind(token: string, at: Date): Promise<string | null> {
  return (await pendingSignUp(token, at))?.email ?? null;
}

async function rowsFor(email: string) {
  return (await service.from("signup_requests").select().eq("email", email).throwOnError()).data;
}

async function accountsFor(email: string) {
  return (await service.from("users").select("id").eq("email", email).throwOnError()).data.length;
}

async function kept(result: Awaited<ReturnType<typeof signUp>>) {
  if (result.ok) {
    createdUsers.push(result.userId);
    createdOrgs.push(result.orgId);
  }

  return result;
}

async function orgsNamed(name: string): Promise<number> {
  const { count, error } = await service
    .from("orgs")
    .select("id", { count: "exact", head: true })
    .eq("name", name);

  if (error) throw error;

  return count ?? 0;
}

beforeAll(() => {
  vi.stubEnv("SIGNUP_CODE", code);
  vi.stubEnv("APP_ORIGIN", "https://app.example.test");
});

afterAll(async () => {
  vi.unstubAllEnvs();

  await clearRequests();

  // The profile goes before the org it points at; the Membership goes with the profile.
  await service.from("users").delete().in("id", createdUsers);

  for (const id of createdUsers) await service.auth.admin.deleteUser(id);

  await service.from("orgs").delete().in("id", createdOrgs);
});

describe("the door", () => {
  it("is open when a code is configured", () => {
    expect(signupIsOpen()).toBe(true);
  });

  it("is shut when none is, on the form and on the link alike", async () => {
    const email = `closed-${run}@example.test`;
    const token = await requested({ email });

    vi.stubEnv("SIGNUP_CODE", "");

    try {
      expect(signupIsOpen()).toBe(false);
      expect(await requestSignUp(form(), instant, recordingEmail())).toEqual(refused("closed"));
      expect(await signUp({ token, password }, instant)).toEqual(refused("closed"));
    } finally {
      vi.stubEnv("SIGNUP_CODE", code);
    }

    expect(await accountsFor(email)).toBe(0);
  });

  it.each([
    ["a code that does not match", { code: "not-the-code" }, "wrong_code"],
    ["an empty code, which is what an unset field submits as", { code: "" }, "wrong_code"],
    ["a currency nothing could convert into", { reportingCurrency: "XXX" }, "unknown_currency"],
  ])("refuses %s, storing nothing and mailing nobody", async (_name, wrong, reason) => {
    const email = `refused-${run}@example.test`;
    const boundary = recordingEmail();

    expect(await requestSignUp(form({ email, ...wrong }), instant, boundary)).toEqual(refused(reason));
    expect(boundary.sent).toEqual([]);
    expect(await rowsFor(email)).toEqual([]);
  });
});

describe("the emailed link", () => {
  it("is all the form produces: one email, and no account or organisation", async () => {
    const email = `Asked-${run}@example.test`;
    const organisation = `Asked ${run}`;
    const boundary = recordingEmail();
    const typed = form({ email, organisation, name: "Typed Name" });

    expect(await requestSignUp(typed, instant, boundary)).toEqual({
      ok: true,
      email: email.toLowerCase(),
    });

    expect(boundary.sent).toHaveLength(1);

    const { to, subject, text } = boundary.sent[0].payload;
    const token = /https:\/\/app\.example\.test\/signup\/confirm\?token=(\S{43})$/.exec(text)?.[1];

    expect(to).toBe(email.toLowerCase());
    expect(token).toBeDefined();
    // Nobody can use the form to send a stranger their own words from this domain.
    expect(subject + text).not.toContain("Typed Name");
    expect(subject + text).not.toContain(organisation);

    const rows = await rowsFor(email.toLowerCase());

    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(Object.keys(rows[0]).join()).not.toContain("password");
    expect(await accountsFor(email.toLowerCase())).toBe(0);
    expect(await orgsNamed(organisation)).toBe(0);
  });

  it("is written in the language the form was read in", async () => {
    const boundary = recordingEmail();

    await requestSignUp(form({ locale: "zh-Hans" }), instant, boundary);

    expect(boundary.sent[0].payload.text).toContain("请");
  });

  it("survives being opened, so a mail scanner cannot use it up", async () => {
    const email = `scanned-${run}@example.test`;
    const token = await requested({ email });
    const before = await rowsFor(email);

    expect(await addressBehind(token, instant)).toBe(email);
    expect(await addressBehind(token, instant)).toBe(email);
    expect(await rowsFor(email)).toEqual(before);

    expect((await kept(await signUp({ token, password }, instant))).ok).toBe(true);
  });

  it("makes exactly one organisation when followed twice at once", async () => {
    const organisation = `Twice ${run}`;
    const token = await requested({ organisation });

    const results = await Promise.all([
      signUp({ token, password }, instant),
      signUp({ token, password }, instant),
    ]);

    for (const result of results) await kept(result);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results).toContainEqual(refused("link_invalid"));
    expect(await orgsNamed(organisation)).toBe(1);

    // And not afterwards either: the row stays claimed.
    expect(await addressBehind(token, instant)).toBeNull();
    expect(await signUp({ token, password }, instant)).toEqual(refused("link_invalid"));
  });

  it("stops working after 24 hours, or when it was never sent", async () => {
    const email = `expired-${run}@example.test`;
    const token = await requested({ email });

    expect(await addressBehind(token, hoursLater(24))).toBeNull();

    for (const [dead, at] of [[token, hoursLater(24)], ["made-up", instant]] as const) {
      expect(await signUp({ token: dead, password }, at)).toEqual(refused("link_invalid"));
    }

    expect(await accountsFor(email)).toBe(0);
  });

  it("is replaced by asking again later", async () => {
    const email = `again-${run}@example.test`;
    const later = minutesLater(signupRepeatMinutes);
    const first = await requested({ email });
    const second = await requested({ email }, later);

    expect(await signUp({ token: first, password }, later)).toEqual(refused("link_invalid"));
    expect((await kept(await signUp({ token: second, password }, later))).ok).toBe(true);
  });

  it("works again after a failure that left nothing behind", async () => {
    // Over the auth server's 72-byte limit, which is the one way to fail the first write
    // without breaking the database.
    const token = await requested();

    expect(await signUp({ token, password: "x".repeat(100) }, instant)).toEqual(refused("create_failed"));
    expect((await kept(await signUp({ token, password }, instant))).ok).toBe(true);
  });

  it("leaves no row behind when it could not be sent", async () => {
    const email = `unsent-${run}@example.test`;

    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await requestSignUp(form({ email }), instant, recordingEmail(500))).toEqual(refused("send_failed"));
    expect(await requestSignUp(form({ email }), instant, unreachableEmail())).toEqual(refused("send_failed"));

    for (const [name, value] of [["APP_ORIGIN", ""], ["RESEND_API_KEY", ""]]) {
      const before = process.env[name];

      vi.stubEnv(name, value);
      expect(await requestSignUp(form({ email }), instant, recordingEmail())).toEqual(refused("send_failed"));
      vi.stubEnv(name, before);
    }

    expect(await rowsFor(email)).toEqual([]);
  });

  it("goes to one bare address only", async () => {
    const boundary = recordingEmail();

    for (const email of [`a-${run}@example.test,b@example.test`, `Hi <a-${run}@example.test>`]) {
      expect(await requestSignUp(form({ email }), instant, boundary)).toEqual(refused("send_failed"));
    }

    expect(boundary.sent).toEqual([]);
  });
});

describe("how often an address is emailed", () => {
  it("answers a repeat within ten minutes as a success, and does nothing", async () => {
    const email = `repeat-${run}@example.test`;
    const token = await requested({ email });
    const before = await rowsFor(email);
    const boundary = recordingEmail();

    expect(
      await requestSignUp(
        // The same address however it is typed, and a form filled in differently.
        form({ email: email.toUpperCase(), organisation: "Other" }),
        minutesLater(signupRepeatMinutes - 1),
        boundary,
      ),
    ).toEqual({ ok: true, email });

    expect(boundary.sent).toEqual([]);
    expect(await rowsFor(email)).toEqual(before);
    expect(await addressBehind(token, minutesLater(signupRepeatMinutes))).toBe(email);
  });

  it("shows the link's reader the answers it will create, after a repeat gave others", async () => {
    const email = `review-${run}@example.test`;
    const first = {
      email,
      name: "First Typist",
      organisation: `First Typed ${run}`,
      reportingCurrency: "SGD",
    };
    const token = await requested(first);
    const soon = minutesLater(1);

    const repeat = form({
      email,
      name: "Second Typist",
      organisation: `Second Typed ${run}`,
      reportingCurrency: "EUR",
    });

    expect(await requestSignUp(repeat, soon, recordingEmail())).toEqual({ ok: true, email });
    expect(await pendingSignUp(token, soon)).toEqual(first);

    // And what was shown is what is made.
    const result = await kept(await signUp({ token, password }, soon));

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    const { data: org } = await service
      .from("orgs")
      .select("name, reporting_currency")
      .eq("id", result.orgId)
      .single();

    expect(org).toEqual({ name: first.organisation, reporting_currency: "SGD" });
  });

  it("sends once when the same address is asked for twice at the same moment", async () => {
    const email = `together-${run}@example.test`;
    const boundary = recordingEmail();
    const ask = () => requestSignUp(form({ email }), instant, boundary);

    expect(await Promise.all([ask(), ask()])).toEqual([{ ok: true, email }, { ok: true, email }]);
    expect(boundary.sent).toHaveLength(1);
  });

  it.each([
    ["fails", 500, false],
    ["goes", 200, true],
  ])("answers a second request only once the first one's email %s", async (_name, status, sent) => {
    const email = `held-${status}-${run}@example.test`;
    const provider = recordingEmail(status);
    const second = recordingEmail();

    vi.spyOn(console, "warn").mockImplementation(() => {});

    let reached = () => {};
    let release = () => {};
    const sending = new Promise<void>((resolve) => (reached = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));

    const firstAnswer = requestSignUp(form({ email }), instant, {
      ...provider,
      fetch: async (input, init) => {
        reached();
        await held;

        return provider.fetch!(input, init);
      },
    });

    await sending;

    const secondAnswer = requestSignUp(form({ email }), instant, second);
    const undecided = new Promise((resolve) => setTimeout(resolve, 600, "undecided"));

    try {
      expect(await Promise.race([secondAnswer, undecided])).toBe("undecided");
    } finally {
      release();
    }

    const expected = sent ? { ok: true, email } : refused("send_failed");

    expect(await firstAnswer).toEqual(expected);
    expect(await secondAnswer).toEqual(expected);
    expect(second.sent).toEqual([]);
  });

  it("does not promise an email it cannot tell was sent", async () => {
    const email = `unknown-${run}@example.test`;

    await requested({ email });

    // As a process that stopped while sending leaves it.
    await service
      .from("signup_requests")
      .update({ email: `sending:${email}` })
      .eq("email", email)
      .throwOnError();

    const boundary = recordingEmail();

    expect(await requestSignUp(form({ email }), minutesLater(1), boundary)).toEqual(refused("send_failed"));
    expect(boundary.sent).toEqual([]);
  }, 15_000);

  it("lets an address try again at once when its email could not be sent", async () => {
    const email = `retry-${run}@example.test`;

    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await requestSignUp(form({ email }), instant, recordingEmail(500))).toEqual(refused("send_failed"));
    expect(await addressBehind(await requested({ email }), instant)).toBe(email);
  });

  it.each([
    ["became an organisation", false],
    ["found the address taken", true],
  ])("holds after a link that %s", async (_name, taken) => {
    const email = `used-${taken}-${run}@example.test`;
    const at = hoursLater(3);

    if (taken) expect((await kept(await attempt({ email }))).ok).toBe(true);

    const token = await requested({ email }, at);
    const result = await kept(await signUp({ token, password }, at));

    expect(result).toMatchObject(taken ? refused("email_taken") : { ok: true });

    const boundary = recordingEmail();
    const soon = new Date(at.getTime() + (signupRepeatMinutes - 1) * 60 * 1000);

    expect(await requestSignUp(form({ email }), soon, boundary)).toEqual({ ok: true, email });
    expect(boundary.sent).toEqual([]);
  });

  it("keeps the earlier link when a later email could not be sent", async () => {
    const email = `kept-${run}@example.test`;
    const later = minutesLater(signupRepeatMinutes + 1);
    const token = await requested({ email });

    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await requestSignUp(form({ email }), later, recordingEmail(500))).toEqual(refused("send_failed"));
    expect(await addressBehind(token, later)).toBe(email);
    expect((await kept(await signUp({ token, password }, later))).ok).toBe(true);
  });

  it("has both links working at the moment the later one is sent", async () => {
    const email = `moment-${run}@example.test`;
    const later = minutesLater(signupRepeatMinutes);
    const first = await requested({ email });
    const recording = recordingEmail();
    const seen: (string | null)[] = [];

    const result = await requestSignUp(form({ email }), later, {
      ...recording,
      fetch: async (input, init) => {
        const second = /token=([\w-]{43})/.exec(JSON.parse(String(init?.body)).text)![1];

        seen.push(await addressBehind(first, later), await addressBehind(second, later));

        return recording.fetch!(input, init);
      },
    });

    expect(result).toEqual({ ok: true, email });
    expect(seen).toEqual([email, email]);
    expect(await addressBehind(first, later)).toBeNull();
  });

  it("is not blocked for good by a request that never finished", async () => {
    const email = `unfinished-${run}@example.test`;
    const neighbour = `not-${email}`;
    const token = await requested({ email });
    const neighbourToken = await requested({ email: neighbour });

    // As a process that stopped between the email and the last write leaves it.
    for (const address of [email, neighbour]) {
      await service
        .from("signup_requests")
        .update({ email: `sending:${address}` })
        .eq("email", address)
        .throwOnError();
    }

    const later = minutesLater(signupRepeatMinutes);

    vi.spyOn(console, "warn").mockImplementation(() => {});

    for (const address of [email, neighbour]) {
      expect(await requestSignUp(form({ email: address }), later, recordingEmail(500))).toEqual(
        refused("send_failed"),
      );
    }

    expect(await addressBehind(token, later)).toBe(email);
    expect(await addressBehind(await requested({ email }, later), later)).toBe(email);

    // Replaced by the one that was sent, and nobody else's with it.
    expect(await addressBehind(token, later)).toBeNull();
    expect(await signUp({ token, password }, later)).toEqual(refused("link_invalid"));
    expect(await addressBehind(neighbourToken, later)).toBe(neighbour);
  });
});

describe("how many requests are emailed in a day", () => {
  // A day of its own, so that the requests every other test here makes are not in it.
  const at = hoursLater(30 * 24);
  const before = (minutes: number) => new Date(at.getTime() - minutes * 60 * 1000);

  /** Requests already made, straight into the table. */
  async function logRequests(count: number, created: Date) {
    const rows = Array.from({ length: count }, () => {
      const id = crypto.randomUUID();

      return {
        token_hash: id,
        email: `logged-${run}-${id}@example.test`,
        name: "Logged",
        organisation: "Logged",
        reporting_currency: "SGD",
        created_at: created.toISOString(),
        expires_at: new Date(created.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      };
    });

    await service.from("signup_requests").insert(rows).throwOnError();
  }

  async function requestsCounted(): Promise<number> {
    const { count } = await service
      .from("signup_requests")
      .select("id", { count: "exact", head: true })
      .gt("created_at", before(24 * 60).toISOString())
      .throwOnError();

    return count ?? 0;
  }

  // Whatever is left here is later than every other test's instant, and would be counted
  // against it.
  afterEach(clearRequests);

  it("stops at the limit, storing nothing and mailing nobody", async () => {
    const email = `over-${run}@example.test`;
    const boundary = recordingEmail();

    await logRequests(signupDailyLimit - 1, before(23 * 60));
    await requested({}, at);

    expect(await requestSignUp(form({ email }), at, boundary)).toEqual(refused("send_failed"));
    expect(boundary.sent).toEqual([]);
    expect(await rowsFor(email)).toEqual([]);
  });

  it("forgets a request once 24 hours have passed", async () => {
    await logRequests(signupDailyLimit - 1, before(23 * 60));
    await logRequests(1, before(24 * 60));

    expect((await requestSignUp(form(), at, recordingEmail())).ok).toBe(true);
  });

  it("counts every email one address was sent, not only its last", async () => {
    const email = `often-${run}@example.test`;

    await logRequests(signupDailyLimit - 2, before(60));
    await requested({ email }, before(signupRepeatMinutes));
    await requested({ email }, at);

    expect(await requestSignUp(form(), at, recordingEmail())).toEqual(refused("send_failed"));
  });

  it("does not say, on a full day, which address has a request", async () => {
    const recent = `recent-${run}@example.test`;
    const older = `older-${run}@example.test`;

    await logRequests(signupDailyLimit - 2, before(60));
    const olderToken = await requested({ email: older }, before(30));
    const recentToken = await requested({ email: recent }, before(1));

    for (const email of [recent, older, `new-${run}@example.test`]) {
      expect(await requestSignUp(form({ email }), at, recordingEmail())).toEqual(refused("send_failed"));
    }

    // And being refused costs nobody the link they already have.
    expect(await addressBehind(olderToken, at)).toBe(older);
    expect(await addressBehind(recentToken, at)).toBe(recent);
  });

  it.each([
    ["became an organisation", false],
    ["found the address taken", true],
  ])("counts a link that %s", async (_name, taken) => {
    const email = `counted-${taken}-${run}@example.test`;

    // An account made days earlier, so that its own request is not in the count.
    if (taken) expect((await kept(await attempt({ email }, before(3 * 24 * 60)))).ok).toBe(true);

    await logRequests(signupDailyLimit - 1, before(60));

    const token = await requested({ email }, before(20));
    const result = await kept(await signUp({ token, password }, before(19)));

    expect(result).toMatchObject(taken ? refused("email_taken") : { ok: true });

    const boundary = recordingEmail();

    expect(await requestSignUp(form({ email }), at, boundary)).toEqual(refused("send_failed"));
    expect(boundary.sent).toEqual([]);
  });

  it("leaves the earlier link of everybody refused when requests arrive together", async () => {
    const emails = ["a", "b", "c"].map((n) => `resend-${n}-${run}@example.test`);
    const asked: { email: string; token: string }[] = [];

    await logRequests(signupDailyLimit - 1 - emails.length, before(60));

    for (const email of emails) {
      asked.push({ email, token: await requested({ email }, before(11)) });
    }

    // One place is left for three, so at least two are refused.
    const results = await Promise.all(
      asked.map(({ email }) => requestSignUp(form({ email }), at, recordingEmail())),
    );
    const turnedAway = asked.filter((_, index) => !results[index].ok);

    expect(turnedAway.length).toBeGreaterThanOrEqual(2);

    for (const { email, token } of turnedAway) {
      expect(await addressBehind(token, at)).toBe(email);
    }
  });

  it("deletes a request once it is too old to count", async () => {
    const email = `old-${run}@example.test`;

    await requested({ email }, before(24 * 60));
    await requested({}, at);

    expect(await rowsFor(email)).toEqual([]);
  });

  it("lets no more than the limit through when requests arrive together", async () => {
    const boundary = recordingEmail();

    await logRequests(signupDailyLimit - 1, before(60));
    await Promise.all(["a", "b", "c"].map(() => requestSignUp(form(), at, boundary)));

    expect(boundary.sent.length).toBeLessThanOrEqual(1);
    expect(await requestsCounted()).toBeLessThanOrEqual(signupDailyLimit);
  });
});

describe("the organisation it creates", () => {
  it("is new, reports in the currency asked, and has the person as its Org Admin", async () => {
    const email = `founder-${run}@example.test`;
    const result = await kept(await attempt({ email, organisation: `Founded ${run}` }));

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    const { data: org } = await service
      .from("orgs")
      .select("name, reporting_currency, timezone")
      .eq("id", result.orgId)
      .single();

    const { data: profile } = await service
      .from("users")
      .select("email, name, locale, active_org_id")
      .eq("id", result.userId)
      .single();

    const { data: memberships } = await service
      .from("memberships")
      .select("is_org_admin, org_id, disabled_at")
      .eq("user_id", result.userId);

    // The Reporting Currency is the form's answer and not the column's default, which is
    // the whole reason the form asks. The timezone *is* the default, and is read back so
    // that the day somebody makes the form ask it, this line has to change with it.
    expect(org).toEqual({
      name: `Founded ${run}`,
      reporting_currency: "SGD",
      timezone: "Asia/Bangkok",
    });

    // Exactly one Membership, of the org just created, carrying the capability — and the
    // Active Org pointing at the same place, so the first request after signing in lands
    // somewhere (ADR-0037).
    expect(memberships).toEqual([
      { is_org_admin: true, org_id: result.orgId, disabled_at: null },
    ]);
    expect(profile).toMatchObject({ email, name: "Founder", active_org_id: result.orgId });

    // Null on purpose, exactly as an invited colleague's is: first start-up asks rather
    // than inferring, and the signup form has no language question on it.
    expect(profile!.locale).toBeNull();

    // Confirmed at creation, because following the link was the confirmation.
    expect(await signIn({ email, password }, memoryCookieStore())).toEqual({ ok: true });
  });

  it("never joins an existing organisation, even one with the same name", async () => {
    const organisation = `Twins ${run}`;

    const first = await kept(await attempt({ organisation }));
    const second = await kept(await attempt({ organisation }));

    expect(first.ok && second.ok).toBe(true);

    if (!first.ok || !second.ok) return;

    // Two organisations, not one with two members. The name is not a key and nothing
    // looks an organisation up by it; the only way into the first is an Invite from its
    // Org Admin, which the second person is not.
    expect(second.orgId).not.toBe(first.orgId);
    expect(await orgsNamed(organisation)).toBe(2);
  });

  it("is invisible to the member of another one, name or no name", async () => {
    // The org boundary as the second founder sees it: signed in through the same path
    // a browser takes, the only organisation and the only Membership they can read are
    // their own. `rls.test.ts` proves this of the policies in general; it is asked again
    // here of rows this exact writer produced, because this is the writer that makes a
    // second organisation exist at all.
    const organisation = `Twins ${run}`;
    const email = `third-${run}@example.test`;
    const third = await kept(await attempt({ email, organisation }));

    expect(third.ok).toBe(true);

    if (!third.ok) return;

    const store = memoryCookieStore();

    expect(await signIn({ email, password }, store)).toEqual({ ok: true });

    const client = createSessionClient(store);
    const { data: orgs } = await client.from("orgs").select("id");
    const { data: memberships } = await client.from("memberships").select("org_id, user_id");
    const requests = await client.from("signup_requests").select("email");

    // Other people's addresses, so refused by the grant rather than answered with nothing.
    expect(requests.error?.code).toBe("42501");

    expect(orgs).toEqual([{ id: third.orgId }]);
    expect(memberships).toEqual([{ org_id: third.orgId, user_id: third.userId }]);
  });

  it("refuses an address that already has an account, and leaves no organisation behind", async () => {
    const email = `taken-${run}@example.test`;
    const first = await kept(await attempt({ email, organisation: `First ${run}` }));

    expect(first.ok).toBe(true);

    const organisation = `Second ${run}`;

    // The form does not say so — it would tell a stranger who has an account here — and
    // the person reading that inbox is told by the page the link opens.
    const later = hoursLater(2);

    expect(await attempt({ email, organisation }, later)).toEqual({
      ok: false,
      reason: "email_taken",
    });

    // The row is kept for the limits, used up and holding nothing that was typed.
    const rows = await rowsFor(email);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "", organisation: "" });
    expect(rows[0].claimed_at).not.toBeNull();

    // The account is refused before the organisation is written, so there is nothing to
    // undo — and nothing left over. An empty organisation nobody holds a place in would
    // be unreachable forever, and it would count against whoever reads `orgs` next.
    expect(await orgsNamed(organisation)).toBe(0);
  });
});
