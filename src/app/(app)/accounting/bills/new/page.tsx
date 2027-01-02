import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { BillForm } from "@/components/accounting/bill-form";
import { PageOrg } from "@/components/frame/page-org";
import { loadBill } from "@/lib/accounting/load-bills";
import { invoiceAccess } from "@/lib/invoices/access";

/** A bill with no file, or whose file comes later. */
export default async function NewBillPage() {
  const store = await cookies();
  const [access, view] = await Promise.all([invoiceAccess(store), loadBill({}, store)]);

  if (!access || view === null || "isOn" in view) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <BillForm key={view.heldAs} view={view} />
    </PageOrg>
  );
}
