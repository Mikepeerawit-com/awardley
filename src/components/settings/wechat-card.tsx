"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

import {
  connectWechatAction,
  disconnectWechatAction,
  type WechatState,
} from "@/app/actions/wechat";
import { pageRow } from "@/components/frame/account-settings";
import { useShownOrgId } from "@/components/frame/page-org";
import { Button } from "@/components/ui/button";

const initialState: WechatState = {};

/** How often the page asks whether the code it shows has been used. */
const askEveryMs = 5_000;

/** And for how long, which is as long as a code works. */
const askForMs = 10 * 60_000;

type WechatCardProps = {
  /** The organisation the page was drawn for. The button sends it back with the press. */
  orgId: string;
  connectedOn: string | null;
};

/**
 * One row an organisation: another one starts afresh, with no code of the last one's.
 *
 * **Nothing to press unless the menu names the same organisation.** `PageOrg` loads such a page
 * again, and until it is there this row says so. The actions ask the server again either way.
 */
export function WechatCard(props: WechatCardProps) {
  const t = useTranslations("wechat");
  const shownOrgId = useShownOrgId();

  if (props.orgId !== shownOrgId) {
    return (
      <section className={`${pageRow} border-hairline-soft border-t`}>
        <h3>{t("title")}</h3>
        <p className="type-quiet">{t("outOfDate")}</p>
      </section>
    );
  }

  return <OrgWechatCard key={props.orgId} {...props} />;
}

/**
 * One row: WeChat, whether it is connected, and the one thing to do about it. Under it, once
 * asked for, the code.
 *
 * **The code sits in the live region, and nowhere else.** The region is there from the start,
 * because one that arrives together with its text is often never announced, and there is no
 * second copy for a screen reader to say again.
 *
 * **It is one button whatever it says**, and it can keep the focus while it is working, so
 * pressing it never takes the keyboard's place away.
 *
 * The time is the reader's own, unlike a deadline: it is ten minutes from now on the clock in
 * front of them. It is only ever drawn after a press, so the server never draws another one.
 */
function OrgWechatCard({ orgId, connectedOn }: WechatCardProps) {
  const t = useTranslations("wechat");
  const locale = useLocale();
  const connected = connectedOn !== null;
  // One each, and not one that is handed the other action: React does not see it change back to
  // the one the page was first drawn with, and the button would do the opposite of what it says.
  const connecting = useActionState(connectWechatAction, initialState);
  const disconnecting = useActionState(disconnectWechatAction, initialState);
  const [state, formAction, isPending] = connected ? disconnecting : connecting;

  // What the last press came to is about the connection as it was then. Once that has changed,
  // here or anywhere else, it is not said again: the code is used, and the fault is over.
  const [seen, setSeen] = useState<{ connectedOn: string | null; over: WechatState[] }>({
    connectedOn,
    over: [],
  });

  if (seen.connectedOn !== connectedOn) {
    setSeen({ connectedOn, over: [connecting[0], disconnecting[0]] });
  }

  const { code, failed } = seen.over.includes(state) ? initialState : state;
  const said = code !== undefined || failed === true;

  useAskingAgain(code);

  return (
    <section className="border-hairline-soft border-t">
      <form action={formAction} className={pageRow}>
        <input type="hidden" name="orgId" value={orgId} />
        <h3>{t("title")}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <p className="type-quiet">
            {connected ? t("connected", { date: connectedOn }) : t("notConnected")}
          </p>
          <Button
            type="submit"
            variant="outline"
            disabled={isPending}
            focusableWhenDisabled
          >
            {connected
              ? t(isPending ? "disconnecting" : "disconnect")
              : t(isPending ? "connecting" : code ? "newCode" : "connect")}
          </Button>
        </div>
      </form>

      <div role="status" className={said ? "flex flex-col gap-label px-4 pb-3 lg:px-12" : "sr-only"}>
        {code ? (
          <>
            <p translate="no" className="type-section select-all">
              {code}
            </p>
            <p className="type-quiet">
              {t("send", {
                time: new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(
                  new Date(state.expiresAt!),
                ),
              })}
            </p>
          </>
        ) : null}
        {failed ? <p className="text-destructive text-xs">{t("failed")}</p> : null}
      </div>
    </section>
  );
}

/**
 * **The code is used somewhere else**, in the chat, and nothing tells this page. So while one is
 * shown the page is asked for again: on coming back to it from the chat on the same device, and
 * every few seconds until the code runs out, for somebody who sends it from their phone with this
 * open on a computer. Not while nobody can see it.
 */
function useAskingAgain(code: string | undefined) {
  const router = useRouter();

  useEffect(() => {
    if (code === undefined) return;

    const ask = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(ask, askEveryMs);
    const end = setTimeout(() => clearInterval(timer), askForMs);

    document.addEventListener("visibilitychange", ask);

    return () => {
      clearInterval(timer);
      clearTimeout(end);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [code, router]);
}
