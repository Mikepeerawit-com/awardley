import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PageOrg } from "@/components/frame/page-org";
import { SettingsIndex } from "@/components/settings/settings-screen";
import { SignatureRow } from "@/components/settings/signature-row";
import { WechatSection } from "@/components/settings/wechat-section";
import { currentUser } from "@/lib/auth/session";
import { isAccountant } from "@/lib/invoices/access";
import { listHeldOrgs } from "@/lib/org/active-org";
import { orgSettingsOf } from "@/lib/org/org";
import { getThemeChoice } from "@/lib/theme/cookie";

/**
 * **Settings**, at `/settings` itself, and every member's (#132).
 *
 * What is here first belongs to the person looking: their company, their language, light or
 * dark, and signing out. The language is on it because a reader looking at a language they
 * do not read goes looking for *settings*. The company's own pages are listed under that for
 * an Org Admin, and for nobody else.
 *
 * **The theme shown is the one the page was painted in** — the cookie, never the row (#133).
 * Reading the account instead would be the same answer almost always and a contradiction the
 * rest of the time: somebody who switched on their phone and then opened this on a computer
 * whose cookie is behind would see a control claiming light over a page painted dark.
 */
export default async function SettingsPage() {
  const store = await cookies();
  const user = await currentUser(store);

  // The layout already gated on this; it is asked again for the type.
  if (!user) redirect("/login");

  const [orgs, settings, theme, accountant] = await Promise.all([
    listHeldOrgs(store),
    orgSettingsOf(user.orgId),
    getThemeChoice(),
    isAccountant(store),
  ]);

  return (
    <PageOrg orgId={user.orgId}>
      <SettingsIndex
        account={{
          name: user.name,
          orgs,
          activeOrgId: user.orgId,
          isOrgAdmin: user.isOrgAdmin,
          theme,
        }}
        moneyLayer={settings.plan.moneyLayer}
      >
        {accountant ? null : <WechatSection />}
        {/* An Org Admin's is on Papers, among the company's pages. An accountant signs nothing. */}
        {user.isOrgAdmin || accountant ? null : <SignatureRow />}
      </SettingsIndex>
    </PageOrg>
  );
}
