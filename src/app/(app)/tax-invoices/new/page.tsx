import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { PoForm } from "@/components/tax-invoice/po-form";
import { invoiceAccess } from "@/lib/invoices/access";
import { loadNewPo } from "@/lib/invoices/load";
import { runInstantFromHeaders } from "@/lib/run-instant";

/** A client's PO that is not saved yet: typed, or read from the file that `?file=` names. */
export default async function NewPoPage({ searchParams }: PageProps<"/tax-invoices/new">) {
  const [{ file }, store, sent] = await Promise.all([searchParams, cookies(), headers()]);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadNewPo(
      { file: typeof file === "string" ? file : null, at: runInstantFromHeaders(sent) },
      store,
    ),
  ]);

  if (!access || view === null) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <PoForm key={view.heldAs} view={view} />
    </PageOrg>
  );
}
