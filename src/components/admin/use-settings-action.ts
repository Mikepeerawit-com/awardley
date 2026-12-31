"use client";

import { useActionState, useLayoutEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import { lostReply } from "@/lib/lost-reply";

/**
 * React resets a form even when the answer is a refusal. Leave its fields alone unless
 * the answer was yes and they still say what was sent. In particular, never send a group
 * address back from the server to fill the box after a refusal.
 */
export function useSettingsAction<S extends { status?: string }>(
  action: (previous: S, data: FormData) => Promise<S>,
  initial: S,
) {
  const t = useTranslations("settingsReply");
  const form = useRef<HTMLFormElement>(null);
  const accepted = useRef<FormData | null>(null);
  type Reply = { state: S; problem?: string; intent?: FormDataEntryValue | null };
  const [reply, formAction, isPending] = useActionState<Reply, FormData>(
    async (previous, data) => {
      const intent = data.get("intent");
      accepted.current = null;
      try {
        const state = await action(previous.state, data);
        const saved = state.status === "sent" || state.status === "saved" || state.status === "cleared";
        if (form.current && saved) accepted.current = data;
        return { state, intent };
      } catch (error) {
        return { state: initial, intent, problem: t(lostReply(error)) };
      }
    },
    { state: initial },
  );

  // React pauses its event handlers during the reset, so listen on the form itself.
  useLayoutEffect(() => {
    const node = form.current;
    if (!node) return;

    function reset(event: Event) {
      const sent = accepted.current;
      accepted.current = null;
      const now = new FormData(event.currentTarget as HTMLFormElement);
      if (!sent || Array.from(now).some(([key, value]) => sent.get(key) !== value)) {
        event.preventDefault();
      }
    }

    node.addEventListener("reset", reset);
    return () => node.removeEventListener("reset", reset);
  }, []);

  return { ...reply, formAction, isPending, form };
}
