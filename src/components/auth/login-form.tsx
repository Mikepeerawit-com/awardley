"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { signInAction, type SignInState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: SignInState = {};

export function LoginForm({ linkError = false }: { linkError?: boolean }) {
  const t = useTranslations("login");
  const [state, formAction, isPending] = useActionState(signInAction, initialState);

  const error = state.error ?? (linkError ? ("link" as const) : undefined);

  return (
    <form action={formAction} className="flex flex-col gap-field">

      <div className="flex flex-col gap-label">
        <Label htmlFor="email">{t("email")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          defaultValue={state.email}
          required
        />
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="password">{t("password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>

      <Button type="submit" size="lg" disabled={isPending} className="mt-1 w-full">
        {isPending ? t("submitting") : t("submit")}
      </Button>
      {error ? (
        <p
          role="alert"
          className="text-destructive"
        >
          {t(`error.${error}`)}
        </p>
      ) : null}
    </form>
  );
}
