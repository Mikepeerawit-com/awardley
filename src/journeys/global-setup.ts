import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";

import type { TestProject } from "vitest/node";

import { assertLocalDatabaseAddress, assertNoProxyEnv } from "./local-db";

declare module "vitest" {
  export interface ProvidedContext {
    journeyBaseUrl: string;
  }
}

const rootDir = process.cwd();
const nextBin = path.join(rootDir, "node_modules", ".bin", "next");

/** Files copied from the checkout into the isolated build workspace. */
const rootConfigFiles = [
  "next.config.ts",
  "package.json",
  "tsconfig.json",
  "postcss.config.mjs",
  "components.json",
] as const;

const testOnlyFile = /\.(?:test|journey|contact-sheet|measure)\.tsx?$/;

type SpawnTracked = (
  args: string[],
  options: Omit<SpawnOptions, "detached">,
) => ChildProcess;

/**
 * Builds and starts the Next.js app in a disposable workspace under `.temp/` on a free
 * local port against the local test database, verifies it is healthy and talking to the
 * local stack, hands its URL to every journey file, and cleans up every child process
 * (build and server alike) and the temporary workspace on completion, error, or signal.
 */
export async function setup(project: TestProject): Promise<() => Promise<void>> {
  const env = project.config.env ?? {};

  // Refuse before touching anything if any proxy variable is active or if either the
  // caller's shell or `supabase status` points anywhere other than loopback.
  assertNoProxyEnv(process.env);
  assertNoProxyEnv(env);
  assertLocalDatabaseAddress("NEXT_PUBLIC_SUPABASE_URL (shell)", env.JOURNEYS_SHELL_SUPABASE_URL, {
    required: false,
  });
  assertLocalDatabaseAddress("SUPABASE_DB_URL (shell)", env.JOURNEYS_SHELL_DB_URL, {
    required: false,
  });

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseDbUrl = env.SUPABASE_DB_URL ?? process.env.SUPABASE_DB_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  const expectedMigrations =
    env.EXPECTED_SCHEMA_MIGRATIONS ?? process.env.EXPECTED_SCHEMA_MIGRATIONS;

  assertLocalDatabaseAddress("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl, { required: true });
  assertLocalDatabaseAddress("SUPABASE_DB_URL", supabaseDbUrl, { required: false });

  if (!anonKey || !serviceKey) {
    throw new Error(
      "Refusing to start journeys: local Supabase keys are missing. Run `supabase start`.",
    );
  }

  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Pin every external-service secret to empty string rather than leaving it undefined:
  // `@next/env` skips keys already present in `process.env`, so a developer's `.env.local`
  // cannot leak real Resend, Stripe or live-Supabase credentials into the journey server.
  // With `RESEND_API_KEY` and `EMAIL_FROM` blank, `announceOutcome` logs a warning and
  // makes no network call when a journey records an Item as won.
  const serverEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    ...(expectedMigrations ? { EXPECTED_SCHEMA_MIGRATIONS: expectedMigrations } : {}),
    APP_ORIGIN: baseUrl,
    HTTP_PROXY: "",
    HTTPS_PROXY: "",
    ALL_PROXY: "",
    http_proxy: "",
    https_proxy: "",
    all_proxy: "",
    NODE_USE_ENV_PROXY: "0",
    RESEND_API_KEY: "",
    EMAIL_FROM: "",
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    STRIPE_PRICE_ID: "",
    CRON_SECRET: "",
    SIGNUP_CODE: "",
    VERCEL: "",
    VERCEL_ENV: "",
  };

  // Coordinate teardown with in-flight setup: a termination signal sets `cancelled`
  // synchronously before any further spawn can occur, starts bounded shutdown (SIGTERM
  // with a forced SIGKILL deadline) before waiting on `setupDone` so a hung `next build`
  // cannot stall teardown, and tracks POSIX process groups independently of their leader
  // process so surviving workers are still reaped in the final sweep.
  const activeChildren = new Set<ChildProcess>();
  const activeGroups = new Set<number>();
  const activeServers = new Set<http.Server>();
  const abort = new AbortController();
  let workspaceDir: string | null = null;
  let cancelled = false;
  let cancelReason: string | null = null;
  let cleaning: Promise<void> | null = null;

  let resolveSetupDone!: () => void;
  const setupDone = new Promise<void>((resolve) => {
    resolveSetupDone = resolve;
  });

  const assertNotCancelled = () => {
    if (cancelled) {
      throw new Error(`Journey setup cancelled (${cancelReason ?? "interrupted"}).`);
    }
  };

  const spawnTracked: SpawnTracked = (args, options) => {
    assertNotCancelled();

    const child = spawn(nextBin, args, {
      ...options,
      detached: process.platform !== "win32",
    });

    activeChildren.add(child);
    if (process.platform !== "win32" && child.pid !== undefined) {
      // Retained even after the leader exits so orphaned workers in the group are still
      // checked and terminated during teardown.
      activeGroups.add(child.pid);
    }

    child.once("exit", () => {
      activeChildren.delete(child);
    });

    return child;
  };

  const stopTrackedProcesses = async () => {
    await Promise.all([
      ...[...activeChildren].map((child) => stopChild(child)),
      ...[...activeGroups].map(async (pgid) => {
        await stopProcessGroup(pgid);
        if (!isGroupAlive(pgid)) activeGroups.delete(pgid);
      }),
    ]);
  };

  const cleanupAll = (): Promise<void> => {
    if (cleaning !== null) return cleaning;

    cancelled = true;
    abort.abort();

    cleaning = (async () => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);

      // Start bounded shutdown (SIGTERM + SIGKILL timer) BEFORE awaiting `setupDone`, so
      // a `next build` ignoring SIGTERM is still killed and unblocks `setupDone`.
      await stopTrackedProcesses();

      await setupDone;

      // Final sweep after setup has exited: reap any remaining children or surviving
      // worker process groups, close any open server, and delete the temp workspace.
      await stopTrackedProcesses();
      await Promise.all([...activeServers].map((server) => closeServer(server)));

      if (workspaceDir !== null) {
        const dir = workspaceDir;

        workspaceDir = null;
        await rm(dir, { recursive: true, force: true });
      }
    })();

    return cleaning;
  };

  const handleSignal = (signal: NodeJS.Signals) => {
    cancelled = true;
    cancelReason = signal;
    abort.abort();

    void cleanupAll().finally(() => {
      process.kill(process.pid, signal);
    });
  };
  const onSigint = () => handleSignal("SIGINT");
  const onSigterm = () => handleSignal("SIGTERM");

  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);

  let setupError: unknown = null;

  try {
    workspaceDir = await createIsolatedWorkspace(assertNotCancelled, (created) => {
      workspaceDir = created;
    });

    // Always rebuild inside the isolated workspace using offline Google Fonts fixtures so
    // a stale `.next` directory can never mask edits, `.next` in the repo root is never
    // polluted with test settings or mock fonts, and no request reaches Google Fonts.
    await buildOffline(
      workspaceDir,
      serverEnv,
      spawnTracked,
      activeServers,
      assertNotCancelled,
    );

    // Preload a loopback-only network guard into `next start` so any accidental outbound
    // call (Frankfurter FX, Resend, Stripe, WeCom, or remote Supabase) fails locally
    // instead of reaching the internet.
    const guardPath = path.join(workspaceDir, "block-external-net.cjs");

    await writeFile(guardPath, loopbackGuardSource, "utf8");
    assertNotCancelled();

    const existingNodeOptions = (serverEnv.NODE_OPTIONS ?? "").trim();
    const startEnv: NodeJS.ProcessEnv = {
      ...serverEnv,
      NODE_OPTIONS: [existingNodeOptions, `--require=${guardPath}`]
        .filter(Boolean)
        .join(" "),
    };

    const serverChild = spawnTracked(["start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: workspaceDir,
      env: startEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const output: string[] = [];

    serverChild.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString("utf8")));
    serverChild.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString("utf8")));

    await waitForLocalServer(baseUrl, serverChild, () => output.join(""), abort.signal);
    assertNotCancelled();
  } catch (error) {
    setupError = error;
  } finally {
    resolveSetupDone();
  }

  if (setupError !== null) {
    await cleanupAll();
    throw setupError;
  }

  project.provide("journeyBaseUrl", baseUrl);

  return cleanupAll;
}

/**
 * Prepares a disposable build workspace under `.temp/` (gitignored, and nested beneath
 * the repo root so Turbopack resolves the repo's own `node_modules` without symlinks or
 * writing anything into the checkout's `.next/` directory).
 */
async function createIsolatedWorkspace(
  assertNotCancelled: () => void,
  onCreated: (workspace: string) => void,
): Promise<string> {
  assertNotCancelled();

  const tempRoot = path.join(rootDir, ".temp");

  await mkdir(tempRoot, { recursive: true });
  assertNotCancelled();

  const workspace = await mkdtemp(path.join(tempRoot, "journeys-"));

  // Register immediately so teardown removes it even if cancelled right after `mkdtemp`.
  onCreated(workspace);
  assertNotCancelled();

  for (const file of rootConfigFiles) {
    await copyFile(path.join(rootDir, file), path.join(workspace, file));
    assertNotCancelled();
  }

  const publicDir = path.join(rootDir, "public");

  if (existsSync(publicDir)) {
    await cp(publicDir, path.join(workspace, "public"), { recursive: true });
    assertNotCancelled();
  }

  const srcRoot = path.join(rootDir, "src");

  await cp(srcRoot, path.join(workspace, "src"), {
    recursive: true,
    filter: (candidate) => {
      const rel = path.relative(srcRoot, candidate);

      if (rel === "journeys" || rel.startsWith(`journeys${path.sep}`)) return false;
      if (rel === "test" || rel.startsWith(`test${path.sep}`)) return false;
      if (testOnlyFile.test(rel)) return false;

      return true;
    },
  });
  assertNotCancelled();

  await cp(
    path.join(rootDir, "supabase", "migrations"),
    path.join(workspace, "supabase", "migrations"),
    { recursive: true },
  );
  assertNotCancelled();

  return workspace;
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();

    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("Could not bind a free local port on 127.0.0.1."));
        return;
      }

      const { port } = address;

      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

type HealthBody = {
  status?: string;
  database?: string;
  databaseKind?: string | null;
  schema?: { behind?: number | null };
  tables?: { readable?: boolean };
};

/**
 * Waits until the built app answers `/api/health` and confirms it is talking to a healthy
 * local database (neither `live` nor `preview`). Fails immediately if the child exits or
 * setup is aborted.
 */
async function waitForLocalServer(
  baseUrl: string,
  child: ChildProcess,
  logs: () => string,
  signal: AbortSignal,
): Promise<void> {
  const deadline = performance.now() + 30_000;

  while (performance.now() < deadline) {
    if (signal.aborted) {
      throw new Error("Journey setup aborted while waiting for local server.");
    }

    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Built app exited before becoming ready (code=${String(child.exitCode)}, signal=${String(child.signalCode)}).\n${logs()}`,
      );
    }

    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
      });

      if (response.status >= 300 && response.status < 400) {
        throw new Error(
          `Refusing to run journeys: /api/health returned redirect ${String(response.status)} to ${response.headers.get("location") ?? "(missing Location)"}.`,
        );
      }

      const body = (await response.json()) as HealthBody;

      if (body.databaseKind !== null && body.databaseKind !== undefined) {
        throw new Error(
          `Refusing to run journeys: /api/health reported databaseKind=${String(body.databaseKind)}, not a local stack.`,
        );
      }

      if (
        body.database === "reachable" &&
        body.tables?.readable === true &&
        body.schema?.behind === 0
      ) {
        return;
      }
    } catch (error) {
      if (signal.aborted) {
        throw new Error("Journey setup aborted while waiting for local server.");
      }
      if (error instanceof Error && error.message.startsWith("Refusing to run journeys:")) {
        throw error;
      }
    }

    await abortableDelay(150, signal);
  }

  throw new Error(
    `Timed out waiting for built app at ${baseUrl}/api/health.\n${logs()}`,
  );
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // Group already exited.
  }
}

/**
 * Bounded shutdown of a POSIX process group independent of whether its leader already
 * exited: sends SIGTERM, polls liveness up to 5s, and escalates to SIGKILL if any worker
 * member survives.
 */
async function stopProcessGroup(pgid: number): Promise<void> {
  if (!isGroupAlive(pgid)) return;

  signalGroup(pgid, "SIGTERM");

  const termDeadline = performance.now() + 5_000;

  while (isGroupAlive(pgid) && performance.now() < termDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  if (!isGroupAlive(pgid)) return;

  signalGroup(pgid, "SIGKILL");

  const killDeadline = performance.now() + 1_000;

  while (isGroupAlive(pgid) && performance.now() < killDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Bounded shutdown of a direct child process (covers non-POSIX or pre-group exits). */
async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;

  await new Promise<void>((resolve) => {
    const forceKill = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }, 5_000);

    forceKill.unref();

    child.once("exit", () => {
      clearTimeout(forceKill);
      resolve();
    });

    child.kill("SIGTERM");
  });
}

async function closeServer(server: http.Server): Promise<void> {
  if (!server.listening) return;

  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/**
 * Runs `next build` inside `workspaceDir` using local offline fixtures for the two
 * `next/font/google` families in `src/app/layout.tsx` (Fira Sans and Fira Code).
 *
 * Next.js Turbopack honours `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` for the CSS lookup and
 * then fetches each `@font-face` `src: url(...)` itself; serving minimal `.woff2` bytes
 * from an ephemeral loopback server keeps the entire build strictly offline.
 */
async function buildOffline(
  workspaceDir: string,
  serverEnv: NodeJS.ProcessEnv,
  spawnTracked: SpawnTracked,
  activeServers: Set<http.Server>,
  assertNotCancelled: () => void,
): Promise<void> {
  assertNotCancelled();

  const fontServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "font/woff2" });
    res.end(Buffer.from("wOF2mock"));
  });

  activeServers.add(fontServer);

  const mockPath = path.join(workspaceDir, "google-fonts-mock.cjs");

  try {
    const fontPort = await new Promise<number>((resolve, reject) => {
      fontServer.once("error", reject);
      fontServer.listen(0, "127.0.0.1", () => {
        const address = fontServer.address();

        if (address === null || typeof address === "string") {
          reject(new Error("Could not bind a local port for offline font fixtures."));
          return;
        }

        resolve(address.port);
      });
    });

    assertNotCancelled();

    const face = (family: string, weight: number) =>
      `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weight}; font-display: swap; src: url(http://127.0.0.1:${fontPort}/${family.replace(/\s+/g, "-")}-${weight}.woff2) format("woff2"); }`;

    const mockedResponses = {
      "https://fonts.googleapis.com/css2?family=Fira+Sans:wght@400;500;600;700&display=swap": [
        "/* latin */",
        ...[400, 500, 600, 700].map((weight) => face("Fira Sans", weight)),
      ].join("\n"),
      "https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500&display=swap": [
        "/* latin */",
        ...[400, 500].map((weight) => face("Fira Code", weight)),
      ].join("\n"),
    };

    await writeFile(
      mockPath,
      `module.exports = ${JSON.stringify(mockedResponses)};\n`,
      "utf8",
    );

    assertNotCancelled();

    await new Promise<void>((resolve, reject) => {
      let build: ChildProcess;

      try {
        build = spawnTracked(["build"], {
          cwd: workspaceDir,
          env: {
            ...serverEnv,
            NEXT_FONT_GOOGLE_MOCKED_RESPONSES: mockPath,
          },
          stdio: "inherit",
        });
      } catch (error) {
        reject(error);
        return;
      }

      build.once("error", reject);
      build.once("exit", (code, signal) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `Offline \`next build\` failed (code=${String(code)}, signal=${String(signal)}).`,
            ),
          );
        }
      });
    });
  } finally {
    await rm(mockPath, { force: true });
    await closeServer(fontServer);
    activeServers.delete(fontServer);
  }
}

/**
 * Preloaded via `NODE_OPTIONS=--require=...` into the journey `next start` process so
 * every outbound `fetch` and `http`/`https` request to any non-loopback host fails
 * immediately on the local machine.
 */
const loopbackGuardSource = `"use strict";
const http = require("node:http");
const https = require("node:https");

const allowedHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function hostOf(input) {
  if (typeof input === "string") {
    try { return new URL(input).hostname.toLowerCase(); } catch { return ""; }
  }
  if (input instanceof URL) return input.hostname.toLowerCase();
  if (input && typeof input === "object") {
    if (typeof input.url === "string") return hostOf(input.url);
    if (input.socketPath) return "localhost";
    const raw = input.hostname || input.host || "localhost";
    return String(raw).replace(/:\\d+$/, "").toLowerCase();
  }
  return "";
}

function assertLoopback(target) {
  const host = hostOf(target);
  if (!allowedHosts.has(host)) {
    throw new Error("Blocked non-loopback outbound request from journey server: " + String(target && target.url ? target.url : target));
  }
}

function assertRequestArgsLoopback(first, second) {
  assertLoopback(first);
  if (second && typeof second === "object" && (second.hostname || second.host)) {
    assertLoopback(second);
  }
}

const origFetch = globalThis.fetch;
if (typeof origFetch === "function") {
  globalThis.fetch = async function guardedFetch(input, init) {
    assertLoopback(input);

    const requestedRedirect =
      (init && init.redirect) ||
      (typeof Request !== "undefined" && input instanceof Request
        ? input.redirect
        : "follow");

    if (requestedRedirect !== "follow") {
      return origFetch.call(this, input, init);
    }

    let currentInput = input;
    let currentInit = init ? { ...init, redirect: "manual" } : { redirect: "manual" };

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
          currentInit.method ||
          (typeof Request !== "undefined" && currentInput instanceof Request
            ? currentInput.method
            : "GET")
        ).toUpperCase();
        const switchToGet =
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) &&
            currentMethod === "POST");

        const nextHeaders = new Headers(
          currentInit.headers ||
            (typeof Request !== "undefined" && currentInput instanceof Request
              ? currentInput.headers
              : undefined),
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

    throw new Error("Too many redirects in guarded journey server fetch.");
  };
}

for (const mod of [http, https]) {
  const origRequest = mod.request;
  mod.request = function guardedRequest(first, ...rest) {
    assertRequestArgsLoopback(first, rest[0]);
    return origRequest.call(this, first, ...rest);
  };
  const origGet = mod.get;
  mod.get = function guardedGet(first, ...rest) {
    assertRequestArgsLoopback(first, rest[0]);
    return origGet.call(this, first, ...rest);
  };
}
`;

