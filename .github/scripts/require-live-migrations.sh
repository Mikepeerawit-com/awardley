#!/usr/bin/env bash
#
# Fail a pull request that adds a migration the live database does not hold yet.
#
# Previews have their own database (ADR-0043), so a green "Preview schema" says nothing
# about the live one. Merging first leaves production running against a schema it cannot
# read, so this asks production, through the public /api/health, whether each migration
# this pull request adds is already there. No credential: production is public by design.
#
# It reads `appliedMigrations`, the whole list, and not `schema.applied`, which is only the
# newest version held: with two pull requests open, the later one landing would make the
# earlier one look applied. `require-live-migrations.test.ts` produces that, and every
# other failure below, against a real repository and a real server.
#
# Inputs, all environment:
#   BASE_REVISION      required. The tip of the branch being merged into.
#   HEAD_REVISION      required. The pull request's commit. Its files are only listed, never
#                      checked out or run. The ones added since the merge base are its own.
#   HEALTH_ORIGIN      required. Production's public origin.
#   GITHUB_OUTPUT      optional. Gets a one-line `summary=` for the commit status.
#   PROBE_RETRY_DELAY  optional, default 5 (seconds), as in probe-health.sh.

set -uo pipefail

: "${BASE_REVISION:?BASE_REVISION is required}"
: "${HEAD_REVISION:?HEAD_REVISION is required}"
: "${HEALTH_ORIGIN:?HEALTH_ORIGIN is required}"

max_attempts=3
retry_delay="${PROBE_RETRY_DELAY:-5}"
url="${HEALTH_ORIGIN%/}/api/health"

# Cut at the 140 characters GitHub keeps of a status description, as in probe-health.sh.
write_summary() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf 'summary=%s\n' "$(printf '%s' "$1" | tr -d '\n' | cut -c1-140)" >>"$GITHUB_OUTPUT"
  fi
}

pass() {
  echo "::notice::$1"
  write_summary "$1"
  exit 0
}

fail() {
  echo "::error::$1${2:+ }${2:-}"
  write_summary "$1"
  exit 1
}

# An existing migration is history: every database that has it has run it as it was, and
# none will run it again. So anything but an added file is refused — `a` in lower case is
# git for "all but added", and without renames a rename is a removal and an addition.
if ! touched=$(git -c core.quotePath=false diff --no-renames --diff-filter=a --name-only \
  "${BASE_REVISION}...${HEAD_REVISION}" -- ':(top,glob)supabase/migrations/*.sql'); then
  fail "Could not work out which migrations this pull request touches." \
    "git could not compare ${HEAD_REVISION} with ${BASE_REVISION}. The checkout needs full history (fetch-depth: 0)."
fi

if [ -n "$touched" ]; then
  first=${touched%%$'\n'*}
  fail "This pull request changes, renames or deletes an existing migration: ${first##*/}." \
    "Databases that already ran it will not run it again. Put it back as it was, and make the change in a new migration."
fi

# `--no-renames`: a migration given a new version is a new migration to the database,
# whatever git thinks of it. The exit status is checked, because a diff that could not be
# made is an empty list too, and an empty list passes.
if ! added=$(git -c core.quotePath=false diff --no-renames --diff-filter=A --name-only \
  "${BASE_REVISION}...${HEAD_REVISION}" -- ':(top,glob)supabase/migrations/*.sql'); then
  fail "Could not work out which migrations this pull request adds." \
    "git could not compare ${HEAD_REVISION} with ${BASE_REVISION}. The checkout needs full history (fetch-depth: 0)."
fi

if [ -z "$added" ]; then
  pass "This pull request adds no migration, so the live database has nothing to catch up on."
fi

echo "Adds:"
echo "$added"

# The database records a version, not a file. A second file under a version it already has
# is never run, and would be reported here as applied. So a version may be used once: not
# by anything already on the base branch, and not twice in this pull request.
if ! existing=$(git -c core.quotePath=false ls-tree --full-tree --name-only \
  "$BASE_REVISION" -- supabase/migrations/); then
  fail "Could not list the migrations on ${BASE_REVISION}."
fi

versions=$(printf '%s\n' "$existing" | sed -e 's|.*/||' -e 's|_.*||')

while IFS= read -r file; do
  name=${file##*/}
  version=${name%%_*}

  if printf '%s\n' "$versions" | grep -qxF -- "$version"; then
    fail "${name} reuses version ${version}, which another migration already has, so its SQL would never run." \
      "Give it a new timestamp."
  fi

  versions="${versions}
${version}"
done <<<"$added"

echo "Asking ${url}"

# As in probe-health.sh: retry a connection that never opened, never an answer.
attempt=1
while true; do
  response=$(curl -sS --max-time 30 -w '\n%{http_code}' "$url" 2>&1) && break

  if [ "$attempt" -ge "$max_attempts" ]; then
    fail "Production did not answer after ${attempt} attempts, so its migrations are unknown." \
      "curl said: ${response}"
  fi

  attempt=$((attempt + 1))
  sleep "$retry_delay"
done

code=$(printf '%s' "$response" | tail -n1)
body=$(printf '%s' "$response" | sed '$d')

# Only a healthy answer counts. A redirect or an error is not production speaking for its
# database, whatever its body says, and a production that is unwell is no moment to merge a
# schema change.
if [ "$code" != "200" ]; then
  fail "Production answered ${code}, so what it says about its migrations does not count." \
    "Open ${url} and fix what it names first."
fi

if ! printf '%s' "$body" | jq -e '(.appliedMigrations | type) == "array"' >/dev/null 2>&1; then
  fail "Production did not say which migrations it holds (it answered ${code})." \
    "Either it is down, or the deployed version is older than the one that lists them. ${url}"
fi

kind=$(printf '%s' "$body" | jq -r '.databaseKind // "null"')

if [ "$kind" != "live" ]; then
  fail "Production does not say it is on the live database (databaseKind '${kind}'), so its list proves nothing." \
    "See LIVE_SUPABASE_PROJECT_REF in src/lib/deploy/live-project.mts."
fi

missing=""
while IFS= read -r file; do
  name=${file##*/}
  version=${name%%_*}

  if ! printf '%s' "$body" | jq -e --arg v "$version" '.appliedMigrations | index($v) != null' >/dev/null; then
    missing="${missing:+${missing}, }${name}"
  fi
done <<<"$added"

if [ -n "$missing" ]; then
  fail "The live database does not hold: ${missing}." \
    "Run \`supabase db push\` against the live project before merging, then re-run this job — README.md, Deploying step 2."
fi

pass "The live database already holds every migration this pull request adds."
