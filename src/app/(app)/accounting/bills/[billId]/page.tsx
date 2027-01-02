import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { BillScreen } from "@/components/accounting/bill-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadBill } from "@/lib/accounting/load-bills";
import { loadSentMonths } from "@/lib/accounting/load-month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function BillPage({
  params,
  searchParams,
}: PageProps<"/accounting/bills/[billId]">) {
  const [{ billId }, { already }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, view, sent] = await Promise.all([
    invoiceAccess(store),
    loadBill({ bill: billId }, store),
    loadSentMonths(store),
  ]);

  if (!access || view === null || "isOn" in view || view.bill === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <BillScreen
        // A save whose answer was lost comes back to this same page, and its boxes begin anew.
        key={`${view.heldAs} ${already === undefined ? "" : view.bill.version}`}
        view={view}
        bill={view.bill}
        sent={sent}
        isOld={already !== undefined}
      />
    </PageOrg>
  );
}
