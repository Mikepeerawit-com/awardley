import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { BillsScreen } from "@/components/accounting/bills-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadMoneyOut } from "@/lib/accounting/load-bills";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function BillsPage() {
  const store = await cookies();
  const [access, view] = await Promise.all([invoiceAccess(store), loadMoneyOut(store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <BillsScreen view={view} />
    </PageOrg>
  );
}
