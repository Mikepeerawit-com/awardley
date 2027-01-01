import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { joinWaitingList } from "@/app/actions/waiting-list";

/**
 * One confirmation email per address in 24 hours (#231). The action takes no boundary to
 * inject — it is called by a form — so `fetch` is stubbed, by a stand-in for Resend that
 * remembers keys the way its docs describe: a known key with a different body is a 409.
 */

vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: false }) }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string, values?: { link: string }) =>
    values ? `${key} ${values.link}` : key,
}));

const noon = Date.UTC(2026, 8, 16, 12, 0, 0);
const hour = 60 * 60 * 1000;

type Sent = { key: string | null; to: string; text: string; status: number };

let requests: Sent[];

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test_key_never_sent_anywhere");
  vi.stubEnv("RESEND_AUDIENCE_ID", "aud_test");
  vi.stubEnv("WAITING_LIST_SECRET", "a-secret-long-enough-to-be-a-real-one");
  vi.stubEnv("REPLY_TO", "mike@example.test");
  vi.stubEnv("SITE_ORIGIN", "https://awardley.test");

  vi.useFakeTimers({ now: noon, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});

  requests = [];
  const remembered = new Map<string, string>();

  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const key = new Headers(init.headers).get("Idempotency-Key");
    const body = String(init.body);
    const { to, text } = JSON.parse(body) as { to: string; text: string };
    const repeat = key !== null && remembered.has(key) && remembered.get(key) !== body;

    if (key !== null && !repeat) remembered.set(key, body);

    const status = repeat ? 409 : 200;
    requests.push({ key, to, text, status });

    return new Response(
      JSON.stringify(repeat ? { name: "invalid_idempotent_request", message: "Used" } : {}),
      { status },
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function submit(email: string) {
  const form = new FormData();
  form.set("email", email);

  return joinWaitingList({ status: "idle" }, form);
}

describe("asking for the confirmation email twice", () => {
  it("sends one email, and tells the visitor and the log nothing different", async () => {
    await expect(submit("alice@example.com")).resolves.toEqual({ status: "sent" });

    vi.setSystemTime(noon + 5 * hour);

    await expect(submit("Alice@Example.com")).resolves.toEqual({ status: "sent" });

    const [first, second] = requests;

    expect(requests.map(({ status }) => status)).toEqual([200, 409]);
    expect(first.key).toBeTruthy();
    expect(second.key).toBe(first.key);
    // The link carries a new expiry, so the second body really is a different one.
    expect(second.text).not.toBe(first.text);
    // Delivery still goes to the address as it was typed.
    expect(second.to).toBe("Alice@Example.com");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not hold back a different address", async () => {
    await submit("alice@example.com");
    await submit("bob@example.com");

    expect(requests.map(({ status }) => status)).toEqual([200, 200]);
  });

  it("still logs a send that really failed, without the address", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));

    await expect(submit("alice@example.com")).resolves.toEqual({ status: "sent" });

    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      "waiting list: send failed in en — HTTP 500",
    );
  });
});
