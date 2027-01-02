import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PapersForm } from "@/components/admin/papers-form";
import { SettingsScreen } from "@/components/settings/settings-screen";
import { currentUser } from "@/lib/auth/session";
import { isAccountant } from "@/lib/invoices/access";
import { listHeldOrgs } from "@/lib/org/active-org";
import { orgSettingsOf } from "@/lib/org/org";
import { companyBank, companyDetails } from "@/lib/papers/company-details";
import { paperPicturePaths, pictureAddress } from "@/lib/papers/pictures";

/**
 * What the company's papers say of it, and the pictures that go on them (ADR-0047).
 *
 * The one of these pages that is not an Org Admin's alone: a signature is each person's own.
 * Anybody else gets that and nothing of the company's. The real gates are in the actions and
 * in the database.
 */
export default async function PapersPage() {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user || (await isAccountant(store))) notFound();

  const [details, bank, paths, orgs, { plan }] = await Promise.all([
    companyDetails(user.orgId, store),
    companyBank(user.orgId, store),
    paperPicturePaths(user, store),
    listHeldOrgs(store),
    orgSettingsOf(user.orgId),
  ]);
  const [logo, stamp, signature] = await Promise.all([
    user.isOrgAdmin ? pictureAddress(details.logoPath, store) : null,
    pictureAddress(paths.stamp, store),
    pictureAddress(paths.signature, store),
  ]);

  return (
    <SettingsScreen
      at="papers"
      moneyLayer={plan.moneyLayer}
      orgId={user.orgId}
      isOrgAdmin={user.isOrgAdmin}
    >
      <PapersForm
        company={orgs.find((org) => org.id === user.orgId)?.name ?? ""}
        details={user.isOrgAdmin ? { ...details, ...bank } : null}
        pictures={{ logo, stamp, signature }}
      />
    </SettingsScreen>
  );
}
