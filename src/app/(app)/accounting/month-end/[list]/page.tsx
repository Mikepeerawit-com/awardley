import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { MonthListScreen } from "@/components/accounting/month-list-screen";
import { PageOrg } from "@/components/frame/page-org";
import { loadMonth } from "@/lib/accounting/load-month";
import { monthLists } from "@/lib/accounting/month";
import { invoiceAccess } from "@/lib/invoices/access";

export default async function MonthListPage({
  params,
  searchParams,
}: PageProps<"/accounting/month-end/[list]">) {
  const [{ list: asked }, { month }, store] = await Promise.all([params, searchParams, cookies()]);
  const list = monthLists.find((each) => each === asked);
  const [access, view] = await Promise.all([
    invoiceAccess(store),
    loadMonth(typeof month === "string" ? month : null, store),
  ]);

  if (!access || view === null || list === undefined) notFound();

  return (
    <PageOrg orgId={access.user.orgId}>
      <MonthListScreen view={view} list={list} />
    </PageOrg>
  );
}
