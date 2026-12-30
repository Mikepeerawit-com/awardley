import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { RequestScreen } from "@/components/request/request-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";

/**
 * Screen 5: one client request (ADR-0045).
 *
 * The Owner and everybody else are handed two different shapes by the loader (ADR-0020), so
 * what a colleague may not see is not in this page to be hidden.
 *
 * The address says which item to open (`item`) and whose box of people to open (`people`),
 * which is how the work list's buttons lead to where the step is done.
 */
export default async function TenderPage({
  params,
  searchParams,
}: PageProps<"/tenders/[id]">) {
  const [{ id }, asked, store] = await Promise.all([params, searchParams, cookies()]);
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const view = await loadTenderScreen(id, user.id, store);
  const { tender } = view;

  if (!tender) notFound();

  return (
    <RequestScreen
      view={{ ...view, tender }}
      readerId={user.id}
      asked={{ item: one(asked.item), people: one(asked.people) }}
      today={todayIn(view.timezone, runInstantFromHeaders(await headers()))}
    />
  );
}

function one(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}
