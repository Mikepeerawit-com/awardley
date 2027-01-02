import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { SupplierScreen } from "@/components/suppliers/supplier-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { asksWaiting, loadSupplier } from "@/lib/suppliers/load";

/** One supplier, with the prices, marks and orders this reader may see (ADR-0044, ADR-0050). */
export default async function SupplierPage({ params }: PageProps<"/suppliers/[supplierId]">) {
  const [{ supplierId }, store] = await Promise.all([params, cookies()]);
  const user = await currentUser(store);

  if (!user) notFound();

  const view = await loadSupplier(supplierId, store);

  if (view === null) notFound();

  const { timezone } = await orgSettingsOf(user.orgId);

  return (
    <PageOrg orgId={user.orgId}>
      <SupplierScreen
        view={view}
        waiting={await asksWaiting({ supplierId, timezone }, store)}
        today={todayIn(timezone, runInstantFromHeaders(await headers()))}
      />
    </PageOrg>
  );
}
