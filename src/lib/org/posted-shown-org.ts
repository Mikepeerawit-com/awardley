import "server-only";

import { redirect } from "next/navigation";

import { shownOrgField } from "./shown-org";

/**
 * Which organisation the form behind an action says it was drawn for, for `shownElsewhere` to
 * compare. A form says it once; anything else is an empty string, which is no organisation's id.
 *
 * **A form that does not say it is on a page from an earlier version of the app**, left open
 * since, and no form at all is taken for the same. Its organisation cannot be known, so nothing
 * is saved. Such a page can only say what it was sent with, and shows the key of any newer
 * sentence, so the reader is taken to a page of this version that explains.
 */
export function postedShownOrg(formData: FormData | undefined): string {
  const posted = formData?.getAll(shownOrgField) ?? [];

  if (posted.length === 0) redirect("/out-of-date");

  return posted.length === 1 && typeof posted[0] === "string" ? posted[0] : "";
}
