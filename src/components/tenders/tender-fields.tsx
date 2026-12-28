"use client";

import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { OwnerOption } from "@/lib/org/members";
import type { SubmittedTender } from "@/lib/tenders/tender-form";

/**
 * The Tender's own fields, shared by the record and edit screens so the two cannot
 * drift into asking for different things.
 */
export function TenderFieldInputs({
  members,
  fixedOwner,
  defaults,
}: {
  members: OwnerOption[];
  /**
   * The Owner, when the reader may not change who it is (ADR-0044). They are told, and
   * nothing is posted, so saving the rest of the form leaves the Owner alone.
   */
  fixedOwner?: OwnerOption;
  defaults: SubmittedTender;
}) {
  const t = useTranslations("tenders");
  const named = (member: OwnerOption) =>
    member.former ? t("formerMember", { name: member.name }) : member.name;

  return (
    <div className="flex flex-col gap-field">
      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="clientName">{t("client")}</Label>
          <Input
            id="clientName"
            name="clientName"
            defaultValue={defaults.clientName}
            required
            className="h-11"
          />
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor="title">{t("tenderTitle")}</Label>
          <Input
            id="title"
            name="title"
            defaultValue={defaults.title}
            required
            className="h-11"
          />
        </div>
      </div>

      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="dateReceived">{t("dateReceived")}</Label>
          <Input
            id="dateReceived"
            name="dateReceived"
            type="date"
            defaultValue={defaults.dateReceived}
            required
            className="h-11"
          />
        </div>

        {fixedOwner ? (
          <dl className="flex min-w-0 flex-col gap-label">
            <dt className="text-sm leading-none font-medium">{t("owner")}</dt>
            <dd className="min-h-11 py-2.5 break-words">{named(fixedOwner)}</dd>
          </dl>
        ) : (
          <div className="flex flex-col gap-label">
            <Label htmlFor="ownerUserId">{t("owner")}</Label>
            <NativeSelect
              id="ownerUserId"
              name="ownerUserId"
              defaultValue={defaults.ownerUserId}
              required
              className="h-11"
            >
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {named(member)}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>

      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor="internalQuoteDeadline">{t("internalQuoteDeadline")}</Label>
          <Input
            id="internalQuoteDeadline"
            name="internalQuoteDeadline"
            type="date"
            defaultValue={defaults.internalQuoteDeadline}
            required
            className="h-11"
          />
          <p className="type-quiet">{t("internalQuoteHint")}</p>
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor="clientSubmissionDeadline">
            {t("clientSubmissionDeadline")}
          </Label>
          <Input
            id="clientSubmissionDeadline"
            name="clientSubmissionDeadline"
            type="date"
            defaultValue={defaults.clientSubmissionDeadline}
            required
            className="h-11"
          />
          <p className="type-quiet">{t("clientSubmissionHint")}</p>
        </div>
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="expectedDecisionDate">{t("expectedDecisionDate")}</Label>
        <Input
          id="expectedDecisionDate"
          name="expectedDecisionDate"
          type="date"
          defaultValue={defaults.expectedDecisionDate}
          className="h-11 sm:max-w-64"
        />
        <p className="type-quiet">{t("expectedDecisionHint")}</p>
      </div>

      <div className="flex flex-col gap-label">
        <Label htmlFor="notes">{t("notes")}</Label>
        <Textarea id="notes" name="notes" defaultValue={defaults.notes} rows={3} />
      </div>
    </div>
  );
}
