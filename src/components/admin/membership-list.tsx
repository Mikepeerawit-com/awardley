import { Fragment } from "react";
import { useTranslations } from "next-intl";

import { MembershipControls } from "@/components/admin/membership-controls";
import { WecomUseridForm } from "@/components/admin/wecom-userid-form";
import type { Membership } from "@/lib/org/members";

/** Keep the same row when somebody moves past the divider, including any ID being typed. */
export function MembershipList({ members, readerId }: { members: Membership[]; readerId: string }) {
  const t = useTranslations("people");
  const active = members.filter((member) => member.disabledAt === null);
  const disabled = members.filter((member) => member.disabledAt !== null);

  return (
    <div>
      <div aria-hidden className={`${columns} text-ink-faint hidden h-8 text-xs lg:grid`}>
        <span>{t("invite.name")}</span>
        <span>{t("invite.email")}</span>
        <span className="pl-2">{t("wecom.label")}</span>
      </div>
      <ul>
        {[...active, ...disabled].map((member) => (
          <Fragment key={member.id}>
            {member === disabled[0] ? (
              <li role="presentation" className="bg-band mt-2 px-4 py-1 lg:px-12">
                <h2 className="text-xs font-medium">
                  {t("disabled")} <span className="text-ink-faint ml-1">{disabled.length}</span>
                </h2>
              </li>
            ) : null}
            <li
              aria-label={member.name}
              className={`${columns} border-hairline-soft grid gap-y-0.5 py-2 first:border-t-0 max-lg:border-t lg:min-h-10 lg:py-1 lg:hover:bg-hover`}
            >
              <span className="min-w-0 break-words">
                <span className={member.disabledAt ? "text-muted-foreground" : "font-medium"}>
                  {member.name}
                </span>
                <span className="text-muted-foreground ml-2 text-xs">
                  {[member.isOrgAdmin && t("orgAdmin"), member.isAccountant && t("accountant.label"), member.id === readerId && t("you")]
                    .filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="text-ink-faint min-w-0 text-xs break-words lg:text-muted-foreground lg:text-sm">
                {member.email}
              </span>
              <WecomUseridForm userId={member.id} name={member.name} value={member.wecomUserid} />
              <MembershipControls
                userId={member.id}
                disabledAt={member.disabledAt}
                menu={{
                  name: member.name,
                  hasUserid: Boolean(member.wecomUserid),
                  isAccountant: member.isOrgAdmin ? null : member.isAccountant,
                }}
              />
            </li>
          </Fragment>
        ))}
      </ul>
    </div>
  );
}

const columns =
  "grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 pr-2 pl-4 lg:grid-cols-[minmax(0,328px)_minmax(0,280px)_208px_120px] lg:gap-x-4 lg:pr-5 lg:pl-12";
