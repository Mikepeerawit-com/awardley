"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  clearSubmissionAction,
  recordSubmissionAction,
  type TenderFormState,
} from "@/app/actions/tenders";
import { PriceSheetPanel } from "@/components/price-sheet/price-sheet-step";
import { MoreTrigger, Pop, menuRow, useMenuAction } from "@/components/request/pop";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { whileBusy } from "@/components/ui/keeps-focus";
import type { PriceSheetSummary } from "@/lib/price-sheet/price-sheet";

/**
 * **What can be done with the whole client request**, behind the "···" at the top: the price
 * sheet, marking it as sent and taking that back, and its form.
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
  } | null;
}) {
  const t = useTranslations("tenders");
  const sheet = useTranslations("priceSheet");
  const [view, setView] = useState<"menu" | "sheet" | null>(null);
  const close = () => setView(null);

  return (
    <Pop
      open={view !== null}
      onOpenChange={(open) => setView(open ? "menu" : null)}
      label={view === "sheet" ? sheet("open") : t("request.more")}
      trigger={<MoreTrigger label={t("request.more")} />}
      sheet={view === "sheet"}
    >
      {view === "sheet" && owner?.priceSheet ? (
        <PriceSheetPanel tenderId={tenderId} summary={owner.priceSheet} onClose={close} />
      ) : (
        <>
          {owner?.priceSheet ? (
            <button type="button" className={menuRow} onClick={() => setView("sheet")}>
              {sheet("open")}
            </button>
          ) : null}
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
  const [state, formAction, isPending] = useMenuAction<TenderFormState>(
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
