"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  clearSubmissionAction,
  recordSubmissionAction,
} from "@/app/actions/tenders";
import { PriceSheetPanel } from "@/components/price-sheet/price-sheet-step";
import { useOpened } from "@/components/request/opened";
import { PeopleForAll } from "@/components/request/people-for-all";
import { MoreTrigger, Pop, menuRow, useMenuAction } from "@/components/request/pop";
import { everyItem } from "@/components/tenders/request-step";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { whileBusy } from "@/components/ui/keeps-focus";
import type { Member } from "@/lib/org/members";
import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";

/**
 * **What can be done with the whole client request**, behind the "···" at the top: the price
 * sheet, the people for every Item with no price yet, marking it as sent and taking that back,
 * and its form. The next step opens the same box of people, and it then stands under that.
 *
 * `owner` is null for a colleague, who may correct the client request and nothing else here:
 * only the Owner records what was sent and has a price sheet (ADR-0044).
 */
export function RequestMenu({
  tenderId,
  owner,
}: {
  tenderId: string;
  owner: {
    /** Null on a plan without one, or on a plan that could not be read. */
    priceSheet: PriceSheetSummary | "unreadable" | null;
    isSent: boolean;
    /** Who is on each Item with no price yet, and who there is to ask. */
    asking: { finders: string[][]; members: Member[]; readerId: string };
  } | null;
}) {
  const t = useTranslations("tenders");
  const sheet = useTranslations("priceSheet");
  const { people, setPeople } = useOpened();
  const [view, setView] = useState<"menu" | "sheet" | "people" | null>(null);
  // Every Item priced, there is nobody to ask, and the box is not offered.
  const asking = owner !== null && owner.asking.finders.length > 0 ? owner.asking : null;
  const isAlone = asking?.members.length === 1;
  const fromNextStep = asking !== null && people === everyItem;
  const isAsking = asking !== null && (fromNextStep || view === "people");
  const close = () => {
    setView(null);
    if (people === everyItem) setPeople(null);
  };

  return (
    <Pop
      open={isAsking || (view !== null && view !== "people")}
      onOpenChange={(open) => (open ? setView("menu") : close())}
      label={
        isAsking
          ? t(isAlone ? "request.askAll.titleSelf" : "request.askAll.title", { count: asking.finders.length })
          : view === "sheet"
            ? sheet("open")
            : t("request.more")
      }
      trigger={<MoreTrigger label={t("request.more")} />}
      anchor={
        fromNextStep
          ? () => document.getElementById("next-step")?.closest("section") ?? null
          : undefined
      }
      align={fromNextStep ? "start" : "end"}
      sheet={isAsking || view === "sheet"}
      className={isAsking ? "lg:w-90" : undefined}
    >
      {isAsking ? (
        <PeopleForAll tenderId={tenderId} {...asking} />
      ) : view === "sheet" && owner?.priceSheet ? (
        <PriceSheetPanel tenderId={tenderId} summary={owner.priceSheet} onClose={close} />
      ) : (
        <>
          {owner?.priceSheet ? (
            <button type="button" className={menuRow} onClick={() => setView("sheet")}>
              {sheet("open")}
            </button>
          ) : null}
          {asking === null ? null : (
            <button type="button" className={menuRow} onClick={() => setView("people")}>
              {t(isAlone ? "request.askAll.openSelf" : "request.askAll.open", {
                count: asking.finders.length,
              })}
            </button>
          )}
          {owner === null ? null : (
            <Sent tenderId={tenderId} isSent={owner.isSent} onSaved={close} />
          )}
          <Link href={`/tenders/${tenderId}/edit`} prefetch={false} className={menuRow}>
            {t("edit")}
          </Link>
        </>
      )}
    </Pop>
  );
}

/**
 * "The Bid went out", or "it did not, after all". The way back is load-bearing: no column says
 * a submission was missed, its absence does (ADR-0003), so one recorded on the wrong Tender
 * takes that Tender out of the one group on the list that exists to be loud.
 */
function Sent({
  tenderId,
  isSent,
  onSaved,
}: {
  tenderId: string;
  isSent: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations("tenders.outcome");
  const [state, formAction, isPending] = useMenuAction(
    isSent ? clearSubmissionAction : recordSubmissionAction,
    onSaved,
  );

  return (
    <form action={formAction}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <button type="submit" className={menuRow} {...whileBusy(isPending)}>
        {isSent ? t(isPending ? "clearing" : "clear") : t(isPending ? "recording" : "record")}
      </button>
      <TenderProblemNotice error={state.error} />
    </form>
  );
}
