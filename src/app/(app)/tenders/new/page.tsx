import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { Screen } from "@/components/screen";
import { Measure } from "@/components/ui/screen-body";
import { NewTenderForm } from "@/components/tenders/new-tender-form";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { listMembers, ownerOptions } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";
import { runInstantFromHeaders } from "@/lib/run-instant";

export default async function NewTenderPage() {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const t = await getTranslations("tenders");
  const [members, settings] = await Promise.all([listMembers(user.orgId), orgSettingsOf(user.orgId)]);
  const today = todayIn(settings.timezone, runInstantFromHeaders(await headers()));

  return (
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
          members={ownerOptions(members, null)}
          defaultOwnerId={user.id}
          today={today}
        />
      </Measure>
    </Screen>
  );
}
