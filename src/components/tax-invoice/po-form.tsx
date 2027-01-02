"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type ReactNode } from "react";

import { savePoAction } from "@/app/actions/tax-invoices";
import { Fact, Field } from "@/components/papers/form-parts";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PoFormView } from "@/lib/invoices/load";
import {
  blankLine,
  isBlank,
  lineWrong,
  needsTotal,
  poFigures,
  poProblem,
  totalCheck,
  type PoFormLine,
  type TypedPo,
} from "@/lib/invoices/po-form";
import type { InvoiceProblem } from "@/lib/invoices/save";
import { parseQuantity } from "@/lib/item-list/lines";
import { parseOrderPrice } from "@/lib/orders/paper";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { ClientPicker } from "./client-card";
import { Band, column, Either, Halves, InsideInvoices, wordKey } from "./invoice-parts";
import { calledBy, More, OtherNames, ReadLines, TypedLines, type Row } from "./po-lines";
import { PoTotal } from "./po-total";
import { useHeld } from "./use-held";
import { usePoUpload } from "./use-po-upload";

/**
 * **A client's PO, before it is saved or to put it right.** What a file says comes to be checked,
 * with the file beside it. Anything else is typed here: the same lines, as boxes. Where the lines
 * came out of a file, a person types the PO's own total, and nothing is saved until the lines come to
 * that.
 */
export function PoForm({ view }: { view: PoFormView }) {
  const t = useTranslations("taxInvoices");
  const router = useRouter();
  const { po, clients, unread, fileAddress } = view;
  const { typed, isBack, change, forget, startAgain } = useHeld(view.heldAs, begunWith(view));
  const { rows } = typed;
  const onlyNames = po?.isInvoiced ?? false;
  const isChecking = view.isRead && !typed.isTyping;

  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [refused, setRefused] = useState<InvoiceProblem | "unanswered" | null>(null);
  const [isGone, setIsGone] = useState(false);
  const [isSaving, startSaving] = useTransition();
  // Not while the first of it is typed, for nobody to copy the total that is worked out here.
  const [isTotalTold, setIsTotalTold] = useState(true);
  // Another file is another total.
  const attached = usePoUpload((fileId) => change({ fileId, total: "" }));
  const picker = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLDivElement>(null);

  const asSaved: TypedPo = {
    clientId: typed.clientId,
    number: typed.number,
    orderedOn: typed.orderedOn,
    vat: typed.vat,
    fileId: typed.fileId,
    lines: rows.map((row) => lineOf(row)),
    total: typed.total,
  };
  const figures = poFigures(rows, typed.vat);
  const filled = rows.filter((row) => !isBlank(row));
  const isAsked = needsTotal(asSaved, po && view.begun);
  const check = isAsked ? totalCheck(asSaved) : null;
  const isRight = check !== null && check.said === check.worked;
  const isTold =
    typed.vat !== "" && (isRight || (isTotalTold && typed.total.trim() !== ""));
  // Without a rate that is what is asked for first.
  const isHeldUp = isAsked && !isRight && typed.vat !== "";
  // No invoice here has two rates, and with one of them for all the lines it would say another sum.
  const isMixed = unread === "mixed_vat";
  // Nor is a line saved under another rate than it came with, whatever is chosen later on.
  const otherVat = filled.filter(
    ({ saidVat }) => saidVat && typed.vat !== "" && saidVat !== typed.vat,
  );
  // Somebody else saved it since, or made an invoice of it, after which its figures stay as they
  // were. What is typed here is about what stood there before.
  const isStale =
    !isSaving &&
    !isGone &&
    (typed.version !== (po?.version ?? null) ||
      (onlyNames && figuresOf(asSaved) !== figuresOf(view.begun)));

  const set = (fields: Partial<Typed>) => {
    setRefused(null);
    change(fields);
  };
  const setLine = (key: number, fields: Partial<PoFormLine>) =>
    set({ rows: rows.map((row) => (row.key === key ? { ...row, ...fields } : row)) });
  const beginAgain = () => {
    setRefused(null);
    setIsShowingWrong(false);
    startAgain(begunWith(view));
  };
  const nextKey = () => Math.max(0, ...rows.map(({ key }) => key)) + 1;

  function save() {
    const problem = poProblem(asSaved, po && view.begun);

    setIsShowingWrong(true);
    setRefused(problem);

    if (problem !== null) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );

      return;
    }

    startSaving(async () => {
      const answer = await savePoAction({
        known: po && { id: po.id, version: po.version },
        po: asSaved,
      }).catch(() => ({ error: "unanswered" as const }));

      if ("error" in answer) {
        setRefused(answer.error);

        return;
      }

      forget();
      setIsGone(true);
      router.push(`/tax-invoices/po/${answer.id}${answer.isOld ? "?already" : ""}`);
    });
  }

  const pickFile = (
    <input
      ref={picker}
      type="file"
      accept=".pdf,application/pdf"
      aria-label={t("po.attach")}
      className="sr-only"
      tabIndex={-1}
      onChange={(event) => {
        const file = event.target.files?.[0];

        event.target.value = "";
        attached.upload(file);
      }}
    />
  );
  const title = po ? "correcting" : isChecking ? "checking" : "typing";

  return (
    <InsideInvoices
      here={po || view.isRead ? t("po.named", { number: typed.number }) : t("po.typing")}
    >
      <div
        className={cn(
          "flex flex-1 flex-col",
          fileAddress && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]",
        )}
      >
        <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
          <div className="flex flex-1 flex-col gap-5 pb-5">
            <div className={cn(column, "flex flex-col gap-5")}>
              <header>
                <h1 className="type-display">{t(`po.${title}`)}</h1>
                <p className="text-muted-foreground">{t(`po.${title}Help`)}</p>
              </header>
              {unread === null ? null : <p role="status">{t(`unread.${unread}`)}</p>}
              {view.isInOtherMoney && unread !== "other_currency" ? (
                <p role="status">{t("unread.other_currency")}</p>
              ) : null}
              {onlyNames ? <p role="status">{t("po.onlyNames")}</p> : null}
              {isStale ? (
                <div role="alert">
                  <p>{t("problem.changed")}</p>
                  <button
                    type="button"
                    className={wordKey}
                    onClick={beginAgain}
                  >
                    {t("po.startAgain")}
                  </button>
                </div>
              ) : isBack ? (
                <div role="status" className="flex flex-wrap items-center gap-x-3">
                  <p className="text-muted-foreground">{t("po.back")}</p>
                  <button
                    type="button"
                    className={wordKey}
                    onClick={beginAgain}
                  >
                    {t("po.startAgain")}
                  </button>
                </div>
              ) : null}

              {isChecking ? (
                <dl className="grid gap-x-10 gap-y-1 lg:flex">
                  <Fact label={t("po.number")}>{typed.number}</Fact>
                  <Fact label={t("po.date")}>{paperDate(typed.orderedOn)}</Fact>
                </dl>
              ) : null}

              <div className={cn("grid gap-4", !isChecking && "lg:grid-cols-2")}>
                <ClientPicker
                  clients={clients}
                  chosen={typed.clientId}
                  // Found in the file, for a person to agree with.
                  isFound={isChecking && typed.clientId === view.begun.clientId}
                  isFixed={onlyNames}
                  isWrong={isShowingWrong}
                  onChoose={(clientId) => set({ clientId })}
                />
                {isChecking ? null : (
                  <>
                    <Field id="po-number" label={t("po.number")}>
                      <Input
                        id="po-number"
                        value={typed.number}
                        maxLength={60}
                        autoComplete="off"
                        disabled={onlyNames}
                        aria-invalid={(isShowingWrong && typed.number.trim() === "") || undefined}
                        onChange={(event) => set({ number: event.target.value })}
                      />
                    </Field>
                    <Field id="po-date" label={t("po.date")}>
                      <Input
                        id="po-date"
                        type="date"
                        value={typed.orderedOn}
                        disabled={onlyNames}
                        aria-invalid={(isShowingWrong && typed.orderedOn === "") || undefined}
                        onChange={(event) => set({ orderedOn: event.target.value })}
                      />
                    </Field>
                    <Halves
                      id="po-vat"
                      label={t("po.vat")}
                      choices={[
                        { value: "7", label: "7%" },
                        { value: "0", label: "0%" },
                      ]}
                      chosen={typed.vat}
                      disabled={onlyNames}
                      onChoose={(vat) => set({ vat })}
                    />
                  </>
                )}
              </div>

              {otherVat.length === 0 ? null : (
                <p role="alert" className="text-destructive">
                  {t("po.otherVat", {
                    lines: otherVat.map((row) => calledBy(row, rows.indexOf(row))).join(", "),
                    vat: [...new Set(otherVat.map(({ saidVat }) => saidVat))].join(", "),
                  })}
                </p>
              )}
              {fileAddress === null ? null : (
                <a
                  href={fileAddress}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(buttonVariants({ variant: "outline" }), "lg:hidden")}
                >
                  {t("po.seeFile")}
                </a>
              )}
            </div>

            <section aria-labelledby="po-items">
              <Band
                id="po-items"
                title={t("po.items")}
                aside={
                  isChecking ? (
                    <Either
                      wide={t("po.itemsCount", { count: rows.length })}
                      narrow={t("po.itemsCountShort", { count: rows.length })}
                    />
                  ) : (
                    <Either wide={t("po.itemsHelp")} narrow={t("po.itemsHelpShort")} />
                  )
                }
              >
                {isChecking ? (
                  <button
                    type="button"
                    className={cn(wordKey, "max-lg:hidden")}
                    onClick={() => set({ isTyping: true })}
                  >
                    {t("po.changeFigures")}
                  </button>
                ) : null}
              </Band>
              {isChecking ? (
                <>
                  <ReadLines
                    rows={rows}
                    amounts={figures.amounts}
                    knownNames={view.knownNames}
                    isShowingWrong={isShowingWrong}
                    onChange={setLine}
                  />
                  <button
                    type="button"
                    className={cn(wordKey, "mx-4 lg:hidden")}
                    onClick={() => set({ isTyping: true })}
                  >
                    {t("po.changeFigures")}
                  </button>
                </>
              ) : (
                <TypedLines
                  rows={rows}
                  amounts={figures.amounts}
                  isBesideFile={fileAddress !== null}
                  withPoName={view.isRead || unread !== null || po !== null}
                  onlyNames={onlyNames}
                  // A figure that is missing may be why it does not come to the PO's total.
                  isShowingWrong={isShowingWrong || (isTold && isHeldUp)}
                  onChange={setLine}
                  onAdd={() => set({ rows: [...rows, rowOf(blankLine, nextKey())] })}
                  onRemove={(key) => {
                    const rest = rows.filter((row) => row.key !== key);

                    set({ rows: rest.length === 0 ? [rowOf(blankLine, key + 1)] : rest });
                  }}
                />
              )}
            </section>

            <div className={cn(column, "flex flex-col gap-5")}>
              <More
                inside={t(
                  isChecking ? "po.moreChecking" : onlyNames ? "po.moreNames" : "po.moreTyping",
                )}
              >
                <p className="text-muted-foreground text-sm">{t("po.moreHelp")}</p>
                <OtherNames
                  rows={rows}
                  fields={isChecking ? ["nameEn"] : ["poName", "nameEn"]}
                  onChange={setLine}
                />
                {isChecking || onlyNames ? null : (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="outline"
                      focusableWhenDisabled
                      disabled={attached.isSending}
                      onClick={() => picker.current?.click()}
                    >
                      {attached.isSending
                        ? t("start.uploading")
                        : t(
                            typed.fileId !== null || fileAddress !== null
                              ? "po.attachAnother"
                              : "po.attach",
                          )}
                    </Button>
                    {typed.fileId === null ? null : (
                      <span role="status" className="text-muted-foreground">
                        {t("po.attached")}
                      </span>
                    )}
                    {pickFile}
                    {attached.problem === null ? null : (
                      <p role="alert" className="text-destructive text-sm">
                        {t(`problem.${attached.problem}`)}
                      </p>
                    )}
                  </div>
                )}
              </More>
            </div>
          </div>

          <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
            <div
              className={cn(
                column,
                "flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
              )}
            >
              {isAsked ? (
                <PoTotal
                  typed={typed.total}
                  check={check}
                  isTold={isTold}
                  onTold={setIsTotalTold}
                  onChange={(total) => set({ total })}
                />
              ) : null}
              {isAsked && !isTold ? null : (
                <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 tabular-nums lg:flex">
                  <Total label={t("po.beforeVat")}>{groupedMoney(figures.subtotal)}</Total>
                  <Total
                    label={
                      typed.vat === "" ? (
                        t("po.vatShort")
                      ) : (
                        <Either
                          wide={isAsked ? t("po.vatIs", { rate: typed.vat }) : t("po.vatShort")}
                          narrow={t("po.vatIs", { rate: typed.vat })}
                        />
                      )
                    }
                  >
                    {groupedMoney(figures.vat ?? "0.00")}
                  </Total>
                  <Total isLast label={<Either wide={t("po.total")} narrow={t("po.totalLong")} />}>
                    {t("po.baht", { amount: groupedMoney(figures.total) })}
                  </Total>
                </dl>
              )}
              <Button
                className="lg:ml-auto"
                focusableWhenDisabled
                disabled={
                  isSaving || isGone || isHeldUp || isMixed || otherVat.length > 0 || isStale ||
                  attached.isSending
                }
                onClick={save}
              >
                {t(isSaving || isGone ? "po.saving" : "po.save")}
              </Button>
              {refused === null ? null : (
                <p role="alert" className="text-destructive w-full text-sm">
                  {t(`problem.${refused}`)}
                </p>
              )}
            </div>
          </div>
        </div>

        {fileAddress === null ? null : (
          <section
            aria-labelledby="po-file"
            className="bg-band border-hairline-soft hidden min-w-0 border-l lg:block"
          >
            <div className="sticky top-0 flex h-[calc(100dvh-4.5rem)] flex-col px-8 py-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="po-file" className="text-muted-foreground">
                  {t("po.file")}
                </h2>
                <a href={fileAddress} target="_blank" rel="noreferrer" className={wordKey}>
                  {t("delivery.openFile")}
                </a>
              </div>
              {/* The link over it opens the same file for somebody who goes by the keyboard. */}
              <iframe
                src={fileAddress}
                title={t("po.file")}
                tabIndex={-1}
                className="border-hairline-soft w-full flex-1 border bg-white"
              />
            </div>
          </section>
        )}
      </div>
    </InsideInvoices>
  );
}

function Total({
  label,
  isLast = false,
  children,
}: {
  label: ReactNode;
  isLast?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("contents lg:flex lg:gap-1", isLast && "font-semibold")}>
      <dt className={isLast ? undefined : "text-muted-foreground lg:text-foreground"}>{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/** What is typed, as it is held until it is saved. */
type Typed = Omit<TypedPo, "lines"> & {
  rows: Row[];
  /** The figures as boxes, where a file's had only to be looked at. */
  isTyping: boolean;
  /** The saved PO that was being put right. */
  version: number | null;
};

const rowOf = (line: PoFormLine, key: number): Row => ({ ...line, key });

const lineOf = ({ id, label, poName, nameTh, nameEn, quantity, unit, unitPrice }: Row) => ({
  id, label, poName, nameTh, nameEn, quantity, unit, unitPrice,
});

/** All of a PO that stays as it is once something is invoiced. */
const figuresOf = (po: TypedPo) =>
  JSON.stringify([
    po.clientId,
    po.number.trim(),
    po.orderedOn,
    po.vat,
    po.fileId,
    ...po.lines
      .filter((line) => !isBlank(line))
      .map(({ id, quantity, unit, unitPrice }) => [
        id,
        parseQuantity(quantity),
        unit.trim(),
        parseOrderPrice(unitPrice),
      ]),
  ]);

function begunWith({ begun: { lines, ...begun }, lineVats, po }: PoFormView): Typed {
  return {
    ...begun,
    rows: lines.map((line, index) => ({
      ...rowOf(line, index + 1),
      saidVat: lineVats?.[index] ?? null,
    })),
    // Something other than a name is missing, and only the boxes have a place for it.
    isTyping:
      begun.number === "" ||
      begun.orderedOn === "" ||
      begun.vat === "" ||
      lines.some((line) => lineWrong(line).some((field) => field !== "nameTh")),
    version: po?.version ?? null,
  };
}
