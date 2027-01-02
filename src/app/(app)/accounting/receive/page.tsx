import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { ReceiveForm } from "@/components/accounting/receive-form";
import { PageOrg } from "@/components/frame/page-org";
import { loadPaymentForm } from "@/lib/accounting/load";
import { invoiceAccess } from "@/lib/invoices/access";

/** Money from the client that `?client=` names, begun with the invoice of `?invoice=`. */
export default async function ReceivePage({ searchParams }: PageProps<"/accounting/receive">) {
  const [{ client, invoice }, store] = await Promise.all([searchParams, cookies()]);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadPaymentForm(
      {
        client: typeof client === "string" ? client : "",
        invoice: typeof invoice === "string" ? invoice : null,
      },
      store,
    ),
  ]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <ReceiveForm key={view.heldAs} view={view} />
    </PageOrg>
  );
}
