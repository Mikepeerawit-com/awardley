import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { InviteForm } from "@/components/admin/invite-form";
import { MembershipList } from "@/components/admin/membership-list";
import { SettingsScreen } from "@/components/settings/settings-screen";
import { currentUser } from "@/lib/auth/session";
import { listMemberships } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";

/**
 * Who is in the org, inviting someone new, and the WeCom userid the group robot needs to
 * @mention them. The first of the three screens in Settings' **Organisation** group.
 *
 * Hidden from non-admins with `notFound()` rather than a redirect, because a page that
 * announces "you are not allowed here" also announces that here exists. The real gate
 * is in the server actions — this only decides what gets drawn. The Organisation group is
 * not drawn in the sub-navigation for a non-admin either (#132), and this is why that is
 * a second answer to the same question rather than the only one: a group left out of a
 * column is not a gate, and typing the address has to fail too.
 *
 * The frame — the top line with the pages of Settings, the region and the measure — is
 * `SettingsScreen`, shared with the other three.
 */
export default async function PeoplePage() {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user?.isOrgAdmin) notFound();

  const t = await getTranslations("people");

  // Read through `listMemberships` rather than issued here, so that the ordering rule it
  // carries has a test of its own (#119). Both are asked for the organisation the forms name.
  const [members, settings] = await Promise.all([
    listMemberships(user.orgId),
    orgSettingsOf(user.orgId),
  ]);

  return (
    <SettingsScreen at="people" moneyLayer={settings.plan.moneyLayer} orgId={user.orgId}>
      {/* The top line says where this is; the heading is for whoever is told rather than shown. */}
      <h1 className="sr-only">{t("title")}</h1>
      <MembershipList members={members} />
      <section className="border-hairline-soft flex flex-col gap-field border-t px-4 pt-4 lg:mt-4 lg:px-12">
        <h2 className="type-subhead">{t("invite.title")}</h2>
        <InviteForm />
      </section>
    </SettingsScreen>
  );
}
