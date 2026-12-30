"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { createTenderAction, type TenderFormState } from "@/app/actions/tenders";
import { ItemListBox } from "@/components/tenders/item-list-box";
import { SaveLabel } from "@/components/tenders/save-label";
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
import { shownOrgField } from "@/lib/org/shown-org";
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
 * Recording a Tender from the client's own list: one box, then the two things no list says,
 * then one button. Everything else is filled in and kept behind *More*.
 *
 * Every value is state rather than an uncontrolled input, so a refused save loses nothing.
 */
export function NewTenderForm({
  initialText,
  moreOpen = false,
  ...drawn
}: {
  /** The organisation this page was drawn for, and its name. */
  orgId: string;
  company: string;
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
  const { state, save, isPending, focusedAtSave } = useListSave(
    createTenderAction,
    list,
    "connection_lost",
  );
  const [typed, setTyped] = useState<Partial<SubmittedTender>>({});
  // The page the Tender was begun on. It can be drawn again for another organisation round what
  // has been typed, which stays, and stays about the first, with its people and its day; only a
  // form with nothing on it goes along. A file still being read is something on it.
  const [page, setPage] = useState(drawn);
  const blank =
    list.text === "" && !list.hasList && !list.reading && Object.keys(typed).length === 0;

  if (
    (page.orgId === drawn.orgId || blank) &&
    (["orgId", "company", "members", "defaultOwnerId", "today"] as const).some(
      (key) => page[key] !== drawn[key],
    )
  ) {
    setPage(drawn);
  }

  const { orgId, company, members, defaultOwnerId, today } = page;
  // Begun in one organisation, on a page that names another: saved to the first it would go
  // where the page does not say. It waits, as it is, until the page is of the first again.
  const isElsewhere = orgId !== drawn.orgId;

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
        : list.tooLong
          ? "too_long"
          : tender.clientName.trim() === ""
            ? "client"
            : due === ""
              ? "due"
              : null;

  /**
   * What every input on the form shares: its value, and remembering what was typed. Not while
   * it is saved, because a success leads away from here and would take a late edit with it.
   */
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

        if (waiting !== null || isPending || isElsewhere) return;

        save({
          ...tender,
          title: tender.title.trim() || offered.title,
          dateReceived: tender.dateReceived || offered.dateReceived,
          internalQuoteDeadline:
            tender.internalQuoteDeadline || offered.internalQuoteDeadline,
          [shownOrgField]: orgId,
        });
      }}
    >
      <ItemListBox
        list={list}
        domId="new-tender"
        saving={isPending}
        focusedAtSave={focusedAtSave}
      />

      {list.showBox ? null : (
        <>
          <div className="grid gap-field sm:grid-cols-2">
            <Field name="clientName" label={t("client")}>
              <Input {...bind("clientName")} readOnly={isPending} autoComplete="off" />
            </Field>
            <Field name="clientSubmissionDeadline" label={t("clientSubmissionDeadline")}>
              <Input {...bind("clientSubmissionDeadline")} readOnly={isPending} type="date" />
            </Field>
          </div>

          <Fold title={t("list.more")} defaultOpen={moreOpen || aboutMore.has(state.error)}>
            <div className="flex flex-col gap-field">
              <Field name="title" label={t("tenderTitle")}>
                <Input {...bind("title")} readOnly={isPending} />
              </Field>
              <div className="grid gap-field sm:grid-cols-2">
                <Field name="dateReceived" label={t("dateReceived")}>
                  <Input {...bind("dateReceived")} readOnly={isPending} type="date" />
                </Field>
                <Field name="ownerUserId" label={t("owner")}>
                  {/* A select has no `readOnly`. What is sent is the state, not this control. */}
                  <NativeSelect {...bind("ownerUserId")} disabled={isPending}>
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
                  <Input {...bind("internalQuoteDeadline")} readOnly={isPending} type="date" />
                </Field>
                <Field name="expectedDecisionDate" label={t("expectedDecisionDate")}>
                  <Input {...bind("expectedDecisionDate")} readOnly={isPending} type="date" />
                </Field>
              </div>
              <Field name="notes" label={t("notes")}>
                <Textarea {...bind("notes")} readOnly={isPending} rows={3} />
              </Field>
            </div>
          </Fold>
        </>
      )}

      {/* Beside the button that was pressed: above a long list it is off the screen. */}
      {isElsewhere ? (
        <p id="new-tender-elsewhere" role="alert" className="text-destructive text-sm break-words">
          {t("form.elsewhere", { company })}
        </p>
      ) : (
        <TenderProblemNotice error={state.error} />
      )}

      <div className="flex min-w-0 flex-col gap-label">
        {!list.showBox && waiting !== null ? (
          <p id="new-tender-waiting" className="type-quiet">
            {waiting === "too_long"
              ? t("list.unread.list_too_long")
              : t(`list.waiting.${waiting}`)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {list.showBox ? null : (
            <Button
              type="submit"
              disabled={isPending || waiting !== null || isElsewhere}
              aria-describedby={
                isElsewhere
                  ? "new-tender-elsewhere"
                  : waiting === null
                    ? undefined
                    : "new-tender-waiting"
              }
            >
              <SaveLabel idle={t("form.create")} isPending={isPending} />
            </Button>
          )}
          <Button
            variant="ghost"
            // Alone on the row, its word starts where every label above it does.
            className="first:-ml-4 lg:first:-ml-3"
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
