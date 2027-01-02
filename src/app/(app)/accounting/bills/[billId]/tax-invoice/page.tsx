import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { LateTaxInvoice } from "@/components/accounting/late-tax-invoice";
import { PageOrg } from "@/components/frame/page-org";
import { loadBill } from "@/lib/accounting/load-bills";
import { loadSentMonths } from "@/lib/accounting/load-month";
import { awaitsTaxInvoice } from "@/lib/accounting/money-out";
import { monthAsked } from "@/lib/accounting/month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function LateTaxInvoicePage({
  params,
  searchParams,
}: PageProps<"/accounting/bills/[billId]/tax-invoice">) {
  const [{ billId }, { month }, store] = await Promise.all([params, searchParams, cookies()]);
  const [access, view, sent] = await Promise.all([
    invoiceAccess(store),
    loadBill({ bill: billId }, store),
    loadSentMonths(store),
  ]);

  if (!access || view === null || "isOn" in view || view.bill === null) notFound();
  // Any other is put right on the bill itself, which says what it has.
  if (view.bill.cancelled || !awaitsTaxInvoice(view.begun)) redirect(`/accounting/bills/${billId}`);

  return (
    <PageOrg orgId={access.user.orgId}>
      <LateTaxInvoice
        key={view.heldAs}
        view={view}
        bill={view.bill}
        month={typeof month === "string" && monthAsked(month) ? month : null}
        sent={sent}
      />
    </PageOrg>
  );
}
