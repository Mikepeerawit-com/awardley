import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageOrg } from "@/components/frame/page-org";
import { Screen } from "@/components/screen";
import { Measure } from "@/components/ui/screen-body";
import { NewTenderForm } from "@/components/tenders/new-tender-form";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { listHeldOrgs } from "@/lib/org/active-org";
import { listMembers, ownerOptions } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";

export default async function NewTenderPage() {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const t = await getTranslations("tenders");
  const [members, settings, orgs] = await Promise.all([
    listMembers(user.orgId),
    orgSettingsOf(user.orgId),
    listHeldOrgs(store),
  ]);
  const today = todayIn(settings.timezone, runInstantFromHeaders(await headers()));

  return (
    <PageOrg orgId={user.orgId}>
      <Screen
        top={{
          kind: "back",
          href: "/tenders",
          label: t("title"),
          here: t("record"),
          heading: true,
        }}
      >

        {/* The Owner defaults to whoever is recording it — they are the one who has the
            client's email open — and stays changeable in the same breath. */}
        {/* Nothing is owned yet, so there is no former Owner to keep. */}
        <Measure>
          <NewTenderForm
            orgId={user.orgId}
            company={orgs.find((org) => org.id === user.orgId)?.name ?? ""}
            members={ownerOptions(members, null)}
            defaultOwnerId={user.id}
            today={today}
          />
        </Measure>
      </Screen>
    </PageOrg>
  );
}
