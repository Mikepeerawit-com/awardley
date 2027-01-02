import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { BillsPaidScreen } from "@/components/accounting/bills-paid-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadBillsPaid } from "@/lib/accounting/load-bills";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function BillsPaidPage({
  searchParams,
}: PageProps<"/accounting/bills/paid">) {
  const [{ skip }, store] = await Promise.all([searchParams, cookies()]);
  const skipped = typeof skip === "string" && /^\d{1,6}$/.test(skip) ? Number(skip) : 0;
  const [access, view] = await Promise.all([invoiceAccess(store), loadBillsPaid(skipped, store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <BillsPaidScreen view={view} />
    </PageOrg>
  );
}
