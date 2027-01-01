"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { updateTenderAction } from "@/app/actions/tenders";
import { TenderFieldInputs } from "@/components/tenders/tender-fields";
import { useEditSave } from "@/components/tenders/use-edit-save";
import { Button } from "@/components/ui/button";
import type { OwnerOption } from "@/lib/org/members";
import { tenderAsSubmitted } from "@/lib/tenders/tender-form";
import type { TenderFields } from "@/lib/tenders/tenders";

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
  const { state, submit, pending: isPending, live } = useEditSave(updateTenderAction);

  return (
    <form onSubmit={submit} className="flex flex-col gap-group">
      <input type="hidden" name="tenderId" value={tenderId} />

      <fieldset disabled={isPending} className="min-w-0">
        <TenderFieldInputs
          members={members}
          fixedOwner={
            mayHandOver ? undefined : members.find(({ id }) => id === defaults.ownerUserId)
          }
          defaults={tenderAsSubmitted(defaults)}
          state={state}
        />
      </fieldset>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!live || isPending}>
          {isPending ? t("form.saving") : t("form.save")}
        </Button>
        <Button
          variant="ghost"
          nativeButton={false}
          render={<Link href={`/tenders/${tenderId}`} prefetch={false} />}
        >
          {t("form.cancel")}
        </Button>
      </div>
    </form>
  );
}
