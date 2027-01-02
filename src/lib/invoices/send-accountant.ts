import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { isAccountant } from "./access";

/** From a page that is not the accountant's to the pages that are. */
export async function sendAccountantToInvoices(): Promise<void> {
  if (await isAccountant(await cookies())) redirect("/tax-invoices");
}
