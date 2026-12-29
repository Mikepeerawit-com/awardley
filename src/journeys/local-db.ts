/**
 * Refuses any database address that is not strictly `127.0.0.1` or `localhost`.
 *
 * Journeys create and delete real organisations, users, Tenders and Quotes through the
 * live app server. Pointing them at a preview or live Supabase project would pollute or
 * destroy real data, so every URL the runner reads — both from the caller's shell and
 * from `supabase status` — passes through this gate before anything is built or started.
 */

const allowedLocalHosts = new Set(["127.0.0.1", "localhost"]);

export function isLocalDatabaseAddress(raw: string | undefined): boolean {
  const trimmed = (raw ?? "").trim();

  if (trimmed === "") return false;

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  return allowedLocalHosts.has(parsed.hostname.toLowerCase());
}

export function assertLocalDatabaseAddress(
  variableName: string,
  raw: string | undefined,
  { required = true }: { required?: boolean } = {},
): void {
  const trimmed = (raw ?? "").trim();

  if (trimmed === "") {
    if (required) {
      throw new Error(
        `Refusing to start journeys: ${variableName} is empty. Start the local Supabase stack first.`,
      );
    }
    return;
  }

  if (!isLocalDatabaseAddress(trimmed)) {
    throw new Error(
      `Refusing to start journeys: ${variableName} must point at 127.0.0.1 or localhost, never a remote database.`,
    );
  }
}

const proxyEnvVars = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "NODE_USE_ENV_PROXY",
] as const;

/**
 * Refuses to start journeys when any proxy environment variable is active so local
 * loopback requests (health probe, Supabase, Next server, Chromium) cannot be routed
 * through an external proxy.
 */
export function assertNoProxyEnv(
  env: Record<string, string | undefined> = process.env,
): void {
  const active = proxyEnvVars.filter((name) => {
    const value = (env[name] ?? "").trim();

    if (value === "") return false;
    if (name === "NODE_USE_ENV_PROXY" && value === "0") return false;

    return true;
  });

  if (active.length > 0) {
    throw new Error(
      `Refusing to start journeys: proxy setting(s) active (${active.join(", ")}). Unset proxy environment variables so local traffic stays direct.`,
    );
  }
}
