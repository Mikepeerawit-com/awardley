import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { InThai } from "@/components/tax-invoice/invoice-parts";
import { invoiceAccess } from "@/lib/invoices/access";

/** The accounting, for whoever may use the tax invoices. For anybody else nothing is here. */
export default async function AccountingLayout({ children }: LayoutProps<"/accounting">) {
  const access = await invoiceAccess(await cookies());

  if (!access) notFound();

  return <InThai orgId={access.user.orgId}>{children}</InThai>;
}
