"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { inviteAction, type InviteState } from "@/app/actions/admin";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: InviteState = {};

export function InviteForm() {
  const t = useTranslations("people.invite");
  const [state, formAction, isPending] = useActionState(inviteAction, initialState);
  const { keep, typed } = useTyped(state.status);

  return (
    <form action={formAction} onSubmit={keep} className="flex flex-col gap-field">
      <ShownOrgField />

      <div className="flex flex-col gap-field lg:flex-row lg:items-end lg:gap-3">
        <div className="flex flex-col gap-label lg:w-55">
          <Label htmlFor="invite-name">{t("name")}</Label>
          <Input id="invite-name" name="name" defaultValue={typed("name", "")} required />
        </div>

        <div className="flex flex-col gap-label lg:w-70">
          <Label htmlFor="invite-email">{t("email")}</Label>
          <Input
            id="invite-email"
            name="email"
            defaultValue={typed("email", "")}
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            required
          />
        </div>

        <Button type="submit" size="lg" disabled={isPending}>
          {isPending ? t("submitting") : t("submit")}
        </Button>
      </div>
      {state.status ? (
        <p
          role="status"
          className={
            state.status === "sent"
              ? "text-muted-foreground"
              : "text-destructive"
          }
        >
          {t(`status.${state.status}`)}
        </p>
      ) : null}
    </form>
  );
}
