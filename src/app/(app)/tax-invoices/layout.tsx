import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import { invoiceAccess } from "@/lib/invoices/access";

/** The tax invoices: an Administrator's and the accountant's. For anybody else nothing is here. */
export default async function TaxInvoicesLayout({ children }: LayoutProps<"/tax-invoices">) {
  const access = await invoiceAccess(await cookies());

  if (!access) notFound();

  return <InThai orgId={access.user.orgId}>{children}</InThai>;
}
