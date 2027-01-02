import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { DeliveryForm } from "@/components/tax-invoice/delivery-form";
import { invoiceAccess } from "@/lib/invoices/access";
import { loadDelivery } from "@/lib/invoices/load";

/** A saved PO: what was delivered of it, and the invoices for that. */
export default async function PoPage({
  params,
  searchParams,
}: PageProps<"/tax-invoices/po/[poId]">) {
  const [{ poId }, { already }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, view] = await Promise.all([invoiceAccess(store), loadDelivery(poId, store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      {/* Once an invoice is issued the form fills itself for the next one, and can say so. */}
      <DeliveryForm key={poId} view={view} isOld={already !== undefined} />
    </PageOrg>
  );
}
