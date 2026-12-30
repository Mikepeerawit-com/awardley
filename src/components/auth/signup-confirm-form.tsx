"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { confirmSignUpAction, type ConfirmSignupState } from "@/app/actions/signup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SignupDetails, SignupError } from "@/lib/auth/signup";

const initialState: ConfirmSignupState = {};

/** The refusals no second try on this page can fix, where the way on is signing in. */
const final: SignupError[] = ["closed", "link_invalid", "email_taken"];

export function SignupProblem({ error }: { error: SignupError }) {
  const t = useTranslations("signup");

  return (
    <>
      <p
        role="alert"
        className="text-destructive"
      >
        {t(`error.${error}`)}
      </p>
      {final.includes(error) ? (
        // A plain anchor, not `next/link`, as on `/signup`'s closed notice.
        <a
          href="/login"
          className="text-signal-ink flex min-h-11 items-center self-start font-medium underline underline-offset-4 lg:min-h-7"
        >
          {t("closed.signIn")}
        </a>
      ) : null}
    </>
  );
}

/** One answer from the sign-up form, under the label the form gave it. */
function Answer({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="field-label break-words">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

export function SignupConfirmForm({
  token,
  details,
}: {
  token: string;
  details: Omit<SignupDetails, "email">;
}) {
  const t = useTranslations("signup");
  const [state, formAction, isPending] = useActionState(confirmSignUpAction, initialState);

  if (state.error && final.includes(state.error)) {
    return <SignupProblem error={state.error} />;
  }

  return (
    <form action={formAction} className="flex flex-col gap-field">

      <input type="hidden" name="token" value={token} />

      {/*
        Shown and not editable: somebody else may have filled in the form for this
        address, and saving a password is what turns these into an organisation.
      */}
      <dl className="flex flex-col gap-field">
        <Answer label={t("organisation")} value={details.organisation} />
        <Answer label={t("name")} value={details.name} />
        <Answer label={t("reportingCurrency")} value={details.reportingCurrency} />
      </dl>
      <p className="text-muted-foreground">
        {t.rich("confirm.wrong", {
          link: (words) => (
            // A plain anchor, not `next/link`, as in `SignupProblem`.
            <a href="/signup" className="text-signal-ink font-medium underline underline-offset-4">
              {words}
            </a>
          ),
        })}
      </p>

      <div className="flex flex-col gap-label">
        <Label htmlFor="password">{t("password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <p className="type-quiet">{t("requirement")}</p>
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="confirmation">{t("confirmation")}</Label>
        <Input
          id="confirmation"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
      </div>

      <Button type="submit" size="lg" disabled={isPending} className="mt-1 w-full">
        {isPending ? t("confirm.submitting") : t("confirm.submit")}
      </Button>
      {state.error ? <SignupProblem error={state.error} /> : null}
    </form>
  );
}
