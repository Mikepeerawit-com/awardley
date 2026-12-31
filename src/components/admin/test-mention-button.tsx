"use client";

import { useTranslations } from "next-intl";

import { sendTestMentionAction, type TestMentionState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { menuRow } from "@/components/request/pop";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";

const initialState: TestMentionState = {};

/**
 * The one-off check that a colleague's WeCom userid actually reaches them.
 *
 * Disabled until there is a userid to test, because the alternative — posting a message
 * that mentions nobody and coming back `errcode 0` — looks exactly like success.
 *
 * The success wording deliberately does not say "delivered". WeCom accepts a wrong
 * userid without complaint, so all this button can honestly report is that the message
 * was posted; the colleague replying is what closes the loop.
 */
export function TestMentionButton({
  userId,
  hasUserid,
  inMenu = false,
}: {
  userId: string;
  hasUserid: boolean;
  inMenu?: boolean;
}) {
  const t = useTranslations("people.wecom.test");
  const { state, formAction, problem, isPending } = useSettingsAction(
    sendTestMentionAction,
    initialState,
  );

  return (
    <form action={formAction} className="flex flex-col items-start gap-1">
      <ShownOrgField />
      <input type="hidden" name="userId" value={userId} />
      <Button
        type="submit"
        variant="ghost"
        className={`${menuRow} justify-start text-foreground`}
        focusableWhenDisabled={isPending}
        disabled={isPending || !hasUserid}
      >
        {isPending ? t("sending") : t("send")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
      ) : state.status ? (
        <span
          role={inMenu && state.status !== "sent" ? "alert" : "status"}
          className={
            state.status === "sent"
              ? "text-muted-foreground text-xs"
              : "text-destructive text-xs"
          }
        >
          {t(`status.${state.status}`)}
          {state.detail ? (
            <span className="text-muted-foreground"> ({state.detail})</span>
          ) : null}
        </span>
      ) : null}
    </form>
  );
}
