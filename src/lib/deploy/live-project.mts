/**
 * Which Supabase project is the live one, and whether a deployment is allowed near it.
 *
 * Previews have their own Supabase project with made-up data and hold no live keys
 * (ADR-0043). Nothing about a set of environment variables says so by itself, so this
 * module is where the separation is written down once and asked three times: by
 * `next.config.ts`, which refuses to build a deployment that breaks it; by `/api/health`,
 * which says which kind of database is really being talked to; and by
 * `scripts/seed-preview.mjs`, which refuses to write made-up rows into the live one.
 *
 * The environment, the live project's ref and the one network call are arguments, and no
 * message ever carries a variable's value. `.mts` so that plain Node can import it from the
 * seed script without a build.
 */

/**
 * The project ref of the LIVE Supabase project: the 20 lowercase letters in its address,
 * `https://<ref>.supabase.co`. Not a secret: it names the project and opens nothing.
 *
 * If this were empty, every Vercel build would fail, `/api/health` could not name a
 * database kind, and the seed script would refuse to run. That is deliberate: with no live
 * project to compare against, every answer below would be a guess, and a guess that comes
 * out as "preview" is the one that writes to customers' data.
 */
export const LIVE_SUPABASE_PROJECT_REF: string = "jelbliafsgpcyfqfbqjv";

/** Which database a deployment talks to, in the two words anybody outside may know. */
export type DatabaseKind = "live" | "preview";

type Environment = Record<string, string | undefined>;

const refShape = /^[a-z0-9]{20}$/;

/**
 * Whether the constant above can be compared with. A pasted address, a stray capital or
 * a trailing space would equal no project at all, and so report the live one as a
 * preview: a malformed ref has to be as loud as a missing one.
 */
export function isProjectRef(ref: string): boolean {
  return refShape.test(ref);
}

/**
 * The project an address belongs to, or `null` when it does not say: the local stack, a
 * custom domain, a typo. Callers treat `null` as "unknown", never as "not the live one".
 */
export function projectRefOfAddress(address: string | undefined): string | null {
  let url: URL;

  try {
    url = new URL((address ?? "").trim());
  } catch {
    return null;
  }

  const ref = /^([^.]+)\.supabase\.co$/.exec(url.hostname)?.[1];

  return url.protocol === "https:" && ref !== undefined && isProjectRef(ref) ? ref : null;
}

/**
 * The project a key belongs to, where its format says. The older `anon` and
 * `service_role` keys are JWTs with the ref in their payload; the newer `sb_secret_…` and
 * `sb_publishable_…` ones are opaque, and answer `null`, which means "ask the project"
 * ({@link refuseMixedDeployment}) and never "fine".
 */
export function projectRefOfKey(key: string | undefined): string | null {
  const parts = (key ?? "").trim().split(".");

  if (parts.length !== 3) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      ref?: unknown;
    } | null;

    return typeof payload?.ref === "string" ? payload.ref : null;
  } catch {
    return null;
  }
}

/** Live, preview, or `null` when that cannot be known — including while the ref is unset. */
export function databaseKind(
  address: string | undefined,
  liveRef: string = LIVE_SUPABASE_PROJECT_REF,
): DatabaseKind | null {
  const ref = projectRefOfAddress(address);

  if (ref === null || !isProjectRef(liveRef)) return null;

  return ref === liveRef ? "live" : "preview";
}

/** Everything the app needs to reach Supabase. A preview without one is not a preview. */
const supabaseVariables = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

/** Not secrets, the same words in every project, and so nothing to prove anything by. */
const sayNothing = new Set(["POSTGRES_USER", "POSTGRES_DATABASE"]);

/**
 * What a preview has no use for, whoever's it is, and why. The app reads neither database
 * address; they are here because they are the names database tools hand out by habit.
 */
const neverOnPreview = {
  DATABASE_URL: "nothing in the app reads it",
  DIRECT_URL: "nothing in the app reads it",
  STRIPE_WEBHOOK_SECRET: "no webhook reaches a preview",
  CRON_SECRET: "a preview runs no scheduled job",
  RESEND_API_KEY: "a preview must not be able to send email",
};

/**
 * Whether a connection setting shows, in itself, that it is this project's: it has the ref
 * in an address, a pooler user name or a JWT, and has no other project's.
 */
function belongsTo(ref: string, value: string): boolean {
  const keyRef = projectRefOfKey(value);

  if (keyRef !== null) return keyRef === ref;

  const named = [
    ...value.matchAll(/([a-z0-9]{20})\.supabase\.(?:co|com)\b/gi),
    ...value.matchAll(/\bpostgres\.([a-z0-9]{20})\b/gi),
  ].map((match) => match[1].toLowerCase());

  return named.length > 0 && named.every((name) => name === ref);
}

/**
 * The first thing wrong with this deployment's environment, as one sentence naming the
 * variable and never its value — or `null` when nothing in it is wrong on its face. A
 * preview's keys still have to be asked about: {@link refuseMixedDeployment} does both.
 *
 * Local builds and CI are not Vercel and are not affected; `development` is what
 * `vercel dev` and `vercel env pull` write on somebody's own machine. A Vercel build that
 * does not say which kind it is gets refused rather than waved through — and it is known
 * for one by `directory` too, because with "Automatically expose System Environment
 * Variables" switched off, `VERCEL` and `VERCEL_ENV` are both missing and the environment
 * looks exactly like a laptop's. Vercel builds in `/vercel/path0`.
 */
export function deploymentFault(
  env: Environment,
  liveRef: string = LIVE_SUPABASE_PROJECT_REF,
  directory: string = process.cwd(),
): string | null {
  const target = said(env, "VERCEL_ENV");

  if (!/^\/vercel(\/|$)/.test(directory)) {
    if (target === "development" || (target === "" && said(env, "VERCEL") === "")) return null;
  }

  if (target !== "preview" && target !== "production") {
    return 'VERCEL_ENV does not say whether this Vercel build is a preview or production, so switch on "Automatically expose System Environment Variables" in the Vercel project.';
  }

  if (!isProjectRef(liveRef)) {
    return "LIVE_SUPABASE_PROJECT_REF in src/lib/deploy/live-project.mts is not filled in with the live project's 20-character ref, so this build cannot tell the live database from the preview one.";
  }

  const kind = databaseKind(env.NEXT_PUBLIC_SUPABASE_URL, liveRef);

  if (target === "production") {
    return kind === "live"
      ? null
      : "NEXT_PUBLIC_SUPABASE_URL does not point at the live Supabase project, and this is a production build.";
  }

  for (const name of supabaseVariables) {
    if (said(env, name) === "") {
      return `${name} is not set for Preview, and a preview needs its own Supabase project.`;
    }
  }

  if (kind === "live") {
    return "NEXT_PUBLIC_SUPABASE_URL points at the live Supabase project, and a preview must use the preview project.";
  }

  if (kind === null) {
    return "NEXT_PUBLIC_SUPABASE_URL is not the https://<ref>.supabase.co address of a Supabase project, so this preview cannot be shown to be off the live one.";
  }

  const ref = projectRefOfAddress(env.NEXT_PUBLIC_SUPABASE_URL);

  for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
    const keyRef = projectRefOfKey(env[name]);

    if (keyRef !== null && keyRef !== ref) {
      return `${name} belongs to a different Supabase project than NEXT_PUBLIC_SUPABASE_URL.`;
    }
  }

  // The app reads none of these, so a preview loses nothing by not having them. One that
  // does not say whose it is — a bare password, an opaque key — is refused with the ones
  // that name another project: silence is what a live credential would answer too.
  for (const name of Object.keys(env).sort()) {
    if (!/^(NEXT_PUBLIC_)?(POSTGRES|SUPABASE)_/.test(name)) continue;
    if ((supabaseVariables as readonly string[]).includes(name) || sayNothing.has(name)) continue;

    const value = said(env, name);

    if (value !== "" && !belongsTo(ref!, value)) {
      return `${name} does not show that it belongs to the preview's own Supabase project, and nothing in the app reads it, so remove it from Preview.`;
    }
  }

  // Asked for as a test key rather than checked for being a live one, so that a format
  // nobody here has met is refused too. Secret and restricted keys both move real money.
  const stripeKey = said(env, "STRIPE_SECRET_KEY");

  if (stripeKey !== "" && !/^(sk|rk)_test_/.test(stripeKey)) {
    return "STRIPE_SECRET_KEY is not a Stripe test key, and a preview may only hold a test one.";
  }

  for (const [name, reason] of Object.entries(neverOnPreview)) {
    if (said(env, name) !== "") return `${name} is set for Preview, and ${reason}.`;
  }

  return null;
}

/**
 * Stops the build on a fault in the environment, and on a preview also asks the preview
 * project whether the two keys are its own — the only thing that can answer for a key
 * whose format does not say.
 *
 * Nothing is sent until {@link deploymentFault} has shown the address is not the live one.
 *
 * @throws with one sentence naming the variable, never its value.
 */
export async function refuseMixedDeployment(
  env: Environment,
  liveRef: string = LIVE_SUPABASE_PROJECT_REF,
  request: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> {
  const fault = deploymentFault(env, liveRef) ?? (await keyFault(env, request));

  if (fault !== null) throw new Error(fault);
}

async function keyFault(
  env: Environment,
  request: typeof globalThis.fetch,
): Promise<string | null> {
  if (said(env, "VERCEL_ENV") !== "preview") return null;

  const address = `https://${projectRefOfAddress(env.NEXT_PUBLIC_SUPABASE_URL)}.supabase.co`;
  const noAnswer =
    "NEXT_PUBLIC_SUPABASE_URL did not answer whether this preview's keys are its own; check the preview project is not paused, then redeploy.";

  // A key nobody issued goes first. If that is let in, being let in proves nothing about
  // the real ones, and the check would be one that cannot fail (ADR-0016).
  const control = await accepts(address, "not-a-key-of-any-project", request);

  if (control === null) return noAnswer;
  if (control) {
    return "NEXT_PUBLIC_SUPABASE_URL accepts a made-up key, so it cannot show that this preview's keys are its own.";
  }

  for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
    const accepted = await accepts(address, said(env, name), request);

    if (accepted === null) return noAnswer;
    if (!accepted) {
      return `${name} is not a key of the Supabase project NEXT_PUBLIC_SUPABASE_URL points at.`;
    }
  }

  return null;
}

/**
 * Whether the project lets this key in, or `null` when it gave no usable answer. The auth
 * settings are asked because every key may read them and they hold no data. A redirect is
 * an error rather than followed: the key must not travel to a second address.
 */
async function accepts(
  address: string,
  key: string,
  request: typeof globalThis.fetch,
): Promise<boolean | null> {
  try {
    const { status } = await request(`${address}/auth/v1/settings`, {
      headers: { apikey: key },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });

    if (status === 200) return true;

    return status === 401 || status === 403 ? false : null;
  } catch {
    // Dropped on purpose: what was thrown may quote the header.
    return null;
  }
}

function said(env: Environment, name: string): string {
  return (env[name] ?? "").trim();
}
