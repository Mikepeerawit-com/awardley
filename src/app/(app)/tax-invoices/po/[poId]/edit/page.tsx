import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { PoForm } from "@/components/tax-invoice/po-form";
import { invoiceAccess } from "@/lib/invoices/access";
import { loadSavedPo } from "@/lib/invoices/load";

/** A saved PO, to put right. */
export default async function CorrectPoPage({ params }: PageProps<"/tax-invoices/po/[poId]/edit">) {
  const [{ poId }, store] = await Promise.all([params, cookies()]);
  const [access, view] = await Promise.all([invoiceAccess(store), loadSavedPo(poId, store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <PoForm key={view.heldAs} view={view} />
    </PageOrg>
  );
}
