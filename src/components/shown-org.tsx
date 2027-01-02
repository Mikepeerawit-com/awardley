"use client";

import {
  createContext,
  Fragment,
  useContext,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { shownOrgField } from "@/lib/org/shown-org";

const ShownOrgContext = createContext("");

/**
 * Which organisation what is inside was drawn for. A form inside says so with
 * {@link ShownOrgField}, and starts again when the page is drawn for another one: what was
 * typed was about the first.
 */
export function ShownOrg({ orgId, children }: { orgId: string; children: ReactNode }) {
  return (
    <ShownOrgContext.Provider value={orgId}>
      <Fragment key={orgId}>{children}</Fragment>
    </ShownOrgContext.Provider>
  );
}

/** The same for what is saved without a form, as an upload is. */
export const useShownOrg = () => useContext(ShownOrgContext);

/** For a form that saves to the organisation itself. Its action refuses it without this. */
export function ShownOrgField() {
  return <input type="hidden" name={shownOrgField} value={useShownOrg()} />;
}

/**
 * What was typed on a form that was refused for its organisation. There is nothing wrong with
 * it, and it is sent again as it is; but React resets a form after every action, a refused one
 * included, putting each input back to its `defaultValue`. So `keep` goes on the form, and
 * `typed` is what each `defaultValue` is. Kept here in the browser: one of these is a secret.
 */
export function useTyped(status: string | undefined) {
  const [sent, setSent] = useState<FormData | null>(null);

  return {
    keep: (event: FormEvent<HTMLFormElement>) => setSent(new FormData(event.currentTarget)),
    typed: (name: string, otherwise: string) =>
      status === "other_org" && sent !== null ? String(sent.get(name) ?? otherwise) : otherwise,
  };
}
