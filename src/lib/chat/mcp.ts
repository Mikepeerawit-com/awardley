import "server-only";

import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { bodyUpTo, empty, reportFault } from "@/lib/chat/bot-request";
import { callerOf, readerOf, type Caller } from "@/lib/chat/caller";
import { route } from "@/lib/chat/connection";
import { chatListFor } from "@/lib/chat/list";
import { InvalidRunInstantError, runInstantFrom } from "@/lib/run-instant";
import { createServiceClient } from "@/lib/supabase/service-client";

/** What one call may carry, in bytes. */
const largestBody = 8_192;

/** All that the protocol's own code is handed of a request. Neither of the two locks is in it. */
const passedOn = ["accept", "content-type", "mcp-protocol-version", "mcp-method", "mcp-name"];

const tool = "my_open_work";

type Answer = { status: "ok" | "not_connected" | "busy"; text: string };

/**
 * The assistant's address, `/api/mcp` (ADR-0046): one tool over MCP, with no session.
 *
 * Who is calling is settled before the body is read, and whoever is nobody gets a bare 404: not
 * the method that would work, and not whether anything is switched on. The rest is the
 * protocol's, and `mcp-handler`'s to keep.
 */
export async function answerAssistant(request: Request): Promise<Response> {
  const caller = callerOf(request);

  if (caller === null) return empty(404);
  if (request.method !== "POST") return empty(405, { Allow: "POST" });

  try {
    const at = runInstantFrom(request);
    const body = await bodyUpTo(largestBody, request);

    if (body === null) return empty(413);

    const response = await serverFor(caller, at)(
      new Request(request.url, {
        method: "POST",
        headers: passedOn.flatMap((name): [string, string][] => {
          const value = request.headers.get(name);

          return value === null ? [] : [[name, value]];
        }),
        body,
        signal: request.signal,
      }),
    );

    response.headers.set("Cache-Control", "no-store");

    return response;
  } catch (error) {
    if (error instanceof InvalidRunInstantError) return empty(400);

    reportFault("could not answer the assistant", error);

    return empty(500);
  }
}

/** Made for one call and for who makes it, so there is nothing for two calls to share. */
function serverFor(caller: Caller, at: Date): (request: Request) => Promise<Response> {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        tool,
        {
          title: "My open work",
          description:
            "The prices the connected person still owes and the client requests they own, " +
            "as a finished text to pass on as it is.",
          inputSchema: z.strictObject({}),
          outputSchema: z.strictObject({ status: z.enum(["ok", "not_connected", "busy"]) }),
          annotations: { readOnlyHint: true },
        },
        async () => {
          const { status, text } = await logged(at, () => myOpenWork(caller, at));

          return { content: [{ type: "text", text }], structuredContent: { status } };
        },
      );
    },
    {
      serverInfo: { name: "awardley", version: "1.0.0" },
      capabilities: { tools: { listChanged: false } },
      maxSubscriptions: 0,
      telemetry: false,
    },
  );
}

/**
 * `not_connected` is one answer for a secret that is nobody's, somebody who took the connection
 * away, and somebody whose place in the organisation or whose account has ended.
 */
async function myOpenWork(caller: Caller, at: Date): Promise<Answer> {
  if (!(await isWithinLimit(caller, at))) {
    return { status: "busy", text: "Please try again in a minute." };
  }

  const reader = await readerOf(caller);

  if (reader === null) return notConnected;

  const text = await chatListFor(reader, at);

  // Asked once more now that the list is read, so that it goes to who the secret belongs to now.
  const still = await readerOf(caller);

  return still?.userId === reader.userId && still.orgId === reader.orgId
    ? { status: "ok", text }
    : notConnected;
}

const notConnected: Answer = { status: "not_connected", text: "not_connected" };

/** The numbers and the counting are `count_chat_call()`'s, as the sign-in limit's are. */
async function isWithinLimit({ secretHash }: Caller, at: Date): Promise<boolean> {
  const { data, error } = await createServiceClient().rpc("count_chat_call", {
    p_route: route,
    p_secret_hash: secretHash,
    p_at: at.toISOString(),
  });

  if (error) throw error;

  return data === true;
}

/**
 * One line a call: when, which tool, and whether it worked. Nothing about who asked or what they
 * were told. What is thrown ends up in the answer, so a fault leaves here as one fixed sentence.
 */
async function logged(at: Date, answer: () => Promise<Answer>): Promise<Answer> {
  const log = (worked: boolean) =>
    console.info("Chat: a tool was called.", { at: at.toISOString(), tool, worked });

  try {
    const given = await answer();

    log(given.status === "ok");

    return given;
  } catch (error) {
    log(false);
    reportFault("could not answer the assistant", error);

    throw new Error("Awardley could not answer.");
  }
}
