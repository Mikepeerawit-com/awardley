"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { setWecomUseridAction, type WecomState } from "@/app/actions/admin";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initialState: WecomState = {};

export function WecomUseridForm({
  userId,
  value,
}: {
  userId: string;
  value: string | null;
}) {
  const t = useTranslations("people.wecom");
  const [state, formAction, isPending] = useActionState(
    setWecomUseridAction,
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <form
      action={formAction}
      onSubmit={keep}
      className="flex w-full flex-wrap items-center gap-1.5 lg:w-auto"
    >
      <ShownOrgField />
      <input type="hidden" name="userId" value={userId} />
      {/* Where there are no columns to head, the field says what it is for itself. */}
      <span aria-hidden className="text-ink-faint w-full text-xs lg:w-auto xl:hidden">
        {t("label")}
      </span>
      <Input
        name="wecomUserid"
        defaultValue={typed("wecomUserid", value ?? "")}
        placeholder={t("placeholder")}
        aria-label={t("label")}
        autoCapitalize="none"
        autoCorrect="off"
        className="min-w-0 flex-1 lg:w-28 lg:flex-none xl:w-36"
      />
      <Button type="submit" variant="outline" disabled={isPending}>
        {isPending ? t("saving") : t("save")}
      </Button>
      {state.status ? (
        <span
          role="status"
          className={
            state.status === "saved"
              ? "text-muted-foreground text-xs"
              : "text-destructive text-xs"
          }
        >
          {t(`status.${state.status}`)}
        </span>
      ) : null}
    </form>
  );
}
