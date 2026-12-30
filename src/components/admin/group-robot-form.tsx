"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";

import { setGroupRobotAction, type GroupRobotState } from "@/app/actions/admin";
import { Way, Ways } from "@/components/settings/settings-parts";
import { ShownOrgField, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: GroupRobotState = {};

/**
 * Where the org's Group Robot webhook is set.
 *
 * **The stored URL is never rendered here.** The box is always empty, and what the
 * screen reports is whether a robot is configured and when it last changed. The webhook
 * is a bearer credential — whoever holds it can post to the company group as this app —
 * and a page that could echo it is a page that eventually does, into a screenshot or a
 * shared browser.
 *
 * The box is a plain text input rather than a masked one, deliberately. The value
 * arrives by paste, it is validated the moment it is submitted, and it is never shown
 * again — so masking an always-empty field would signal secrecy without adding any,
 * while hiding a mis-paste at the one moment it can still be seen.
 */
export function GroupRobotForm({ configured }: { configured: boolean }) {
  const t = useTranslations("groupRobot");
  const [state, formAction] = useActionState(setGroupRobotAction, initialState);
  const { keep, typed } = useTyped(state.status);

  return (
    <form action={formAction} onSubmit={keep}>
      <ShownOrgField />
      <Ways>
        <Way title={configured ? t("replace") : t("label")}>
          <p id="webhook-help">{configured ? t("replaceHelp") : t("help")}</p>
          <Label htmlFor="webhook" className="sr-only">
            {t("label")}
          </Label>
          <div className="mt-2 flex flex-col items-start gap-2">
            <Input
              id="webhook"
              aria-describedby="webhook-help"
              name="webhook"
              type="url"
              defaultValue={typed("webhook", "")}
              placeholder={t("placeholder")}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
            />
            <Save main={!configured} />
          </div>
          {state.status ? (
            <p
              role="status"
              className={
                state.status === "saved" || state.status === "cleared"
                  ? "text-muted-foreground mt-1"
                  : "text-destructive mt-1"
              }
            >
              {t(`status.${state.status}`)}
            </p>
          ) : null}
        </Way>
        {configured ? (
          <Way title={t("remove")}>
            <p>{t("removeHelp")}</p>
            <div className="mt-2">
              <Remove />
            </div>
          </Way>
        ) : null}
      </Ways>
    </form>
  );
}

/** Whether an address is saved, and when it was. Never the address itself. */
export function GroupRobotStatus({
  configured,
  updatedAt,
}: {
  configured: boolean;
  updatedAt: string | null;
}) {
  const t = useTranslations("groupRobot");
  const format = useFormatter();

  return (
    <dl>
      <dt className="field-label">{t("label")}</dt>
      <dd>
        {configured
          ? t("configured", {
              when: updatedAt ? format.dateTime(new Date(updatedAt)) : "",
            })
          : t("notConfigured")}
      </dd>
    </dl>
  );
}

/**
 * The two buttons of one form, each saying only what *it* is doing: the form knows that
 * something is being sent, and the button's own name in the data is what says which.
 */
function useSending() {
  const { pending, data } = useFormStatus();
  const clearing = pending && data?.get("intent") === "clear";

  return { pending, clearing };
}

function Save({ main }: { main: boolean }) {
  const t = useTranslations("groupRobot");
  const { pending, clearing } = useSending();

  return (
    <Button type="submit" variant={main ? "default" : "outline"} disabled={pending}>
      {pending && !clearing ? t("saving") : t("save")}
    </Button>
  );
}

function Remove() {
  const t = useTranslations("groupRobot");
  const { pending, clearing } = useSending();

  return (
    <Button
      type="submit"
      name="intent"
      value="clear"
      variant="destructive"
      disabled={pending}
    >
      {clearing ? t("removing") : t("remove")}
    </Button>
  );
}
