import { randomBytes } from "node:crypto";

import { vi } from "vitest";

import { POST as link } from "@/app/api/chat/link/route";
import { POST as mcp } from "@/app/api/mcp/route";
import { runInstantHeader } from "@/lib/run-instant";
import { createServiceClient } from "@/lib/supabase/service-client";

/**
 * The assistant's side of the two addresses, for the suites that ask them something. The
 * requests are the real ones and so are the handlers; only the assistant is made up.
 */

export const botKey = "made-up-bot-key-for-tests-0123456789";

/** 09:00 on Tuesday 5 January 2027 in Bangkok. */
export const morning = "2027-01-05T02:00:00Z";

/** The settings a deployment with the bot switched on for these people has. */
export function switchOnFor(...userIds: string[]): void {
  vi.stubEnv("CHAT_BOT_KEY", botKey);
  vi.stubEnv("CHAT_LINK_USER_IDS", userIds.join(","));
  vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", "true");
  // The line every call writes, which one suite reads and the others need not print.
  vi.spyOn(console, "info").mockImplementation(() => {});
}

export function botRequest(
  body: BodyInit | null,
  headers: Record<string, string> = {},
  method = "POST",
): Request {
  return new Request("https://app.example.test/api/chat/link", {
    method,
    body,
    headers: {
      authorization: `Bearer ${botKey}`,
      "content-type": "application/json",
      [runInstantHeader]: morning,
      ...headers,
    },
  });
}

/** The secret each chat ID was last given, kept as the assistant keeps it. */
const secrets = new Map<string, string>();

/** As long as a real one, and nobody's. */
export const aSecret = () => randomBytes(32).toString("base64url");

/** Sends a code from a chat ID, and keeps the secret that comes back when it connects. */
export async function sendCode(
  senderId: string,
  code: string,
  at = morning,
): Promise<Record<string, string>> {
  const response = await link(
    botRequest(JSON.stringify({ route: "clawbot", senderId, code }), { [runInstantHeader]: at }),
  );

  if (response.status !== 200) throw new Error(`the bot was answered ${response.status}`);

  const answer = await response.json();

  if (answer.secret) secrets.set(senderId, answer.secret);

  return answer;
}

/** The secret a chat ID was last given, or one that is nobody's. */
export const secretOf = (senderId: string): string => secrets.get(senderId) ?? aSecret();

/** One request as the rules of 28 July 2026 have it: on its own, with nothing sent before. */
export function mcpRequest(
  secret: string,
  {
    method = "tools/call",
    params = { name: "my_open_work", arguments: {} },
    headers = {},
  }: { method?: string; params?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Request {
  return new Request("https://app.example.test/api/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${botKey}`,
      "x-connection-secret": secret,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": protocolVersion,
      "mcp-method": method,
      ...(params.name === undefined ? {} : { "mcp-name": String(params.name) }),
      [runInstantHeader]: morning,
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": { name: "made-up-assistant", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

const protocolVersion = "2026-07-28";

/** What the tool says to this secret: its status, and with `ok` the finished text. */
export async function callTool(
  secret: string,
  at = morning,
): Promise<Record<string, string>> {
  const response = await mcp(mcpRequest(secret, { headers: { [runInstantHeader]: at } }));

  if (response.status !== 200) throw new Error(`the assistant was answered ${response.status}`);

  const { result } = await response.json();
  const { status } = result.structuredContent;

  return status === "ok" ? { status, text: result.content[0].text } : { status };
}

/** One call with the secret this chat ID was last given, and the first of its minute. */
export async function sendList(senderId: string, at = morning) {
  await forgetCalls();

  return callTool(secretOf(senderId), at);
}

/** Most suites ask many times at one pinned instant, and are not about the limit. */
export const forgetCalls = () =>
  saved(createServiceClient().from("chat_calls").delete().gt("called_at", "2000-01-01"));

/**
 * Does something at the last moment before the app sends its first request whose address
 * matches, and holds every such request until it is done. It is how a suite changes a row
 * between two reads of one answer. What comes back says whether that moment ever came.
 * `vi.restoreAllMocks()` ends it.
 */
export function justBefore(address: RegExp, act: () => Promise<void>): () => boolean {
  const send = globalThis.fetch;
  let done: Promise<void> | undefined;

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (address.test(addressOf(input))) await (done ??= act());

    return send(input, init);
  });

  return () => done !== undefined;
}

/** Every address the app sends a request to from now on, as it reads once decoded. */
export function addressesAsked(): string[] {
  const send = globalThis.fetch;
  const asked: string[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    asked.push(decodeURIComponent(addressOf(input)));

    return send(input, init);
  });

  return asked;
}

const addressOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : String(input);

/** For what a test sets up: a write the database refused is a test that proves nothing. */
export async function saved(write: PromiseLike<{ error: unknown }>): Promise<void> {
  const { error } = await write;

  if (error) throw error;
}
