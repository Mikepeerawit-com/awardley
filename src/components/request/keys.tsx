"use client";

import { useTranslations } from "next-intl";
import { useActionState, type ReactNode } from "react";

import { selectQuoteAction } from "@/app/actions/comparison";
import { clearNoSupplierFoundAction, reopenQuoteAction } from "@/app/actions/quotes";
import { addAssigneeAction } from "@/app/actions/tenders";
import { SelectionProblemNotice } from "@/components/comparison/selection-problem";
import { QuoteProblemNotice } from "@/components/quotes/quote-problem";
import { rowKey } from "@/components/request/looks";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus } from "@/components/ui/keeps-focus";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { orNoAnswer, type NoAnswer, type PressAction } from "@/lib/lost-reply";
import { cn } from "@/lib/utils";

/**
 * A key that is a form of one press. The refusal goes on a line of its own under the row
 * (`c-problem`), where it has the width of a sentence.
 */
function RowKey<E extends string>({
  action,
  fields,
  label,
  pending,
  name,
  before,
  wide,
  problem,
}: {
  action: PressAction<E>;
  fields: Record<string, string>;
  label: string;
  pending: string;
  /** What the key is about, for a reader who cannot see the row it stands in. */
  name?: string;
  before?: ReactNode;
  wide?: boolean;
  problem: (error: E | "failed" | NoAnswer | undefined) => ReactNode;
}) {
  const [state, formAction, isPending] = useActionState(orNoAnswer(action), {});
  useUnfoldsWhenRefused(state);
  // Done, the key gives way to what is now true. The keyboard goes on from the "···" of the
  // same price, or from the Item: never from another key that saves with one press.
  const form = useHandsOnFocus<HTMLFormElement>((gone) => {
    const price = gone.closest(".price-row");
    const item = gone.closest(".item");

    return () =>
      price?.querySelector<HTMLElement>(".c-more button") ??
      item?.querySelector<HTMLElement>("h3 button");
  });

  return (
    <>
      <form
        ref={form}
        action={formAction}
        data-wide={wide || undefined}
        className="c-key relative flex items-center justify-end gap-2"
      >
        {Object.entries(fields).map(([field, value]) => (
          <input key={field} type="hidden" name={field} value={value} />
        ))}
        {before}
        <Button
          type="submit"
          variant="outline"
          size="sm"
          focusableWhenDisabled
          disabled={isPending}
          aria-label={name === undefined || isPending ? undefined : name}
          className={rowKey}
        >
          {isPending ? pending : label}
        </Button>
      </form>
      {state.error === undefined ? null : (
        <div className="c-problem">{problem(state.error)}</div>
      )}
    </>
  );
}

export function ChooseKey({
  tenderId,
  itemId,
  quoteId,
  supplierName,
}: {
  tenderId: string;
  itemId: string;
  quoteId: string;
  supplierName: string;
}) {
  const t = useTranslations("comparison");

  return (
    <RowKey
      action={selectQuoteAction}
      fields={{ tenderId, tenderItemId: itemId, quoteId, act: "choose" }}
      label={t("select")}
      pending={t("selecting")}
      name={`${t("select")}: ${supplierName}`}
      problem={(error) => <SelectionProblemNotice error={error} />}
    />
  );
}

export function ReopenKey({
  tenderId,
  quoteId,
  supplierName,
  reportingCurrency,
}: {
  tenderId: string;
  quoteId: string;
  supplierName: string;
  reportingCurrency: string;
}) {
  const t = useTranslations("comparison.quote");
  const words = useTranslations("tenders.request.price");

  return (
    <RowKey
      wide
      action={reopenQuoteAction}
      fields={{ tenderId, quoteId }}
      before={<span className="text-muted-foreground text-xs">{t("ruledOut")}</span>}
      label={words("reopen")}
      pending={t("reopening")}
      name={t("reopen", { supplier: supplierName })}
      problem={(error) => <QuoteProblemNotice error={error} reportingCurrency={reportingCurrency} />}
    />
  );
}

/** A colleague puts themselves on an Item (ADR-0020 leaves them that, and nobody else). */
export function AddMeKey({
  tenderId,
  itemId,
  readerId,
}: {
  tenderId: string;
  itemId: string;
  readerId: string;
}) {
  const t = useTranslations("tenders.assignees");

  return (
    <RowKey
      action={addAssigneeAction}
      fields={{ tenderId, itemId, userId: readerId }}
      label={t("addMe")}
      pending={t("addingMe")}
      problem={(error) => <TenderProblemNotice error={error} />}
    />
  );
}

/** Takes back this reader's own "No supplier found". */
export function FoundOneKey({
  tenderId,
  itemId,
  reportingCurrency,
}: {
  tenderId: string;
  itemId: string;
  reportingCurrency: string;
}) {
  const t = useTranslations("quotes.noSupplier");

  return (
    <RowKey
      wide
      action={clearNoSupplierFoundAction}
      fields={{ tenderId, tenderItemId: itemId }}
      label={t("clear")}
      pending={t("clearing")}
      problem={(error) => <QuoteProblemNotice error={error} reportingCurrency={reportingCurrency} />}
    />
  );
}

/**
 * The look of a key on a row that is itself the press: the row opens the Item, and this says
 * what for. Not a second control, so a keyboard meets the row once.
 */
export function KeyFace({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "border-key-line bg-key shadow-key rounded-control inline-flex items-center border font-medium whitespace-nowrap",
        rowKey,
        className,
      )}
    >
      {children}
    </span>
  );
}
