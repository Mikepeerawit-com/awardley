import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { ReceivedScreen } from "@/components/accounting/received-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadReceived } from "@/lib/accounting/load";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function ReceivedPage({ searchParams }: PageProps<"/accounting/received">) {
  const [{ skip }, store] = await Promise.all([searchParams, cookies()]);
  const skipped = typeof skip === "string" && /^\d{1,6}$/.test(skip) ? Number(skip) : 0;
  const [access, view] = await Promise.all([invoiceAccess(store), loadReceived(skipped, store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <ReceivedScreen view={view} />
    </PageOrg>
  );
}
