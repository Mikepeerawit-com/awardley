import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { PriceSheetScreen } from "@/components/price-sheet/price-sheet-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";

export default async function PriceSheetPage({ params }: PageProps<"/tenders/[id]/price-sheet/edit">) {
  const { id } = await params;
  const store = await cookies();
  const user = await currentUser(store);

  if (!user || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();

  const view = await loadTenderScreen(id, user, store);
  const { tender } = view;

  if (!tender || view.screen !== "comparison" || !view.moneyLayer ||
      !view.priceSheet || view.priceSheet === "unknown") notFound();

  return (
    <PageOrg orgId={user.orgId}>
      <PriceSheetScreen
        view={{ ...view, tender }}
        today={todayIn(view.timezone, runInstantFromHeaders(await headers()))}
      />
    </PageOrg>
  );
}
