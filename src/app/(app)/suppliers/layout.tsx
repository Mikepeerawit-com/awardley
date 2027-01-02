import type { ReactNode } from "react";

import { sendAccountantToInvoices } from "@/lib/invoices/send-accountant";

/** The suppliers are closed to the accountant, here and in the database (ADR-0049, ADR-0050). */
export default async function SuppliersLayout({ children }: { children: ReactNode }) {
  await sendAccountantToInvoices();

  return children;
}
