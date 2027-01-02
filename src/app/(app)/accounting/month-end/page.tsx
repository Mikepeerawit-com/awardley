import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { MonthScreen } from "@/components/accounting/month-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadMonth } from "@/lib/accounting/load-month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function MonthEndPage({ searchParams }: PageProps<"/accounting/month-end">) {
  const [{ month }, store] = await Promise.all([searchParams, cookies()]);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadMonth(typeof month === "string" ? month : null, store),
  ]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      {/* Each month begins anew, so that nothing typed for one is kept for another. */}
      <MonthScreen key={view.month} view={view} />
    </PageOrg>
  );
}
