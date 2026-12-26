"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { createTenderAction, type TenderFormState } from "@/app/actions/tenders";
import { ItemListBox } from "@/components/tenders/item-list-box";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { useItemList } from "@/components/tenders/use-item-list";
import { useListSave } from "@/components/tenders/use-list-save";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { OwnerOption } from "@/lib/org/members";
import { internalQuoteDeadlineFor, titleName } from "@/lib/tenders/new-tender-defaults";
import type { SubmittedTender } from "@/lib/tenders/tender-form";

/** The refusals about something behind *More*, which has to open for them to make sense. */
const aboutMore: ReadonlySet<TenderFormState["error"]> = new Set([
  "incomplete",
  "invalid_date",
  "deadlines_out_of_order",
  "unassignable",
  "too_long",
]);

/**
 * Recording a Tender from the client's own list.
 *
 * One box first. Once it has been read, the two things no list says — who the client is
 * and when it has to be back with them — and one button. Everything else a Tender needs
 * is filled in from those and kept behind *More*, where it can be changed.
 *
 * Every value is state rather than an uncontrolled input, so a refused save has nothing to
 * restore: what was typed never left.
 */
export function NewTenderForm({
  members,
  defaultOwnerId,
  today,
  initialText,
  moreOpen = false,
}: {
  members: OwnerOption[];
  defaultOwnerId: string;
  /** The organisation's day, not the server's and not the phone's. */
  today: string;
  /** A list already read, for the shared screen record. */
  initialText?: string;
  /** Likewise: a shut fold is invisible to every guard that walks the record. */
  moreOpen?: boolean;
}) {
  const t = useTranslations("tenders");
  const list = useItemList({ initialText });
  const { state, save, isPending } = useListSave(createTenderAction, list);
  const [typed, setTyped] = useState<Partial<SubmittedTender>>({});

  const due = typed.clientSubmissionDeadline ?? "";
  const name = titleName(
    list.lines.find((line) => line.productName.trim() !== "")?.productName ?? "",
  );
  const offered: SubmittedTender = {
    clientName: "",
    title:
      list.lines.length > 1 && name !== ""
        ? t("list.title", { name, count: list.lines.length })
        : name,
    dateReceived: today,
    internalQuoteDeadline: internalQuoteDeadlineFor(due, today),
    clientSubmissionDeadline: "",
    expectedDecisionDate: "",
    ownerUserId: defaultOwnerId,
    notes: "",
  };
  const tender = { ...offered, ...typed };

  const waiting =
    list.lines.length === 0
      ? "empty"
      : list.markedCount > 0
        ? "lines"
        : tender.clientName.trim() === ""
          ? "client"
          : due === ""
            ? "due"
            : null;

  /** What every input on the form shares: its value, and remembering what was typed. */
  const bind = (field: keyof SubmittedTender) => ({
    id: field,
    name: field,
    value: tender[field],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;

      setTyped((current) => ({ ...current, [field]: value }));
    },
    // Emptied and left, a field goes back to what Awardley would have filled in — and
    // shows it, rather than saving something other than what is on screen.
    onBlur: () => {
      if (tender[field].trim() === "") {
        setTyped((current) => {
          const rest = { ...current };

          delete rest[field];

          return rest;
        });
      }
    },
  });

  return (
    <form
      className="flex min-w-0 flex-col gap-group"
      onSubmit={(event) => {
        event.preventDefault();

        if (waiting !== null || isPending) return;

        save({
          ...tender,
          title: tender.title.trim() || offered.title,
          dateReceived: tender.dateReceived || offered.dateReceived,
          internalQuoteDeadline:
            tender.internalQuoteDeadline || offered.internalQuoteDeadline,
        });
      }}
    >
      <ItemListBox list={list} domId="new-tender" />

      {list.showBox ? null : (
        <>
          <div className="grid gap-field sm:grid-cols-2">
            <Field name="clientName" label={t("client")}>
              <Input {...bind("clientName")} autoComplete="off" className="h-11" />
            </Field>
            <Field name="clientSubmissionDeadline" label={t("clientSubmissionDeadline")}>
              <Input {...bind("clientSubmissionDeadline")} type="date" className="h-11" />
            </Field>
          </div>

          <Fold title={t("list.more")} defaultOpen={moreOpen || aboutMore.has(state.error)}>
            <div className="flex flex-col gap-field">
              <Field name="title" label={t("tenderTitle")}>
                <Input {...bind("title")} className="h-11" />
              </Field>
              <div className="grid gap-field sm:grid-cols-2">
                <Field name="dateReceived" label={t("dateReceived")}>
                  <Input {...bind("dateReceived")} type="date" className="h-11" />
                </Field>
                <Field name="ownerUserId" label={t("owner")}>
                  <NativeSelect {...bind("ownerUserId")} className="h-11">
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.former
                          ? t("formerMember", { name: member.name })
                          : member.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field name="internalQuoteDeadline" label={t("internalQuoteDeadline")}>
                  <Input {...bind("internalQuoteDeadline")} type="date" className="h-11" />
                </Field>
                <Field name="expectedDecisionDate" label={t("expectedDecisionDate")}>
                  <Input {...bind("expectedDecisionDate")} type="date" className="h-11" />
                </Field>
              </div>
              <Field name="notes" label={t("notes")}>
                <Textarea {...bind("notes")} rows={3} />
              </Field>
            </div>
          </Fold>
        </>
      )}

      {/* Beside the button that was pressed: above a long list it is off the screen. */}
      <TenderProblemNotice error={state.error} />

      <div className="flex min-w-0 flex-col gap-label">
        {!list.showBox && waiting !== null ? (
          <p id="new-tender-waiting" className="type-quiet">
            {t(`list.waiting.${waiting}`)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {list.showBox ? null : (
            <Button
              type="submit"
              disabled={isPending || waiting !== null}
              aria-describedby={waiting === null ? undefined : "new-tender-waiting"}
              className="inline-grid h-11 place-items-center"
            >
              <span className="col-start-1 row-start-1">
                {isPending ? t("form.saving") : t("form.create")}
              </span>
              {/* Holds the wider of the two labels in CSS alone so the button never
                  shrinks or pushes Cancel when switching to "Saving…", and textContent
                  still reads only the active wording. */}
              <span
                aria-hidden="true"
                data-idle={t("form.create")}
                data-pending={t("form.saving")}
                className="invisible col-start-1 row-start-1 h-0 overflow-hidden select-none before:block before:content-[attr(data-idle)] after:block after:content-[attr(data-pending)]"
              />
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-11"
            nativeButton={false}
            render={<Link href="/tenders" />}
          >
            {t("form.cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

function Field({
  name,
  label,
  children,
}: {
  name: keyof SubmittedTender;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-label">
      <Label htmlFor={name}>{label}</Label>
      {children}
    </div>
  );
}
