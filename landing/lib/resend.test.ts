import { describe, expect, it } from "vitest";

import { addContact, sendEmail } from "@/lib/resend";

/**
 * What we send Resend and how we read its answers — not what Resend does with them. The
 * 24 hours it remembers a key for is its own promise, and no test here can hold it to it.
 */

const message = {
  from: "Awardley <hello@awardley.test>",
  to: "alice@example.com",
  replyTo: "mike@example.test",
  subject: "Confirm",
  text: "A link",
  idempotencyKey: "waiting-list-abc",
};

function recorder(status: number, body: unknown = {}) {
  const calls: { headers: Headers; body: string }[] = [];

  return {
    calls,
    boundary: {
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        calls.push({ headers: new Headers(init?.headers), body: String(init?.body) });
        return new Response(JSON.stringify(body), { status });
      }) as typeof globalThis.fetch,
    },
  };
}

describe("sending an email", () => {
  it("sends the repeat key as a header and not in the body", async () => {
    const { calls, boundary } = recorder(200);

    await expect(sendEmail("re_test", message, boundary)).resolves.toEqual({ ok: true });

    expect(calls).toHaveLength(1);
    expect(calls[0].headers.get("Idempotency-Key")).toBe("waiting-list-abc");
    expect(calls[0].headers.get("authorization")).toBe("Bearer re_test");
    expect(JSON.parse(calls[0].body)).toEqual({
      from: message.from,
      to: message.to,
      reply_to: message.replyTo,
      subject: message.subject,
      text: message.text,
    });
  });

  it.each(["invalid_idempotent_request", "concurrent_idempotent_requests"])(
    "reads a 409 named %s as a repeat, not a failure",
    async (name) => {
      const { boundary } = recorder(409, { name, message: "Key already used" });

      await expect(sendEmail("re_test", message, boundary)).resolves.toEqual({ ok: true });
    },
  );

  it.each([
    [409, "some_other_conflict"],
    [429, "rate_limit_exceeded"],
    [500, "application_error"],
    // The name alone is not enough: only a 409 says the key was taken.
    [500, "invalid_idempotent_request"],
  ])("reads a %i named %s as a failure", async (status, name) => {
    const { boundary } = recorder(status, { name, message: "No" });

    await expect(sendEmail("re_test", message, boundary)).resolves.toEqual({
      ok: false,
      detail: `HTTP ${status}: No`,
    });
  });
});

describe("adding a contact", () => {
  it("sends no repeat key, and still takes a 409 as already on the list", async () => {
    const { calls, boundary } = recorder(409);

    await expect(
      addContact("re_test", "aud_test", "alice@example.com", boundary),
    ).resolves.toEqual({ ok: true });

    expect(calls).toHaveLength(1);
    expect(calls[0].headers.has("Idempotency-Key")).toBe(false);
  });
});
