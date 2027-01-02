"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { requestField, type EditAnswer } from "@/components/tenders/use-edit-save";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { OwnerOption } from "@/lib/org/members";
import type { SubmittedTender } from "@/lib/tenders/tender-form";

/**
 * The Tender’s own fields on the edit page. A fixed Owner has no control to post.
 */
export function TenderFieldInputs({
  members,
  fixedOwner,
  defaults,
  state,
}: {
  members: OwnerOption[];
  /**
   * The Owner, when the reader may not change who it is (ADR-0044). They are told, and
   * nothing is posted, so saving the rest of the form leaves the Owner alone.
   */
  fixedOwner?: OwnerOption;
  defaults: SubmittedTender;
  state: EditAnswer;
}) {
  const t = useTranslations("tenders");
  const field = requestField(state.error, state.submitted?.tender ?? defaults);
  const fault = fixedOwner && field === "ownerUserId" ? undefined : field;
  const identify = (name: keyof SubmittedTender) => ({
    id: name,
    name,
    "aria-invalid": fault === name || undefined,
    "aria-describedby": fault === name ? "edit-error" : undefined,
  });

  useEffect(() => {
    if (state.error) document.getElementById(fault ?? "edit-error")?.focus();
  }, [state, fault]);

  const problem = <TenderProblemNotice id="edit-error" error={state.error} />;
  const named = (member: OwnerOption) =>
    member.former ? t("formerMember", { name: member.name }) : member.name;

  return (
    <div className="flex flex-col gap-field">
      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="clientName">{t("client")}</Label>
          <Input {...identify("clientName")} defaultValue={defaults.clientName} required />
          {fault === "clientName" && problem}
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor="title">{t("tenderTitle")}</Label>
          <Input {...identify("title")} defaultValue={defaults.title} required />
          {fault === "title" && problem}
        </div>
      </div>

      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="dateReceived">{t("dateReceived")}</Label>
          <Input
            {...identify("dateReceived")}
            type="date"
            defaultValue={defaults.dateReceived}
            required
          />
          {fault === "dateReceived" && problem}
        </div>

        {fixedOwner ? (
          <dl className="flex min-w-0 flex-col gap-label">
            <dt className="text-sm leading-none font-medium">{t("owner")}</dt>
            <dd className="min-h-11 lg:min-h-8 py-2.5 break-words">{named(fixedOwner)}</dd>
          </dl>
        ) : (
          <div className="flex flex-col gap-label">
            <Label htmlFor="ownerUserId">{t("owner")}</Label>
            <NativeSelect
              key={defaults.ownerUserId}
              {...identify("ownerUserId")}
              defaultValue={defaults.ownerUserId}
              required
            >
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {named(member)}
                </option>
              ))}
            </NativeSelect>
            {fault === "ownerUserId" && problem}
          </div>
        )}
      </div>

      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="internalQuoteDeadline">{t("internalQuoteDeadline")}</Label>
          <Input
            {...identify("internalQuoteDeadline")}
            type="date"
            defaultValue={defaults.internalQuoteDeadline}
            required
          />
          <p className="type-quiet">{t("internalQuoteHint")}</p>
          {fault === "internalQuoteDeadline" && problem}
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor="clientSubmissionDeadline">{t("clientSubmissionDeadline")}</Label>
          <Input
            {...identify("clientSubmissionDeadline")}
            type="date"
            defaultValue={defaults.clientSubmissionDeadline}
            required
          />
          <p className="type-quiet">{t("clientSubmissionHint")}</p>
          {fault === "clientSubmissionDeadline" && problem}
        </div>
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="expectedDecisionDate">{t("expectedDecisionDate")}</Label>
        <Input
          {...identify("expectedDecisionDate")}
          type="date"
          defaultValue={defaults.expectedDecisionDate}
          className="sm:max-w-64"
        />
        <p className="type-quiet">{t("expectedDecisionHint")}</p>
        {fault === "expectedDecisionDate" && problem}
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="notes">{t("notes")}</Label>
        <Textarea id="notes" name="notes" defaultValue={defaults.notes} rows={3} />
      </div>
      {!fault && problem}
    </div>
  );
}
