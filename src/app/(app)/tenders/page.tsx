import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { ListScreen } from "@/components/tenders/list-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { listMembers } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";
import { shortNames } from "@/lib/org/short-names";
import { noPlan } from "@/lib/plan/plan";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { listWorklist } from "@/lib/tenders/worklist";
import { parseWorklistFilter } from "@/lib/tenders/worklist-filter";

/**
 * Screen 2: the tender list, and the app's home.
 *
 * It is a **worklist, not a report**. It is grouped by whose move it is (ADR-0045), with
 * Submission Missed pinned above, and every Tender appears in exactly one group, which is what
 * makes it a list of jobs: a row in two places is something to read, not something to do.
 *
 * Nothing on this screen is stored. All of it is derived on every read, against the day it is
 * **in the org's timezone**, resolved once here from an injected instant (ADR-0010). Vercel
 * runs UTC, so a server-local boundary would roll the day seven hours early and turn this
 * screen red the previous afternoon.
 */
export default async function TendersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const store = await cookies();
  // Free: `(app)/layout.tsx` has already asked and `currentUser` is wrapped in React
  // `cache()`, so this is answered from the request rather than the network.
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const [{ timezone, plan }, members] = await Promise.all([
    orgSettingsOf(user.orgId),
    listMembers(user.orgId),
  ]);
  const today = todayIn(timezone, runInstantFromHeaders(await headers()));
  // The whole filter comes off the URL, so this screen holds no state of its own and a
  // narrowed list is a link somebody can be sent. `user.id` is the half that must *not*
  // travel: "mine" has to mean whoever is reading, not whoever shared it.
  const filter = parseWorklistFilter(await searchParams);
  const worklist = await listWorklist(today, user.orgId, store, {
    filter,
    viewerId: user.id,
    members,
    priceSheet: plan === noPlan ? "unread" : plan.moneyLayer ? "yes" : "no",
  });

  return (
    <PageOrg orgId={user.orgId}>
      <ListScreen
        filter={filter}
        worklist={worklist}
        names={shortNames(members)}
        today={today}
        timezone={timezone}
      />
    </PageOrg>
  );
}
