import { redirect } from "next/navigation";

import { sendAccountantToInvoices } from "@/lib/invoices/send-accountant";

/**
 * The Tender list is the app's home. It lives at `/tenders` rather than here so that a
 * reminder link posted into WeCom months ago still points somewhere that means the same
 * thing, and `/` stays a doorway rather than a second copy of the list.
 *
 * The accountant's home is the tax invoices. Signing in leads here, so this is where the two
 * part.
 */
export default async function Home() {
  await sendAccountantToInvoices();
  redirect("/tenders");
}
