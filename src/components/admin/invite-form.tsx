"use client";

import { useTranslations } from "next-intl";

import { inviteAction, type InviteState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";

const initialState: InviteState = {};

export function InviteForm() {
  const t = useTranslations("people.invite");
  const role = useTranslations("people.accountant");
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    inviteAction,
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <form
      action={formAction}
      onSubmit={keep}
      ref={form}
      aria-labelledby="invite-title"
      className="border-hairline-soft flex flex-col gap-3 border-t px-4 pt-4 lg:mt-2 lg:px-12"
    >
      <h2 id="invite-title" className="type-subhead">{t("title")}</h2>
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

        <div className="flex flex-col gap-label lg:w-45">
          <Label htmlFor="invite-role">{role("role")}</Label>
          <NativeSelect
            id="invite-role"
            name="role"
            defaultValue={typed("role", "member")}
            aria-describedby="invite-role-help"
          >
            <option value="member">{role("member")}</option>
            <option value="accountant">{role("label")}</option>
          </NativeSelect>
        </div>

        <Button type="submit" size="lg" disabled={isPending}>
          {isPending ? t("submitting") : t("submit")}
        </Button>
      </div>
      <p id="invite-role-help" className="text-muted-foreground text-xs">{role("roleHelp")}</p>
      {problem ? (
        <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
      ) : state.status ? (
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
