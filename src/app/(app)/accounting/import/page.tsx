import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { ImportScreen } from "@/components/accounting/import-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadImport } from "@/lib/accounting/load";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function ImportPage() {
  const store = await cookies();
  const [access, view] = await Promise.all([invoiceAccess(store), loadImport(store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <ImportScreen view={view} />
    </PageOrg>
  );
}
