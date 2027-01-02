import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { IssuedScreen } from "@/components/tax-invoice/issued-screen";
import { invoiceAccess } from "@/lib/invoices/access";
import { loadIssued } from "@/lib/invoices/load";

export default async function TaxInvoicePage({ params }: PageProps<"/tax-invoices/[invoiceId]">) {
  const [{ invoiceId }, store] = await Promise.all([params, cookies()]);
  const [access, invoice] = await Promise.all([
    invoiceAccess(store),
    loadIssued(invoiceId, store),
  ]);

  if (!access || invoice === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <IssuedScreen key={invoice.id} invoice={invoice} />
    </PageOrg>
  );
}
