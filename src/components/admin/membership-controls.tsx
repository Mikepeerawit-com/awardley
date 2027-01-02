"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { setMembershipDisabledAction, type MembershipState } from "@/app/actions/admin";
import { AccountantControl } from "@/components/admin/accountant-control";
import { MemberMenu } from "@/components/admin/member-menu";
import { TestMentionButton } from "@/components/admin/test-mention-button";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { menuRow } from "@/components/request/pop";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus } from "@/components/ui/keeps-focus";

const initialState: MembershipState = {};

/**
 * Where a colleague who has left stops being able to sign in, and where one who comes
 * back starts again.
 *
 * **The last-Org-Admin rule is not restated here.** The button stays pressable and the
 * server refuses, because an org's admin count is a fact about rows this component cannot
 * see without the page handing it a rule to hold a second copy of — and the copy on the
 * screen is the one that goes stale. What the admin gets instead is the sentence saying
 * why, which is more than a greyed-out button would have told them.
 *
 * The button reads **Restore** where the code says `readmit` — the schema calls
 * `disabled_at` the readmission gate and the status keeps that word, while the label layer
 * is free to say the one a colleague reads without translating first (CONTEXT.md,
 * Language).
 */
export function MembershipControls({
  userId,
  disabledAt,
  menu,
}: {
  userId: string;
  disabledAt: string | null;
  /** `isAccountant` is null for an Administrator, who never is one. */
  menu?: { name: string; hasUserid: boolean; isAccountant: boolean | null };
}) {
  const t = useTranslations("people.membership");
  const { state, formAction, problem, isPending } = useSettingsAction(
    setMembershipDisabledAction,
    initialState,
  );
  const readmitting = disabledAt !== null;

  const control = (
    <form action={formAction}>
      <ShownOrgField />
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="intent" value={readmitting ? "readmit" : "disable"} />
      <Button
        type="submit"
        variant={readmitting ? "outline" : "ghost"}
        className={
          readmitting ? undefined : `${menuRow} justify-start text-destructive hover:text-destructive`
        }
        focusableWhenDisabled
        disabled={isPending}
      >
        {readmitting
          ? isPending
            ? t("restoring")
            : t("restore")
          : isPending
            ? t("disabling")
            : t("disable")}
      </Button>
    </form>
  );
  const saved = state.status === "disabled" || state.status === "readmitted";
  const reply = problem ? (
    <p role="alert" className="text-destructive text-xs">{problem}</p>
  ) : state.status ? (
    <p
      role={menu && !saved ? "alert" : "status"}
      className={saved ? "text-muted-foreground text-xs" : "text-destructive text-xs"}
    >
      {t(`status.${state.status}`)}
    </p>
  ) : null;

  if (!menu) return <>{control}{reply}</>;

  // Keep the answer on the row after a change of access moves the button out of the menu.
  return (
    <>
      <div className="flex items-center gap-1 max-lg:col-start-2 max-lg:row-span-2 max-lg:row-start-1 max-lg:self-start">
        {readmitting ? <Restore>{control}</Restore> : null}
        <MemberMenu name={menu.name} disabled={readmitting}>
          <TestMentionButton inMenu userId={userId} hasUserid={menu.hasUserid} />
          {!readmitting && menu.isAccountant !== null ? (
            <AccountantControl userId={userId} isAccountant={menu.isAccountant} />
          ) : null}
          {!readmitting ? control : null}
          {!readmitting && !saved ? reply : null}
        </MemberMenu>
      </div>
      {readmitting || saved ? <div className="col-span-full empty:hidden">{reply}</div> : null}
    </>
  );
}

/** Restore goes away as the row moves. Its menu button travels with it. */
function Restore({ children }: { children: ReactNode }) {
  const ref = useHandsOnFocus<HTMLDivElement>((gone) => {
    const row = gone.parentElement;
    return () => row?.querySelector<HTMLButtonElement>("button[aria-haspopup]");
  });

  return <div ref={ref}>{children}</div>;
}
