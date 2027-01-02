import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageOrg } from "@/components/frame/page-org";
import { Screen } from "@/components/screen";
import { SupplierList } from "@/components/suppliers/supplier-list";
import { SearchInUse, SupplierTools } from "@/components/suppliers/supplier-tools";
import { getLocale } from "@/i18n/locale";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { asksWaiting, listSuppliers } from "@/lib/suppliers/load";

/**
 * **Suppliers**: who was asked and has not answered, and then everybody the company buys from
 * (ADR-0050). `?q=` is a search of both, in the address as on Client requests.
 */
export default async function SuppliersPage({ searchParams }: PageProps<"/suppliers">) {
  const [{ q }, store, locale, t] = await Promise.all([
    searchParams,
    cookies(),
    getLocale(),
    getTranslations("suppliers"),
  ]);
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const search = typeof q === "string" ? q.trim() : "";
  const { timezone } = await orgSettingsOf(user.orgId);
  const [suppliers, waiting] = await Promise.all([
    listSuppliers({ search, locale }, store),
    asksWaiting({ timezone }, store),
  ]);
  const isFound = new Set(suppliers.map(({ id }) => id));
  const named = search.toLowerCase();

  return (
    <PageOrg orgId={user.orgId}>
      <Screen
        flush
        top={{
          kind: "title",
          title: t("title"),
          mark: true,
          tools: <SupplierTools search={search} />,
          over: search === "" ? undefined : <SearchInUse search={search} />,
        }}
      >
        <SupplierList
          suppliers={suppliers}
          waiting={waiting.filter(
            ({ supplierId, item }) => isFound.has(supplierId) || item.toLowerCase().includes(named),
          )}
          search={search}
          today={todayIn(timezone, runInstantFromHeaders(await headers()))}
        />
      </Screen>
    </PageOrg>
  );
}
