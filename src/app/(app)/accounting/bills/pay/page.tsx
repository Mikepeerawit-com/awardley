import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PayForm } from "@/components/accounting/pay-form";
import { PageOrg } from "@/components/frame/page-org";
import { loadBillPaymentForm } from "@/lib/accounting/load-bills";
import { invoiceAccess } from "@/lib/invoices/access";

/** That a supplier was paid, begun with the bill of `?bill=`. */
export default async function PayPage({ searchParams }: PageProps<"/accounting/bills/pay">) {
  const [{ bill }, store] = await Promise.all([searchParams, cookies()]);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadBillPaymentForm(typeof bill === "string" ? bill : "", store),
  ]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <PayForm key={view.heldAs} view={view} />
    </PageOrg>
  );
}
