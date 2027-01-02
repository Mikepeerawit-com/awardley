"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";

import {
  changeSentQuotationAction,
  deleteDraftQuotationAction,
  saveQuotationAction,
  sendQuotationAction,
  type QuotationState,
} from "@/app/actions/papers";
import { PaperPage } from "@/components/papers/paper-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useDay } from "@/components/use-day";
import {
  groupedMoney,
  paperFigures,
  parseMoney,
  vatChoices,
  type VatChoice,
} from "@/lib/papers/figures";
import { priceText, quantityText } from "@/lib/papers/paper";
import { quotationPaper } from "@/lib/quotation/paper";
import type { QuotationView } from "@/lib/quotation/load";
import type { KnownDraft, QuotationProblem } from "@/lib/quotation/save";
import { isSameClient, keptTerms, type TypedTerms } from "@/lib/quotation/terms";

import { QuotationClient } from "./quotation-client";

/**
 * **The quotation, and beside it the page the client gets.** Both are drawn from what is typed
 * here and from the same figures, as it is typed. What was typed is kept on the way out of a
 * field, and again before a download or "Mark as sent".
 *
 * A sent quotation is the same page with nothing on it to type.
 */
export function QuotationForm({ view, today }: { view: QuotationView; today: string }) {
  const t = useTranslations("quotation");
  const say = useDay(today);
  const { tender, quotation, says, leftOff, pictures, mayStamp, others } = view;
  const sent = quotation !== null && quotation.sentOn !== null;
  const [typed, setTyped] = useState({
    ...view.terms,
    discount: groupedMoney(view.terms.discount),
  });
  const typedNow = useRef(typed);
  const [noteOfAnother, setNoteOfAnother] = useState(view.noteOfAnother);
  // Off every time the page is opened, and never kept. It is for the pictures that were there:
  // with others in their place it is to be ticked again.
  const [signsWith, setSignsWith] = useState<string | null>(null);
  const signs = signsWith === view.signMark;
  const [seen, setSeen] = useState(false);
  const [noteIsTheLast, setNoteIsTheLast] = useState(view.noteIsTheLast);
  const [problem, setProblem] = useState<QuotationProblem | null>(null);
  const [isPending, startTransition] = useTransition();
  const stored: Kept =
    quotation === null || sent
      ? null
      : {
          id: quotation.id,
          version: quotation.version,
          // Typed for another client it is not kept as it stands here, and is saved before it goes.
          terms: view.isTypedForAnother ? "" : JSON.stringify(view.terms),
        };
  // The draft as this form last knew it, and the client that what is typed was typed for.
  const kept = useRef(stored);
  const typedFor = useRef(tender.clientName);
  // Counts how often the page had other terms than the form, which then took them. A press on
  // what stood there before is not carried out on what stands there now.
  const [shownAs, setShownAs] = useState(0);
  const standsAt = useRef(0);
  // One save at a time, or the first two would each ask for a number.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const isSaving = useRef(false);
  // A page that was read while a save had no answer yet. Only the answer tells whose draft is on it.
  const waiting = useRef<(() => void) | null>(null);

  function type(next: typeof typed) {
    typedNow.current = next;
    setTyped(next);
  }

  // The page was read again. What this form saved itself is on it already, with perhaps more
  // typed since. Anything else is shown as it is now: another tab's terms, or a new quotation
  // where the draft is gone. For another client the note is left out, until it is asked for.
  useLayoutEffect(() => {
    if (sent) return;
    if (isSaving.current) waiting.current = take;
    else take();

    function take() {
      const before = kept.current;
      const client = typedFor.current;
      const isForAnother = !isSameClient(client, tender.clientName);
      const isAsKnown =
        stored?.id === before?.id && (stored?.version ?? 0) <= (before?.version ?? 0);

      typedFor.current = tender.clientName;
      if (isAsKnown && !isForAnother) return;

      const { note } = typedNow.current;
      const last = view.terms.note;

      kept.current = isAsKnown ? before && { ...before, terms: "" } : stored;
      type(
        isAsKnown
          ? { ...typedNow.current, note: last }
          : { ...view.terms, discount: groupedMoney(view.terms.discount) },
      );
      setNoteIsTheLast(view.noteIsTheLast);
      setNoteOfAnother(
        isForAnother && note.trim() !== "" && note !== last
          ? { clientName: client.trim(), note }
          : view.noteOfAnother,
      );
      standsAt.current += 1;
      setShownAs(standsAt.current);
      // It was ticked for the quotation that stood there.
      setSignsWith(null);
    }
    // All of it is of the view, or read when it is used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const discount = parseMoney(typed.discount);
  const terms = { ...typed, discount: discount ?? "0.00" };
  const figures = paperFigures(says.lines, { ...terms, vatRate: view.vatRate });
  const paper =
    discount === null
      ? null
      : quotationPaper(says, terms, {
          number: quotation?.number ?? null,
          date: view.date,
          currency: tender.currency,
          vatRate: view.vatRate,
        });
  const wrong: QuotationProblem | null =
    discount === null ? "invalid_discount" : figures === null ? "discount_too_large" : null;
  const empty = says.lines.length === 0;
  const blocked = empty || wrong !== null || isPending;
  const pictureKind =
    pictures.signature && pictures.stamp
      ? "both"
      : pictures.signature
        ? "signature"
        : pictures.stamp
          ? "stamp"
          : null;
  const { company } = says;
  const incomplete =
    !sent &&
    ((company.nameTh || company.nameEn) === "" ||
      (company.addressTh || company.addressEn) === "" ||
      company.taxNumber === "");

  /** Whether what was pressed for is no longer on the page, which then says so. */
  function hasMoved() {
    if (standsAt.current === shownAs) return false;

    setProblem("changed");

    return true;
  }

  /** After the save before it, `save` what is typed. Null when other terms have come before it. */
  function inTurn<T>(typed: TypedTerms, save: (terms: string) => Promise<T>): Promise<T | null> {
    const next = saving.current.then(async () => {
      if (hasMoved()) return null;

      isSaving.current = true;

      return save(JSON.stringify(keptTerms(typed))).finally(() => {
        isSaving.current = false;
        waiting.current?.();
        waiting.current = null;
      });
    });

    // One that failed altogether does not hold up the ones after it.
    saving.current = next.catch(() => null);

    return next;
  }

  /** What is saved with either press: over the draft, and for the client shown. */
  const asked = (typed: TypedTerms) => ({
    tenderId: tender.id,
    draft: draftOf(kept.current),
    clientName: tender.clientName,
    terms: typed,
  });

  /** It is saved for this client now, and with the note that is on it. */
  function keptAs(draft: NonNullable<KnownDraft>, terms: string): Kept {
    kept.current = { ...draft, terms };
    setNoteOfAnother(null);

    return kept.current;
  }

  /** The draft it is kept as, or null when it could not be. */
  async function keep(next: TypedTerms = typed): Promise<Kept> {
    const answer = await inTurn(next, async (terms) => {
      if (kept.current?.terms === terms) return kept.current;

      const answer = await saveQuotationAction(asked(next)).catch(() => ({
        error: "failed" as const,
      }));

      if ("error" in answer) {
        setProblem(answer.error);

        return null;
      }

      setProblem(null);

      return keptAs(answer, terms);
    });

    // Or other terms came while it was saved.
    return hasMoved() ? null : answer;
  }

  /** Deletes the draft that this form knows, after a save on its way. */
  async function discard(): Promise<QuotationState> {
    const answer = await inTurn(typed, () =>
      deleteDraftQuotationAction({ tenderId: tender.id, draft: draftOf(kept.current) }).catch(
        () => ({ error: "failed" as const }),
      ),
    );

    return answer ?? {};
  }

  const keepWhenLeft = () => {
    const before = kept.current?.terms || JSON.stringify(view.terms);

    if (wrong === null && before !== JSON.stringify(keptTerms(typed))) void keep();
  };

  function download() {
    startTransition(async () => {
      const of = sent ? quotation : await keep();

      if (of === null) return;

      const query = new URLSearchParams({
        shown: view.mark,
        version: String(of.version),
        ...(signs ? { sign: view.signMark } : {}),
      });

      // An attachment, so the page stays where it is.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/tenders/${tender.id}/quotation/${of.id}?${query}`);
      // The tick was for this one file.
      setSignsWith(null);
    });
  }

  function send() {
    startTransition(async () => {
      await inTurn(typed, async (terms) => {
        const answer = await sendQuotationAction({ ...asked(typed), shown: view.mark }).catch(() => ({
          error: "failed" as const,
          draft: null,
        }));

        if (answer.draft) keptAs(answer.draft, terms);
        setProblem(answer.error ?? null);
      });
      hasMoved();
    });
  }

  return (
    <div className="lg:grid lg:min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]">
      <div className="flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5">
        <div className={inset}>
          <header>
            <h1 className="type-display">{t("title")}</h1>
            <p className="text-muted-foreground">
              {tender.clientName} · {tender.title}
            </p>
            {sent ? (
              <p className="mt-2 font-medium" role="status">
                {t("sentOn", { date: say(quotation.sentOn!) })}
              </p>
            ) : null}
            {quotation?.replacedBy ? (
              <p>{t("replacedBy", { number: quotation.replacedBy })}</p>
            ) : sent ? (
              <p className="text-muted-foreground">{t("kept")}</p>
            ) : null}
          </header>

          <dl className="grid gap-x-10 gap-y-1 lg:flex">
            <Fact label={t("number")}>{quotation?.number ?? t("numberLater")}</Fact>
            <Fact label={t("date")}>{say(view.date)}</Fact>
            <Fact label={t("seller")}>{says.seller}</Fact>
          </dl>

          <QuotationClient
            tenderId={tender.id}
            client={says.client}
            known={{ name: tender.clientName, ...view.client }}
            fixed={sent}
          />

          {incomplete ? (
            <p className="text-sm">
              {t("company.missing")}{" "}
              {mayStamp ? (
                <Link
                  href="/settings/papers"
                  prefetch={false}
                  className="text-signal-ink underline underline-offset-4"
                >
                  {t("company.fill")}
                </Link>
              ) : (
                t("company.ask")
              )}
            </p>
          ) : null}
        </div>
        <section aria-labelledby="quotation-items">
          <div className="bg-band flex min-h-11 items-center justify-between gap-3 px-4 lg:min-h-8 lg:px-12">
            <h2 id="quotation-items" className="font-medium">
              {t("items")}{" "}
              <span className="text-muted-foreground ml-2 font-normal">
                {t("count", {
                  priced: says.lines.length,
                  total: says.lines.length + leftOff.length,
                  currency: tender.currency,
                })}
              </span>
            </h2>
            {sent ? null : (
              <Link
                href={`/tenders/${tender.id}/price-sheet/edit`}
                prefetch={false}
                className="flex min-h-11 items-center underline underline-offset-4 lg:min-h-7"
              >
                {t("changePrices")}
              </Link>
            )}
          </div>
          <div className="px-4 lg:px-12">
            {empty ? (
              <p className="py-3">{t("nothingOnIt")}</p>
            ) : (
              <>
                <div className={`text-ink-faint hidden pt-2 text-xs lg:grid ${columns}`}>
                  <span>{t("item")}</span>
                  <span className="text-right">{t("quantity")}</span>
                  <span className="text-right">{t("priceEach")}</span>
                  <span className="text-right">{t("amount")}</span>
                </div>
                <ol>
                  {says.lines.map((line, index) => {
                    const quantity = `${quantityText(line.quantity)} ${line.unit}`;
                    const price = priceText(line.unitPrice);

                    return (
                      <li
                        key={index}
                        className={`border-hairline-soft grid grid-cols-[minmax(0,1fr)_auto] border-b py-2.5 lg:py-2 ${columns}`}
                      >
                        <div>
                          <p className="font-medium">
                            {index + 1}. {line.name}
                          </p>
                          <p className="text-muted-foreground text-sm lg:hidden">
                            {t("each", { quantity, price })}
                          </p>
                          {line.offeredInstead === null ? null : (
                            <p className="text-muted-foreground text-sm">
                              {t("offeredInstead", {
                                name: line.offeredInstead,
                              })}
                            </p>
                          )}
                        </div>
                        <span className="hidden text-right tabular-nums lg:block">
                          {quantity}
                        </span>
                        <span className="hidden text-right tabular-nums lg:block">{price}</span>
                        <span className="text-right tabular-nums">
                          {figures ? groupedMoney(figures.amounts[index]) : null}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
            {leftOff.length === 0 ? null : (
              <p className="text-muted-foreground mt-3">
                {t("leftOff", {
                  names: leftOff.join(", "),
                  count: leftOff.length,
                })}
              </p>
            )}
          </div>
        </section>
        <div className={inset}>
          {sent ? (
            <dl className="grid gap-y-1">
              <Fact label={t("discount", { currency: tender.currency })}>{typed.discount}</Fact>
              <Fact label={t("goodUntil")}>{say(typed.goodUntil)}</Fact>
              <Fact label={t("vat")}>{t(`vatIs.${typed.vat}`)}</Fact>
              {typed.note === "" ? null : (
                <Fact label={t("note")}>
                  <span className="whitespace-pre-line">{typed.note}</span>
                </Fact>
              )}
            </dl>
          ) : (
            <div onBlur={keepWhenLeft} className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Field id="discount" label={t("discount", { currency: tender.currency })}>
                  <Input
                    id="discount"
                    inputMode="decimal"
                    autoComplete="off"
                    value={typed.discount}
                    aria-invalid={wrong !== null}
                    aria-describedby={wrong === null ? undefined : "discount-wrong"}
                    onChange={(event) => type({ ...typed, discount: event.target.value })}
                  />
                  {wrong === null ? null : (
                    <p id="discount-wrong" role="alert" className="text-destructive text-xs">
                      {t(`problem.${wrong}`)}
                    </p>
                  )}
                </Field>
                <Field id="good-until" label={t("goodUntil")}>
                  <Input
                    id="good-until"
                    type="date"
                    value={typed.goodUntil}
                    onChange={(event) => type({ ...typed, goodUntil: event.target.value })}
                  />
                </Field>
              </div>
              <Field id="note" label={t("note")}>
                <Textarea
                  id="note"
                  maxLength={2000}
                  value={typed.note}
                  onChange={(event) => {
                    setNoteIsTheLast(false);
                    type({ ...typed, note: event.target.value });
                  }}
                />
                {noteIsTheLast ? (
                  <p className="text-muted-foreground text-sm">{t("noteIsTheLast")}</p>
                ) : null}
                {noteOfAnother === null ? null : (
                  <div className="flex flex-col items-start gap-2 text-sm">
                    <p>{t("noteOfAnother", { client: noteOfAnother.clientName })}</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        const next = { ...typed, note: noteOfAnother.note };

                        type(next);
                        setNoteIsTheLast(false);
                        setNoteOfAnother(null);
                        // No field is left by this, so it is kept at once.
                        if (wrong === null) void keep(next);
                      }}
                    >
                      {t("useNote")}
                    </Button>
                  </div>
                )}
              </Field>
              <details className="group/more">
                <summary className="flex min-h-11 w-fit cursor-default list-none items-center gap-2 lg:min-h-7 [&::-webkit-details-marker]:hidden">
                  <ChevronDown
                    aria-hidden
                    className="text-icon size-4 -rotate-90 group-open/more:rotate-0"
                  />
                  <span className="font-medium">{t("more")}</span>
                  <span className="text-muted-foreground">{t(`vatIs.${typed.vat}`)}</span>
                </summary>
                <div className="mt-1 flex flex-col gap-4 pl-6">
                  <Field id="vat" label={t("vat")}>
                    <NativeSelect
                      id="vat"
                      value={typed.vat}
                      onChange={(event) =>
                        type({
                          ...typed,
                          vat: event.target.value as VatChoice,
                        })
                      }
                      className="lg:max-w-60"
                    >
                      {vatChoices
                        .filter((choice) => choice !== "none" || tender.currency !== "THB")
                        .map((choice) => (
                          <option key={choice} value={choice}>
                            {t(`vatIs.${choice}`)}
                          </option>
                        ))}
                    </NativeSelect>
                  </Field>
                  {quotation === null ? null : (
                    <Press
                      action={discard}
                      tenderId={tender.id}
                      quotationId={quotation.id}
                      help={t("deleteHelp")}
                      working={t("deleting")}
                      variant="destructive"
                    >
                      {t("delete")}
                    </Press>
                  )}
                </div>
              </details>
            </div>
          )}

          {pictureKind === null ? (
            <p className="text-muted-foreground text-sm">
              {t("sign.none")}{" "}
              <Link
                href="/settings/papers"
                prefetch={false}
                className="text-signal-ink underline underline-offset-4"
              >
                {t("sign.add")}
              </Link>
            </p>
          ) : (
            <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
              <input
                type="checkbox"
                checked={signs}
                onChange={(event) => setSignsWith(event.target.checked ? view.signMark : null)}
                className="accent-primary size-5 lg:size-4"
              />
              {t(`sign.${pictureKind}`)}
            </label>
          )}

          <div className="border-hairline-soft flex flex-col gap-3 border-t pt-4 lg:flex-row lg:items-center lg:justify-between">
            <p className="flex justify-between gap-3 lg:block">
              {t(typed.vat === "none" ? "total" : "totalWithVat")}{" "}
              <b className="font-semibold tabular-nums">
                {figures && !empty ? `${tender.currency} ${groupedMoney(figures.total)}` : "–"}
              </b>
            </p>
            <div className="grid grid-cols-2 gap-2 lg:flex">
              <Button
                className="col-span-2"
                focusableWhenDisabled
                disabled={blocked}
                onClick={download}
              >
                {t("download")}
              </Button>
              <Button
                variant="outline"
                className="lg:hidden"
                aria-expanded={seen}
                onClick={() => setSeen(!seen)}
              >
                {t(seen ? "hide" : "see")}
              </Button>
              {sent ? null : (
                <Button
                  variant="outline"
                  focusableWhenDisabled
                  disabled={blocked}
                  onClick={send}
                >
                  {t(isPending ? "sending" : "send")}
                </Button>
              )}
            </div>
          </div>
          {problem === null ? null : (
            <p role="alert" className="text-destructive text-sm">
              {t(`problem.${problem}`)}
            </p>
          )}

          {view.draft !== null ? (
            <Link
              href={`/tenders/${tender.id}/quotation`}
              prefetch={false}
              className="text-signal-ink flex min-h-11 w-fit items-center hover:underline lg:min-h-7"
            >
              {t("draft")} {view.draft}
            </Link>
          ) : sent && quotation.replacedBy === null ? (
            <Press
              action={changeSentQuotationAction}
              tenderId={tender.id}
              quotationId={quotation.id}
              help={t("changeSentHelp")}
              working={t("sending")}
              variant="outline"
            >
              {t("changeSent")}
            </Press>
          ) : null}

          {others.length === 0 ? null : (
            <section aria-labelledby="other-quotations">
              <h2 id="other-quotations" className="text-ink-faint text-xs">
                {t("others")}
              </h2>
              <ul>
                {others.map((other) => (
                  <li key={other.id}>
                    <Link
                      href={`/tenders/${tender.id}/quotation?of=${other.id}`}
                      prefetch={false}
                      className="text-signal-ink flex min-h-11 w-fit items-center gap-2 hover:underline lg:min-h-7"
                    >
                      {other.number} ·{" "}
                      {other.isReplaced
                        ? t("replaced")
                        : t("sentOn", { date: say(other.sentOn) })}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      <section
        aria-labelledby="quotation-page"
        className={`bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5 ${seen ? "" : "hidden"}`}
      >
        <h2 id="quotation-page" className="text-muted-foreground mb-3">
          {t("page")}
        </h2>
        {paper === null ? (
          <p>{wrong === null ? null : t(`problem.${wrong}`)}</p>
        ) : (
          <PaperPage
            paper={paper}
            pictures={signs ? pictures : { ...pictures, signature: null, stamp: null }}
            label={t("page")}
          />
        )}
      </section>
    </div>
  );
}

/** A draft as it is kept: which one, as of when, and with what on it. */
type Kept = { id: string; version: number; terms: string } | null;

const draftOf = (kept: Kept) => kept && { id: kept.id, version: kept.version };

/** The bands run to the edges, and the words stand in from them. */
const inset = "flex min-w-0 flex-col gap-5 px-4 lg:px-12";

const columns = "lg:grid-cols-[minmax(0,1fr)_6rem_6.5rem_7rem] gap-x-3";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-7 grid-cols-[8rem_minmax(0,1fr)] items-baseline lg:block">
      <dt className="text-ink-faint text-xs">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** A press that is a form of its own, with what it does said under it. */
function Press({
  action,
  tenderId,
  quotationId,
  help,
  working,
  variant,
  children,
}: {
  action: (previous: QuotationState, data: FormData) => Promise<QuotationState>;
  tenderId: string;
  quotationId: string;
  help: string;
  /** What the button says until it is answered. */
  working: string;
  variant: "outline" | "destructive";
  children: ReactNode;
}) {
  const t = useTranslations("quotation");
  const [state, formAction, isPending] = useActionState(action, {});

  return (
    <form action={formAction} className="flex flex-col items-start gap-1">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="quotationId" value={quotationId} />
      <Button type="submit" variant={variant} focusableWhenDisabled disabled={isPending}>
        {isPending ? working : children}
      </Button>
      <p className="text-muted-foreground text-sm">{help}</p>
      {state.error ? (
        <p role="alert" className="text-destructive text-sm">
          {t(`problem.${state.error}`)}
        </p>
      ) : null}
    </form>
  );
}
