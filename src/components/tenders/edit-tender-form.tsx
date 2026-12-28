"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { updateTenderAction, type TenderFormState } from "@/app/actions/tenders";
import { TenderFieldInputs } from "@/components/tenders/tender-fields";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Button } from "@/components/ui/button";
import type { OwnerOption } from "@/lib/org/members";
import { tenderAsSubmitted } from "@/lib/tenders/tender-form";
import type { TenderFields } from "@/lib/tenders/tenders";

const initialState: TenderFormState = {};

/**
 * The Tender's own fields. Its Items are edited one at a time alongside, because an
 * Item can be removed and a form that both edits and deletes rows in one submit has to
 * invent a way to say which.
 */
export function EditTenderForm({
  tenderId,
  members,
  mayHandOver,
  defaults,
}: {
  tenderId: string;
  /** The Tender's present Owner is always among them: `ownerOptions` sees to it. */
  members: OwnerOption[];
  mayHandOver: boolean;
  defaults: TenderFields;
}) {
  const t = useTranslations("tenders");
  const [state, formAction, isPending] = useActionState(updateTenderAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-group">
      <input type="hidden" name="tenderId" value={tenderId} />

      <TenderProblemNotice error={state.error} />
      <TenderFieldInputs
        members={members}
        fixedOwner={
          mayHandOver ? undefined : members.find(({ id }) => id === defaults.ownerUserId)
        }
        defaults={state.submitted?.tender ?? tenderAsSubmitted(defaults)}
      />

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending} className="h-11">
          {isPending ? t("form.saving") : t("form.save")}
        </Button>
        <Button
          variant="ghost"
          className="h-11"
          nativeButton={false} render={<Link href={`/tenders/${tenderId}`} />}
        >
          {t("form.cancel")}
        </Button>
      </div>
    </form>
  );
}
