import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { AppFrame } from "@/components/frame/app-frame";
import { passwordPending } from "@/lib/auth/password";
import { currentUser } from "@/lib/auth/session";
import { isOnFor } from "@/lib/chat/connection";
import { invoiceAccess } from "@/lib/invoices/access";
import { thai } from "@/lib/invoices/thai";
import { listHeldOrgs } from "@/lib/org/active-org";
import { getThemeChoice } from "@/lib/theme/cookie";

/**
 * Everything behind the login.
 *
 * The gate is here rather than only in `proxy.ts` because the proxy checks that a
 * session exists, and that is a weaker question than the one that matters: a disabled
 * member still holds a valid session until it expires, but reads nothing through RLS —
 * so `currentUser` returns null for them and they land back at the login on their very
 * next request.
 *
 * **The frame is drawn here and a page's own top line is not** (ADR-0045). The menu at the
 * side and the bar at the bottom say where a reader may *go*, which is the same on every
 * page, and drawing them here is what keeps the way out on the two screens that replace a
 * page, `loading.tsx` and `error.tsx`. The top line says where the reader *is*, and a
 * layout cannot see the params of the page beneath it.
 *
 * `panel` is what lies over the page: a price being added or corrected (`@panel`).
 */
export default async function AppLayout({ children, panel }: LayoutProps<"/">) {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");
  // Somebody who has joined and whose password is not saved yet could not come back.
  if (passwordPending(user.id, store)) redirect("/set-password");
  if (!user.locale) redirect("/choose-language");

  // Which organisations this person holds is read here and nowhere else: one round trip
  // and two indexed rows, on a layout that was already awaiting `currentUser`. The theme is
  // the cookie the root layout painted this request from, not the row that remembers it, so
  // the control in the menu always agrees with the page.
  const [orgs, theme, invoices] = await Promise.all([
    listHeldOrgs(store),
    getThemeChoice(),
    invoiceAccess(store),
  ]);

  return (
    <AppFrame
      panel={panel}
      account={{
        name: user.name,
        orgs,
        activeOrgId: user.orgId,
        isOrgAdmin: user.isOrgAdmin,
        theme,
        hasWechat: isOnFor(user.id) && !invoices?.isAccountant,
        invoices: invoices && { label: thai("nav")("taxInvoices"), only: invoices.isAccountant },
      }}
    >
      {children}
    </AppFrame>
  );
}
