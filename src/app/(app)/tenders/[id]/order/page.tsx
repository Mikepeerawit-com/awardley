import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { OrderScreen } from "@/components/orders/order-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { loadOrder } from "@/lib/orders/load";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";

/**
 * `?of=<order>`, or `?item=<Item>` for the order that Item is on or would be on: the address
 * stays right when the order is saved for the first time. The Owner's alone.
 */
export default async function OrderPage({
  params,
  searchParams,
}: PageProps<"/tenders/[id]/order">) {
  const [{ id }, { of, item }, store] = await Promise.all([params, searchParams, cookies()]);
  const user = await currentUser(store);
  const asked =
    typeof of === "string" ? { order: of } : typeof item === "string" ? { item } : null;

  if (!user || asked === null) notFound();

  const at = runInstantFromHeaders(await headers());
  const [view, { timezone }] = await Promise.all([
    loadOrder({ tenderId: id, asked, at }, store),
    orgSettingsOf(user.orgId),
  ]);

  if (view === null) notFound();

  return (
    <PageOrg orgId={user.orgId}>
      <OrderScreen view={view} today={todayIn(timezone, at)} />
    </PageOrg>
  );
}
