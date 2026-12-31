"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { createTenderAction } from "@/app/actions/tenders";
import { ItemListBox, WaitingForLine } from "@/components/tenders/item-list-box";
import { SaveLabel } from "@/components/tenders/save-label";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { requestField } from "@/components/tenders/use-edit-save";
import { useItemList } from "@/components/tenders/use-item-list";
import { useListSave } from "@/components/tenders/use-list-save";
import { Button } from "@/components/ui/button";
import { useDay } from "@/components/use-day";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { OwnerOption } from "@/lib/org/members";
import { shownOrgField } from "@/lib/org/shown-org";
import { internalQuoteDeadlineFor, titleName } from "@/lib/tenders/new-tender-defaults";
import type { SubmittedTender } from "@/lib/tenders/tender-form";

/** The list supplies a title and the day supplies the dates, until somebody types their own. */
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

  const say = useDay(today);
  const owner = members.find(({ id }) => id === tender.ownerUserId);
  const fault = requestField(state.error, tender);
  const notice = <TenderProblemNotice error={state.error} id="request-error" />;

  useEffect(() => {
    if (!fault) return;
    const field = document.getElementById(fault);
    const more = field?.closest("details");
    if (more) more.open = true;
    field?.focus();
  }, [state, fault]);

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
    "aria-invalid": field === fault || undefined,
    "aria-describedby": field === fault ? "request-error" : undefined,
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
      className="flex min-w-0 flex-col gap-3 [&_input]:scroll-my-40 min-h-[calc(100dvh-9.5rem)] lg:min-h-[calc(100dvh-7.75rem)]"
      onSubmit={(event) => {
        event.preventDefault();

        if (list.showBox || waiting !== null || isPending || isElsewhere) return;

        save({
          ...tender,
          title: tender.title.trim() || offered.title,
          dateReceived: tender.dateReceived || offered.dateReceived,
          internalQuoteDeadline: tender.internalQuoteDeadline || offered.internalQuoteDeadline,
          [shownOrgField]: orgId,
        });
      }}
    >
      {!list.showBox && (
        <div className="flex min-w-0 max-w-[55.5rem] flex-col gap-2">
          <div className="grid gap-3 lg:grid-cols-[1fr_1fr_10.5rem]">
            <Field name="clientName" label={t("client")}>
              <Input {...bind("clientName")} readOnly={isPending} autoComplete="off" />
              {fault === "clientName" && notice}
            </Field>
            <Field name="title" label={t("tenderTitle")}>
              <Input {...bind("title")} readOnly={isPending} />
              {fault === "title" && notice}
            </Field>
            <Field name="clientSubmissionDeadline" label={t("clientSubmissionDeadline")}>
              <Input
                {...bind("clientSubmissionDeadline")}
                className="max-lg:max-w-[49%]"
                readOnly={isPending}
                type="date"
              />
              {fault === "clientSubmissionDeadline" && notice}
            </Field>
          </div>

          <details className="group" open={moreOpen}>
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 py-2 text-sm group-open:py-0 lg:min-h-8 lg:flex-nowrap lg:py-0 [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-4 shrink-0 -rotate-90 group-open:rotate-0" aria-hidden />
              <h2>{t("list.more")}</h2>
              <span className="type-quiet min-w-0 break-words group-open:hidden max-lg:basis-full max-lg:pl-6">
                {[
                  tender.internalQuoteDeadline &&
                    t("internalQuoteDeadline") + " " + say(tender.internalQuoteDeadline),
                  tender.dateReceived && t("dateReceived") + " " + say(tender.dateReceived),
                  owner && t("owner") + " " + owner.name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </summary>
            <div className="grid grid-cols-2 gap-3 pt-2 lg:grid-cols-[1fr_1fr_1fr_1.5fr]">
              <Field name="internalQuoteDeadline" label={t("internalQuoteDeadline")}>
                <Input {...bind("internalQuoteDeadline")} readOnly={isPending} type="date" />
                {fault === "internalQuoteDeadline" && notice}
              </Field>
              <Field name="dateReceived" label={t("dateReceived")}>
                <Input {...bind("dateReceived")} readOnly={isPending} type="date" />
                {fault === "dateReceived" && notice}
              </Field>
              <Field name="expectedDecisionDate" label={t("expectedDecisionDate")}>
                <Input {...bind("expectedDecisionDate")} readOnly={isPending} type="date" />
                {fault === "expectedDecisionDate" && notice}
              </Field>
              <Field name="ownerUserId" label={t("owner")}>
                {/* A select has no `readOnly`. What is sent is the state, not this control. */}
                <NativeSelect {...bind("ownerUserId")} disabled={isPending}>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.former ? t("formerMember", { name: member.name }) : member.name}
                    </option>
                  ))}
                </NativeSelect>
                {fault === "ownerUserId" && notice}
              </Field>
              <p className="type-quiet col-span-full">{t("expectedDecisionHint")}</p>
              <div className="col-span-full">
                <Field name="notes" label={t("notes")}>
                  <Textarea
                    {...bind("notes")}
                    className="min-h-11 lg:min-h-8"
                    readOnly={isPending}
                    rows={1}
                  />
                </Field>
              </div>
            </div>
          </details>
        </div>
      )}

      <ItemListBox
        list={list}
        domId="new-tender"
        saving={isPending}
        focusedAtSave={focusedAtSave}
      />

      {(isElsewhere || !list.showBox) && (
        <footer className="bg-background border-hairline-soft sticky bottom-[calc(49px+env(safe-area-inset-bottom))] z-10 mt-auto flex flex-col gap-2 border-t py-3 lg:bottom-0 lg:flex-row lg:items-center lg:justify-end lg:gap-4">
          {isElsewhere ? (
            <p
              id="new-tender-elsewhere"
              role="alert"
              className="text-destructive text-sm break-words"
            >
              {t("form.elsewhere", { company })}
            </p>
          ) : !fault ? (
            notice
          ) : null}
          {!list.showBox && waiting !== null && (
            <div id="new-tender-waiting" className="type-quiet">
              {waiting === "lines" ? (
                <WaitingForLine list={list} domId="new-tender" />
              ) : waiting === "too_long" ? (
                t("list.unread.list_too_long")
              ) : (
                t(`list.waiting.${waiting}`)
              )}
            </div>
          )}
          {!list.showBox && (
            <Button
              className="max-lg:h-12 max-lg:w-full max-lg:text-base"
              type="submit"
              disabled={isPending || waiting !== null || isElsewhere}
              aria-describedby={
                isElsewhere ? "new-tender-elsewhere" : waiting ? "new-tender-waiting" : undefined
              }
            >
              <SaveLabel idle={t("form.create")} isPending={isPending} />
            </Button>
          )}
        </footer>
      )}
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
  const t = useTranslations("tenders.list");
  return (
    <div
      className={
        name === "ownerUserId"
          ? "flex min-w-0 flex-col gap-label max-lg:col-span-2"
          : "flex min-w-0 flex-col gap-label"
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Label htmlFor={name}>{label}</Label>
        {(name === "notes" || name === "expectedDecisionDate") && (
          <span className="text-muted-foreground text-xs">{t("optional")}</span>
        )}
      </div>
      {children}
    </div>
  );
}
