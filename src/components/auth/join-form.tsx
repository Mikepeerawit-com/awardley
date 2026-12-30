"use client";

import { useActionState } from "react";

import { joinAction, type JoinState } from "@/app/auth/confirm/join/actions";
import { InEveryLanguage, type JoinMessage } from "@/components/auth/join-screen";
import { joinWording } from "@/components/auth/join-wording";
import { Button } from "@/components/ui/button";
import { locales } from "@/i18n/config";

const initialState: JoinState = {};

/**
 * One button. A real form with the token in it, so it also works in a webview where the
 * script is late or never arrives.
 */
export function JoinForm({ tokenHash }: { tokenHash: string }) {
  const [state, formAction, isPending] = useActionState(joinAction, initialState);
  const { error } = state;

  return (
    <form action={formAction} className="flex flex-col gap-field">

      {error === "link_invalid" ? (
        // For somebody who has already joined and has a password. A plain anchor, not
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
