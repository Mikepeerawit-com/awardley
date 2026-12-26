/**
 * The SQLSTATE the database raises when a write would cross a cap on the organisation's
 * plan. Raised by the triggers in
 * supabase/migrations/20261226000000_a_cap_is_kept_by_the_database.sql, and by nothing
 * else, so a write that comes back with it is a `plan_limit` rather than a failed save.
 *
 * The app asks about the cap before it writes, so this is normally met only when two
 * people act at once and the second finds the room gone.
 */
export const planCapRefusal = "PLCAP";

/** What a failed write is reported as: the cap by name, or a save that went wrong. */
export function writeProblem(error: { code: string } | null): "plan_limit" | "failed" {
  return error?.code === planCapRefusal ? "plan_limit" : "failed";
}
