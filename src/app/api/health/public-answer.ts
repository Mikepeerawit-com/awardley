/**
 * What `/api/health` tells a caller who holds no secret (#230).
 *
 * Whether the app is up, and which fault it has if it is not — never the detail of the
 * fault. The error texts, the origin, the sender's address and the name of the table
 * probed are for whoever can act on them.
 *
 * It is more than the status word because the deployment checks read it without a secret:
 * every field kept here is one `.github/scripts/` decides on, or prints. The migration
 * versions give nothing away, being file names in a public repository.
 *
 * **An allowlist, field by field, and no nested object is ever spread.** A field added to
 * the full answer stays private until somebody names it here.
 */
const publicFields = {
  status: true,
  database: true,
  databaseKind: true,
  schema: ["expected", "applied", "behind"],
  tables: ["readable"],
  appOrigin: ["configured"],
  email: ["configured"],
  // Last because it is long: a reader who prints only the start still sees the rest.
  appliedMigrations: true,
} as const;

type Fields = Record<string, unknown>;

export function publicAnswer(body: Fields): Fields {
  const answer: Fields = {};

  for (const [name, allowed] of Object.entries(publicFields)) {
    const value = body[name];

    if (value === undefined) continue;

    answer[name] = allowed === true ? value : only(allowed, value as Fields);
  }

  return answer;
}

function only(names: readonly string[], from: Fields): Fields {
  return Object.fromEntries(
    names.filter((name) => from[name] !== undefined).map((name) => [name, from[name]]),
  );
}
