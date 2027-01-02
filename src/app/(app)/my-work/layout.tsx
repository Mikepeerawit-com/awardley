import type { ReactNode } from "react";

import { sendAccountantToInvoices } from "@/lib/invoices/send-accountant";

/** My work is closed to the accountant, here and in the database (ADR-0049). */
export default async function MyWorkLayout({ children }: { children: ReactNode }) {
  await sendAccountantToInvoices();

  return children;
}
