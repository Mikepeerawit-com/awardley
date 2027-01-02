import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { MoneyInScreen } from "@/components/accounting/money-in-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadMoneyIn } from "@/lib/accounting/load";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function AccountingPage() {
  const store = await cookies();
  const [access, view] = await Promise.all([invoiceAccess(store), loadMoneyIn(store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <MoneyInScreen view={view} />
    </PageOrg>
  );
}
