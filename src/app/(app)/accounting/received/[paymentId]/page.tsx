import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PaymentScreen } from "@/components/accounting/payment-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadPayment } from "@/lib/accounting/load";
import { loadSentMonths } from "@/lib/accounting/load-month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function PaymentPage({
  params,
  searchParams,
}: PageProps<"/accounting/received/[paymentId]">) {
  const [{ paymentId }, { already }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, view, sent] = await Promise.all([
    invoiceAccess(store),
    loadPayment(paymentId, store),
    loadSentMonths(store),
  ]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <PaymentScreen key={view.payment.id} view={view} sent={sent} isOld={already !== undefined} />
    </PageOrg>
  );
}
