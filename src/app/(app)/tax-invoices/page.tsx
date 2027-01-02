import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { StartScreen } from "@/components/tax-invoice/start-screen";
import { invoiceAccess } from "@/lib/invoices/access";
import { loadInvoiceStart } from "@/lib/invoices/load";

export default async function TaxInvoicesPage() {
  const store = await cookies();
  const [access, start] = await Promise.all([invoiceAccess(store), loadInvoiceStart(store)]);

  if (!access || start === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <StartScreen start={start} />
    </PageOrg>
  );
}
