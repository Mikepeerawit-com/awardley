"use client";

import { useActionState, useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { addAssigneeAction, type TenderFormState } from "@/app/actions/tenders";
import {
  Panel,
  PanelBody,
  PanelFoot,
  PanelRefusal,
  panelAside,
  panelMain,
} from "@/components/panel/panel";
import { FoundOneAside, NoSupplierFoundForm } from "@/components/quotes/no-supplier-found-form";
import { QuoteForm } from "@/components/quotes/quote-form";
import { QuotedItem, type QuotedItemFacts } from "@/components/quotes/quoted-item";
import type { Asking } from "@/components/suppliers/whom-to-ask";
import { PeopleNames } from "@/components/tenders/request-step";
import { Button } from "@/components/ui/button";
import { whileBusy } from "@/components/ui/keeps-focus";
import { lostReply } from "@/lib/lost-reply";
import type { Member } from "@/lib/org/members";
import { shortNames } from "@/lib/org/short-names";
import type { SubmittedQuote } from "@/lib/quotes/quote-form";
import type { NoSupplierFound } from "@/lib/quotes/quotes";

/**
 * **Adding a price**, or the answer that there is none to be had (ADR-0045).
 *
 * One panel with two faces. Turning to the other one and back loses nothing: what was typed
 * stays in the face that is put away. "No supplier found" closes the panel once it is saved,
 * except over photos that were picked for a price: then the form with them comes back.
 *
 * Somebody who is not finding prices for the Item cannot add one (ADR-0033), and is given the
 * way in rather than a refusal: one press puts them on it, and the form takes its place.
 */
export function AddQuote({
  item,
  itemId,
  defaults,
  reportingCurrency,
  photoAllowance,
  asking,
  noSupplier,
  assignees,
  readerId,
}: {
  item: QuotedItemFacts;
  itemId: string;
  defaults: SubmittedQuote;
  reportingCurrency: string;
  photoAllowance: number | null;
  /** Whom to ask. Nobody is named to somebody who is not finding prices for the Item. */
  asking?: Asking;
  /** Who answered "No supplier found", of the answers this reader may be told. */
  noSupplier: NoSupplierFound[];
  assignees: Member[];
  readerId: string;
}) {
  const t = useTranslations("quotes");
  const [isNoSupplier, setIsNoSupplier] = useState(false);
  const [note, setNote] = useState("");
  /** The form of the price holds photos, which may exist nowhere else. */
  const isHolding = useRef(false);
  const onHolding = useCallback((isHeld: boolean) => {
    isHolding.current = isHeld;
  }, []);
  const isFinder = assignees.some((person) => person.id === readerId);
  const mine = noSupplier.find((answer) => answer.userId === readerId);
  const shared = { tenderId: item.tenderId, tenderItemId: itemId, reportingCurrency };
  const face = !isFinder ? "not_finder" : isNoSupplier && !mine ? "no_supplier" : "price";
  const about = (
    <>
      <QuotedItem item={item} />
      {noSupplier.length > 0 ? (
        <ul className="type-quiet mb-5 flex flex-col gap-1 lg:mb-4">
          {noSupplier.map((answer) => (
            <li key={answer.userId} className="break-words">
              <Answer {...answer} isMine={answer === mine} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  return (
    <Panel
      title={face === "no_supplier" ? t("noSupplier.title") : t("addTitle")}
      view={face}
      row={`item-${itemId}`}
    >
      {face === "not_finder" ? (
        <AddMeFirst
          tenderId={item.tenderId}
          itemId={itemId}
          readerId={readerId}
          assignees={assignees}
          about={about}
        />
      ) : (
        <div hidden={face !== "price"} className="flex min-h-0 flex-1 flex-col">
          <QuoteForm
            {...shared}
            defaults={defaults}
            photoAllowance={photoAllowance}
            // Whoever answered that nobody has it is not waiting for anybody.
            asking={asking && { ...asking, mayAsk: asking.mayAsk && mine === undefined }}
            onHolding={onHolding}
            about={about}
            aside={(isSaving) =>
              mine ? (
                <FoundOneAside {...shared} isSaving={isSaving} />
              ) : (
                <button
                  type="button"
                  className={panelAside}
                  {...whileBusy(isSaving)}
                  onClick={() => (isSaving ? undefined : setIsNoSupplier(true))}
                >
                  {t("noSupplier.title")}
                </button>
              )
            }
          />
        </div>
      )}
      {face === "no_supplier" ? (
        <NoSupplierFoundForm
          {...shared}
          about={about}
          note={note}
          onNote={setNote}
          onInstead={() => setIsNoSupplier(false)}
          staysOpen={() => isHolding.current}
        />
      ) : null}
    </Panel>
  );
}

function Answer({ name, note, isMine }: { name: string; note: string | null; isMine: boolean }) {
  const t = useTranslations("quotes.noSupplier");

  if (isMine) return note === null ? t("mine") : t("mineWithNote", { note });

  return note === null ? t("by", { name }) : t("byWithNote", { name, note });
}

function AddMeFirst({
  tenderId,
  itemId,
  readerId,
  assignees,
  about,
}: {
  tenderId: string;
  itemId: string;
  readerId: string;
  assignees: Member[];
  about: React.ReactNode;
}) {
  const t = useTranslations();
  const [state, formAction, isPending] = useActionState<TenderFormState, FormData>(
    (previous, formData) =>
      addAssigneeAction(previous, formData).catch((error: unknown) => {
        const reply = lostReply(error);

        return reply === "failed" ? { error: reply } : { error: "connection_lost" as const };
      }),
    {},
  );

  return (
    <form action={formAction} className="flex min-h-0 flex-1 flex-col">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="userId" value={readerId} />

      <PanelBody>
        {about}
        <p className="text-sm break-words">{t("quotes.notAssignee")}</p>
        <p className="type-quiet mt-1 break-words">
          {t("tenders.assignees.title")}
          {": "}
          <PeopleNames people={assignees.map(({ id }) => id)} names={shortNames(assignees)} />
        </p>
        {state.error === undefined || isPending ? null : (
          <PanelRefusal>
            {state.error === "connection_lost"
              ? t("quotes.notSaved.unanswered.joining")
              : t(`tenders.error.${state.error}`)}
          </PanelRefusal>
        )}
      </PanelBody>
      <PanelFoot>
        <Button type="submit" data-first focusableWhenDisabled disabled={isPending} className={panelMain}>
          {isPending ? t("tenders.assignees.addingMe") : t("tenders.assignees.addMe")}
        </Button>
      </PanelFoot>
    </form>
  );
}
