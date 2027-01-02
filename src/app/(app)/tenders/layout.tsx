import type { ReactNode } from "react";

import { sendAccountantToInvoices } from "@/lib/invoices/send-accountant";

/** The client requests are closed to the accountant, here and in the database (ADR-0049). */
export default async function TendersLayout({ children }: { children: ReactNode }) {
  await sendAccountantToInvoices();

  return children;
}
