import http from "node:http";
import https from "node:https";

import { assertNoProxyEnv } from "./local-db";

/**
 * Vitest worker network guard for the `journeys` project.
 *
 * Refuses active proxy settings and ensures fixture helpers and test code running in
 * the Vitest Node worker can only reach loopback hosts (`127.0.0.1`, `localhost`, `::1`),
 * validating every redirect hop so a local endpoint redirecting externally cannot bypass
 * the initial URL check.
 */

assertNoProxyEnv(process.env);

const allowedHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function hostOf(input: unknown): string {
  if (typeof input === "string") {
    try {
      return new URL(input).hostname.toLowerCase();
    } catch {
      return "";
    }
  }

  if (input instanceof URL) {
    return input.hostname.toLowerCase();
  }

  if (input !== null && typeof input === "object") {
    const obj = input as {
      url?: unknown;
      socketPath?: unknown;
      hostname?: unknown;
      host?: unknown;
    };

    if (typeof obj.url === "string") return hostOf(obj.url);
    if (obj.socketPath) return "localhost";

    const raw = obj.hostname ?? obj.host ?? "localhost";

    return String(raw).replace(/:\d+$/, "").toLowerCase();
  }

  return "";
}

function assertLoopback(target: unknown): void {
  const host = hostOf(target);

  if (!allowedHosts.has(host)) {
    const label =
      target !== null && typeof target === "object" && "url" in target
        ? String((target as { url: unknown }).url)
        : String(target);

    throw new Error(`Blocked non-loopback outbound request from journey worker: ${label}`);
  }
}

function assertRequestArgsLoopback(first: unknown, second: unknown): void {
  assertLoopback(first);

  if (
    second !== null &&
    typeof second === "object" &&
    ("hostname" in second || "host" in second)
  ) {
    assertLoopback(second);
  }
}

const guardInstalledKey = Symbol.for("awardley.journeys.workerLoopbackGuard");
const globalState = globalThis as Record<PropertyKey, unknown>;

if (!globalState[guardInstalledKey]) {
  globalState[guardInstalledKey] = true;

  const origFetch = globalThis.fetch;

  if (typeof origFetch === "function") {
    globalThis.fetch = async function guardedWorkerFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      assertLoopback(input);

      const requestedRedirect =
        init?.redirect ?? (input instanceof Request ? input.redirect : "follow");

      if (requestedRedirect !== "follow") {
        return origFetch.call(this, input, init);
      }

      let currentInput: RequestInfo | URL = input;
      let currentInit: RequestInit = init
        ? { ...init, redirect: "manual" }
        : { redirect: "manual" };

      for (let hop = 0; hop < 20; hop += 1) {
        const response = await origFetch.call(this, currentInput, currentInit);
        const location = response.headers.get("location");

        if (
          (response.status === 301 ||
            response.status === 302 ||
            response.status === 303 ||
            response.status === 307 ||
            response.status === 308) &&
          location
        ) {
          const baseUrl =
            typeof currentInput === "string"
              ? currentInput
              : currentInput instanceof URL
                ? currentInput.href
                : currentInput.url;
          const nextUrl = new URL(location, baseUrl).href;

          assertLoopback(nextUrl);

          const currentMethod = (
            currentInit.method ??
            (currentInput instanceof Request ? currentInput.method : "GET")
          ).toUpperCase();
          const switchToGet =
            response.status === 303 ||
            ((response.status === 301 || response.status === 302) &&
              currentMethod === "POST");

          const nextHeaders = new Headers(
            currentInit.headers ??
              (currentInput instanceof Request ? currentInput.headers : undefined),
          );

          if (switchToGet) {
            nextHeaders.delete("content-length");
            nextHeaders.delete("content-type");
          }

          currentInput = nextUrl;
          currentInit = {
            ...currentInit,
            method: switchToGet ? "GET" : currentMethod,
            headers: nextHeaders,
            body: switchToGet ? undefined : currentInit.body,
            redirect: "manual",
          };
          continue;
        }

        return response;
      }

      throw new Error("Too many redirects in guarded journey worker fetch.");
    };
  }

  for (const mod of [http, https]) {
    const origRequest = mod.request;
    const origGet = mod.get;

    mod.request = ((...args: Parameters<typeof http.request>) => {
      assertRequestArgsLoopback(args[0], args[1]);

      return origRequest.apply(mod, args);
    }) as typeof mod.request;

    mod.get = ((...args: Parameters<typeof http.get>) => {
      assertRequestArgsLoopback(args[0], args[1]);

      return origGet.apply(mod, args);
    }) as typeof mod.get;
  }
}
