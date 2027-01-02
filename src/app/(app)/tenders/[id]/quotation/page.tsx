import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { QuotationScreen } from "@/components/quotation/quotation-screen";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { orgSettingsOf } from "@/lib/org/org";
import { loadQuotation } from "@/lib/quotation/load";
import { runInstantFromHeaders } from "@/lib/run-instant";

/** The Owner's alone: for anybody else there is nothing at this address. */
export default async function QuotationPage({
  params,
  searchParams,
}: PageProps<"/tenders/[id]/quotation">) {
  const [{ id }, { of }, store] = await Promise.all([params, searchParams, cookies()]);
  const user = await currentUser(store);

  if (!user) notFound();

  const at = runInstantFromHeaders(await headers());
  const [view, { timezone }] = await Promise.all([
    loadQuotation({ tenderId: id, quotationId: typeof of === "string" ? of : null, at }, store),
    orgSettingsOf(user.orgId),
  ]);

  if (view === null) notFound();

  return (
    <PageOrg orgId={user.orgId}>
      <QuotationScreen view={view} today={todayIn(timezone, at)} />
    </PageOrg>
  );
}
