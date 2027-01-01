"use client";

import Link from "next/link";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";

import { setGroupRobotAction, type GroupRobotState } from "@/app/actions/admin";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Fact, Way, Ways } from "@/components/settings/settings-parts";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { instantDayFormat } from "@/lib/calendar-date";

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
  const { state, formAction, problem, intent, form } = useSettingsAction(
    setGroupRobotAction,
    initialState,
  );

  const byRemove = configured && intent === "clear";
  const saved = state.status === "saved" || state.status === "cleared";
  const reply = problem ? (
    <p role="alert" className="text-destructive mt-1 text-xs">{problem}</p>
  ) : state.status ? (
    <p role="status" className={saved ? "text-muted-foreground mt-1" : "text-destructive mt-1"}>
      {t(`status.${state.status}`)}
    </p>
  ) : null;

  return (
    <form action={formAction} ref={form}>
      <ShownOrgField />
      <Ways wide>
        <Way title={configured ? t("replace") : t("label")}>
          <p id="webhook-help">{configured ? t("replaceHelp") : t("help")}</p>
          <Label htmlFor="webhook" className="sr-only">
            {t("label")}
          </Label>
          <div className="mt-2 flex flex-col items-start gap-3">
            <Input
              id="webhook"
              aria-describedby="webhook-help"
              name="webhook"
              type="url"
              defaultValue=""
              placeholder={t("placeholder")}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
            />
            <Save main={!configured} />
          </div>
          {byRemove ? null : reply}
        </Way>
        {configured ? (
          <Way title={t("remove")}>
            <p>{t("removeHelp")}</p>
            <div className="mt-2">
              <Remove />
            </div>
            {byRemove ? reply : null}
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
  timezone,
}: {
  configured: boolean;
  updatedAt: string | null;
  /** The organisation's, which is what decides the day it was saved on. */
  timezone: string;
}) {
  const t = useTranslations("groupRobot");
  const format = useFormatter();

  return (
    <>
      {configured ? (
        <dl>
          <Fact label={t("label")}>
            {updatedAt
              ? t("configured", {
                  when: format.dateTime(new Date(updatedAt), instantDayFormat(timezone)),
                })
              : t("saved")}
          </Fact>
        </dl>
      ) : (
        <p>{t("notConfigured")}</p>
      )}
      <p className="text-muted-foreground">
        {t("description")}
        {configured ? (
          <>
            {" "}
            {t.rich("check", {
              people: (words) => (
                <Link
                  href="/settings/people"
                  prefetch={false}
                  className="text-foreground inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-4 lg:min-h-0 lg:min-w-0"
                >
                  {words}
                </Link>
              ),
            })}
          </>
        ) : null}
      </p>
    </>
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
