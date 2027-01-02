import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { ImportScreen } from "@/components/accounting/import-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadImport } from "@/lib/accounting/load";
import { loadImportMonths, loadSentMonths } from "@/lib/accounting/load-month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function ImportPage() {
  const store = await cookies();
  const [access, view, sent] = await Promise.all([
    invoiceAccess(store),
    loadImport(store),
    loadSentMonths(store),
  ]);

  if (!access || view === null) notFound();

  const months = await loadImportMonths(
    // Of no use before any month was sent, and for one that cannot be undone any more.
    Object.keys(sent).length === 0
      ? []
      : view.batches.filter(({ canUndo }) => canUndo).map(({ id }) => id),
    store,
  );

  return (
    <PageOrg orgId={access.user.orgId}>
      <ImportScreen view={view} sent={sent} months={months} />
    </PageOrg>
  );
}
