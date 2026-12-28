/**
 * The SQLSTATE a write is refused with when it would cross a plan's cap, raised only by
 * supabase/migrations/20261226130000_a_cap_is_kept_by_the_database.sql. The app asks first,
 * so this is normally met only when two people act at once.
 */
export const planCapRefusal = "PLCAP";

/** What a failed write is reported as: the cap by name, or a save that went wrong. */
export function writeProblem(error: { code: string } | null): "plan_limit" | "failed" {
  return error?.code === planCapRefusal ? "plan_limit" : "failed";
}
