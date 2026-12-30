import { useTranslations } from "next-intl";

import { MembershipControls } from "@/components/admin/membership-controls";
import { TestMentionButton } from "@/components/admin/test-mention-button";
import { WecomUseridForm } from "@/components/admin/wecom-userid-form";
import type { Membership } from "@/lib/org/members";

/**
 * Who is in this organisation, and the three things an Org Admin does to a Membership:
 * record the WeCom userid the Group Robot @s them by, prove that userid reaches them, and
 * end their access.
 *
 * **A list, so it spans the region** (ADR-0022). Each row is scanned across — a name, an
 * address, two badges and a row of controls — rather than read along, and narrowing it to
 * a line of prose would wrap the controls under the name on a monitor with room for them.
 *
 * Split out of `(app)/settings/people/page.tsx` for the reason `vitest.config.mts` gives for
 * every other such component: the page is an `async` Server Component behind an
 * `isOrgAdmin` gate and no browser test can reach it, so the list nothing measured was the
 * one thing on that screen with rows in it. This is sync and takes only what it draws,
 * which is what lets the shared screen record compose the People screen whole.
 */
export function MembershipList({ members }: { members: Membership[] }) {
  const t = useTranslations("people");

  return (
    <div>
      {/* The names of the columns, where there are columns. Each control names itself. */}
      <div aria-hidden className={`${columns} text-ink-faint hidden h-8 text-xs xl:grid xl:px-12`}>
        <span>{t("invite.name")}</span>
        <span>{t("invite.email")}</span>
        <span>{t("wecom.label")}</span>
      </div>
      <ul className="divide-hairline-soft divide-y lg:mx-12">
        {members.map((member) => (
          <li
            key={member.id}
            className={`${columns} grid gap-y-0.5 px-4 py-3 lg:px-0 lg:py-2 xl:min-h-10 xl:py-1`}
          >
            <span className="min-w-0 break-words">
              <span className="font-medium">{member.name}</span>
              {member.isOrgAdmin ? (
                <span className="text-muted-foreground ml-2 text-xs">{t("orgAdmin")}</span>
              ) : null}
              {member.disabledAt ? (
                <span className="text-muted-foreground ml-2 text-xs">{t("disabled")}</span>
              ) : null}
            </span>
            <span className="text-muted-foreground min-w-0 text-xs break-words lg:self-start xl:self-center xl:text-sm">
              {member.email}
            </span>
            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 xl:col-start-3 xl:row-span-1">
              <WecomUseridForm userId={member.id} value={member.wecomUserid} />
              <TestMentionButton
                userId={member.id}
                hasUserid={Boolean(member.wecomUserid)}
              />
              <MembershipControls userId={member.id} disabledAt={member.disabledAt} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One set of columns for the names above and every person under them. Between 1024px and
 * 1280px, beside the side menu, there is no room for three: the address goes under the name.
 */
const columns =
  "items-center gap-x-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2.4fr)]";
