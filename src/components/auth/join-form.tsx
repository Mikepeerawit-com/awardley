"use client";

import { useActionState } from "react";

import { joinAction, type JoinState } from "@/app/auth/confirm/join/actions";
import { InEveryLanguage, type JoinMessage } from "@/components/auth/join-screen";
import { joinWording } from "@/components/auth/join-wording";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { locales } from "@/i18n/config";

const initialState: JoinState = {};

/**
 * The password and one button, because the link is used up only together with a password.
 * A real form with the token in it, so it also works in a webview where the script is late
 * or never arrives.
 */
export function JoinForm({ tokenHash }: { tokenHash: string }) {
  const [state, formAction, isPending] = useActionState(joinAction, initialState);
  const { error } = state;

  return (
    <form action={formAction} className="flex flex-col gap-field">

      {error === "link_invalid" || error === "disabled" ? (
        // For somebody who has a password already. A plain anchor, not
        // `next/link`, as on `/signup`'s closed notice.
        <a
          href="/login"
          className="text-signal-ink flex min-h-11 items-center self-start font-medium underline underline-offset-4 lg:min-h-7"
        >
          <OnOneLine message={(words) => words.signIn} />
        </a>
      ) : (
        <>
          <input type="hidden" name="token_hash" value={tokenHash} />

          <div className="flex flex-col gap-label">
            <Label htmlFor="password">
              <OnOneLine message={(words) => words.password} />
            </Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
            />
            <p className="type-quiet">
              <OnOneLine message={(words) => words.requirement} />
            </p>
          </div>

          <div className="flex flex-col gap-label">
            <Label htmlFor="confirmation">
              <OnOneLine message={(words) => words.confirmation} />
            </Label>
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
            <OnOneLine message={(words) => (isPending ? words.submitting : words.submit)} />
          </Button>
        </>
      )}
      {error ? (
        <div
          role="alert"
          className="text-destructive"
        >
          <InEveryLanguage message={(words) => words.error[error]} />
        </div>
      ) : null}
    </form>
  );
}

/** "Join / 加入", the way the Invite email writes its own link. */
function OnOneLine({ message }: { message: JoinMessage }) {
  return (
    <span>
      {locales.map((locale, index) => (
        <span key={locale}>
          {index > 0 ? " / " : null}
          <span lang={locale}>{message(joinWording[locale])}</span>
        </span>
      ))}
    </span>
  );
}
