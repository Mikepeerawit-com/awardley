"use client";

import { useTranslations } from "next-intl";

import { setAccountantAction, type AccountantState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { menuRow } from "@/components/request/pop";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";

const initialState: AccountantState = {};

/**
 * Makes a colleague the accountant, or an ordinary member again. Stays pressable for somebody
 * who still has work: the server refuses, and the sentence says which requests to hand over.
 */
export function AccountantControl({
  userId,
  isAccountant,
}: {
  userId: string;
  isAccountant: boolean;
}) {
  const t = useTranslations("people.accountant");
  const { state, formAction, problem, isPending } = useSettingsAction(
    setAccountantAction,
    initialState,
  );
  const saved = state.status === "given" || state.status === "taken";

  return (
    <form action={formAction} className="flex flex-col items-start gap-1">
      <ShownOrgField />
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="intent" value={isAccountant ? "take" : "give"} />
      <Button
        type="submit"
        variant="ghost"
        className={`${menuRow} justify-start text-foreground`}
        focusableWhenDisabled
        disabled={isPending}
      >
        {isAccountant ? t(isPending ? "taking" : "take") : t(isPending ? "giving" : "give")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive px-2 text-xs">{problem}</p>
      ) : state.status ? (
        <p
          role={saved ? "status" : "alert"}
          className={`px-2 text-xs ${saved ? "text-muted-foreground" : "text-destructive"}`}
        >
          {t(`status.${state.status}`, { work: state.work ?? "" })}
        </p>
      ) : null}
    </form>
  );
}
