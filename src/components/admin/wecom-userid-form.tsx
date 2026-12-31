"use client";

import { useTranslations } from "next-intl";

import { setWecomUseridAction, type WecomState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initialState: WecomState = {};

export function WecomUseridForm({
  userId,
  name,
  value,
}: {
  userId: string;
  name?: string;
  value: string | null;
}) {
  const t = useTranslations("people.wecom");
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    setWecomUseridAction,
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <form
      action={formAction}
      onSubmit={keep}
      ref={form}
      className="flex min-w-0 flex-wrap items-center gap-2 max-lg:col-span-2 max-lg:mt-1 max-lg:pr-2"
    >
      <ShownOrgField />
      <input type="hidden" name="userId" value={userId} />
      {/* Where there are no columns to head, the field says what it is for itself. */}
      <span aria-hidden className="text-muted-foreground text-xs lg:hidden">
        {t("label")}
      </span>
      <Input
        name="wecomUserid"
        defaultValue={typed("wecomUserid", value ?? "")}
        placeholder={t("placeholder")}
        aria-label={name ? t("forPerson", { name }) : t("label")}
        autoCapitalize="none"
        autoCorrect="off"
        className="ml-auto min-w-20 flex-1 rounded-none border-x-0 border-t-0 bg-transparent placeholder:text-ink-faint focus-visible:rounded-control max-lg:max-w-50 lg:h-7 lg:px-2"
      />
      <Button type="submit" variant="ghost" size="sm" disabled={isPending}>
        {isPending ? t("saving") : t("save")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
      ) : state.status ? (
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
