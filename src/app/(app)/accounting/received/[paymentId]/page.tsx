import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PaymentScreen } from "@/components/accounting/payment-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadPayment } from "@/lib/accounting/load";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function PaymentPage({
  params,
  searchParams,
}: PageProps<"/accounting/received/[paymentId]">) {
  const [{ paymentId }, { already }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, view] = await Promise.all([invoiceAccess(store), loadPayment(paymentId, store)]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <PaymentScreen key={view.payment.id} view={view} isOld={already !== undefined} />
    </PageOrg>
  );
}
