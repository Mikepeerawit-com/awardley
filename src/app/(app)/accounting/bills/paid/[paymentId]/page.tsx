import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { BillPaymentScreen } from "@/components/accounting/bills-paid-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadBillPayment } from "@/lib/accounting/load-bills";
import { loadSentMonths } from "@/lib/accounting/load-month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function BillPaymentPage({
  params,
  searchParams,
}: PageProps<"/accounting/bills/paid/[paymentId]">) {
  const [{ paymentId }, { already }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, payment, sent] = await Promise.all([
    invoiceAccess(store),
    loadBillPayment(paymentId, store),
    loadSentMonths(store),
  ]);

  if (!access || payment === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <BillPaymentScreen key={payment.id} payment={payment} sent={sent} isOld={already !== undefined} />
    </PageOrg>
  );
}
