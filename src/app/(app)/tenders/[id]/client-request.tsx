import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { RequestScreen } from "@/components/request/request-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { loadTenderScreen, type TenderScreenData } from "@/lib/tenders/tender-screen";

/**
 * Screen 5: one client request (ADR-0045), at its own address and under a price that was opened
 * from a reminder.
 *
 * The Owner and everybody else are handed two different shapes by the loader (ADR-0020), so
 * what a colleague may not see is not in this page to be hidden.
 */
export async function ClientRequest({
  id,
  item,
  people = null,
  mustHaveItem = false,
  mustHaveQuote = null,
}: {
  id: string;
  /** The item to open. */
  item: string | null;
  /** The item whose box of people to open. */
  people?: string | null;
  /** The address is that of the item, so without the item there is nothing at it. */
  mustHaveItem?: boolean;
  /**
   * The address is that of a price of the item. Looked for among the prices this reader was
   * given, so a colleague's and one that never was are the same answer (ADR-0044).
   */
  mustHaveQuote?: string | null;
}) {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const view = await loadTenderScreen(id, user, store);
  const { tender } = view;

  if (!tender) notFound();
  if (mustHaveItem && !tender.items.some((one) => one.id === item)) notFound();
  if (mustHaveQuote !== null && !quotesOf(view, item).some((one) => one.id === mustHaveQuote)) {
    notFound();
  }

  return (
    <PageOrg orgId={user.orgId}>
      <RequestScreen
        view={{ ...view, tender }}
        readerId={user.id}
        asked={{ item, people }}
        today={todayIn(view.timezone, runInstantFromHeaders(await headers()))}
      />
    </PageOrg>
  );
}

function quotesOf(view: TenderScreenData, itemId: string | null) {
  return view.screen === "comparison"
    ? (view.sheet.items.find((one) => one.id === itemId)?.quotes ?? [])
    : (view.items.find((one) => one.id === itemId)?.yourQuotes ?? []);
}
