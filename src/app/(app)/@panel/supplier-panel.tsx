import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { PanelRoute } from "@/components/panel/panel-route";
import { ShownOrg } from "@/components/shown-org";
import { SupplierForm } from "@/components/suppliers/supplier-form";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { sendAccountantToInvoices } from "@/lib/invoices/send-accountant";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { lastChangeOf, supplierOf } from "@/lib/suppliers/load";

/** A new supplier, or the one in the address. Opened over the list, a supplier or an order. */
export async function SupplierPanel({
  supplierId,
  openMore = false,
}: {
  supplierId?: string;
  openMore?: boolean;
}) {
  // Over another page the layout of the suppliers is not there to say so.
  await sendAccountantToInvoices();

  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const { timezone } = await orgSettingsOf(user.orgId);
  const supplier = supplierId === undefined ? null : await supplierOf(supplierId, user.orgId, store);

  if (supplierId !== undefined && supplier === null) notFound();

  return (
    <PanelRoute orgId={user.orgId}>
      <ShownOrg orgId={user.orgId}>
        <SupplierForm
          supplier={supplier}
          lastChange={supplierId === undefined ? null : await lastChangeOf(supplierId, timezone, store)}
          today={todayIn(timezone, runInstantFromHeaders(await headers()))}
          openMore={openMore}
        />
      </ShownOrg>
    </PanelRoute>
  );
}
