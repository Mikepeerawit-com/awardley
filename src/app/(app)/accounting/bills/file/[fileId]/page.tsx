import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { BillForm } from "@/components/accounting/bill-form";
import { PageOrg } from "@/components/frame/page-org";
import { loadBill } from "@/lib/accounting/load-bills";
import { invoiceAccess } from "@/lib/invoices/access";

/** A file that waits, to be checked and saved as a bill. */
export default async function BillFilePage({
  params,
}: PageProps<"/accounting/bills/file/[fileId]">) {
  const [{ fileId }, store] = await Promise.all([params, cookies()]);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadBill({ file: fileId }, store),
  ]);

  if (!access || view === null) notFound();
  if ("isOn" in view) redirect(`/accounting/bills/${view.isOn}`);

  return (
    <PageOrg orgId={access.user.orgId}>
      {/* Begun again with what was read, once a password opened the file. */}
      <BillForm key={`${view.heldAs} ${view.unread}`} view={view} />
    </PageOrg>
  );
}
