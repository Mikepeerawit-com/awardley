import "server-only";

import { hasBotKey } from "@/lib/chat/caller";
import { InvalidRunInstantError, runInstantFrom } from "@/lib/run-instant";

/** What one call may carry, in bytes. It fits in a tenth of it. */
const largestBody = 2_048;

/** 1 to 200 characters that can be seen, or a space. */
const printable = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]{1,200}$/u;

/**
 * The door `/api/chat/link` is behind. The assistant's other address has its own (`mcp.ts`).
 *
 * It checks the key before anything else, so that nobody without it learns that there is
 * something here: not the method that would work, and not whether a key is set. Then the
 * method, the size and the exact shape of the body. `answer` runs only for a request that is
 * all of it, and says what goes back.
 *
 * Nothing here writes down a body, an answer or a key. A fault is logged by its code alone.
 */
export async function answerBot<Field extends string>(
  request: Request,
  fields: readonly Field[],
  answer: (body: Record<Field, string>, at: Date) => Promise<object>,
): Promise<Response> {
  if (!hasBotKey(request)) return empty(404);
  if (request.method !== "POST") return empty(405, { Allow: "POST" });

  try {
    const at = runInstantFrom(request);
    const bytes = await bodyUpTo(largestBody, request);

    if (bytes === null) return empty(413);

    const body = isJson(request) ? readBody(bytes, fields) : null;

    return body === null ? badRequest() : reply(200, await answer(body, at));
  } catch (error) {
    if (error instanceof InvalidRunInstantError) return badRequest();

    reportFault("could not answer the bot", error);

    return empty(500);
  }
}

/** By its code alone, which `everyRow` has on the cause: a message can carry what was read. */
export function reportFault(what: string, error: unknown): void {
  const { code } = ((error instanceof Error ? error.cause : undefined) ?? error ?? {}) as {
    code?: unknown;
  };

  console.error(`Chat: ${what}.`, { code: typeof code === "string" ? code : undefined });
}

function isJson(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";

  return type.split(";")[0].trim().toLowerCase() === "application/json";
}

/** The body, or null as soon as it is longer than `limit`, whatever its headers claim. */
export async function bodyUpTo(
  limit: number,
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  if (request.body === null) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) return Buffer.concat(chunks);

    size += value.byteLength;

    if (size > limit) {
      await reader.cancel();

      return null;
    }

    chunks.push(value);
  }
}

/** The body when it is exactly `route` and these fields, each of them text. Otherwise null. */
function readBody<Field extends string>(
  bytes: Uint8Array,
  fields: readonly Field[],
): Record<Field, string> | null {
  let body: unknown;

  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;

  const { route, ...rest } = body as Record<string, unknown>;
  const names = Object.keys(rest);

  return route === "clawbot" &&
    names.length === fields.length &&
    fields.every((field) => {
      const value = Object.hasOwn(rest, field) ? rest[field] : undefined;

      return typeof value === "string" && printable.test(value);
    })
    ? (rest as Record<Field, string>)
    : null;
}

const noStore = { "Cache-Control": "no-store" };

function reply(status: number, body: object): Response {
  return Response.json(body, { status, headers: noStore });
}

function badRequest(): Response {
  return reply(400, { status: "bad_request" });
}

export function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...noStore, ...headers } });
}
