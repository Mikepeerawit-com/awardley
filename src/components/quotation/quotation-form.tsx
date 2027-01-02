"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import {
  changeSentQuotationAction,
  deleteDraftQuotationAction,
  saveQuotationAction,
  sendQuotationAction,
} from "@/app/actions/papers";
import {
  CompanyMissing,
  Fact,
  Field,
  inset,
  Press,
  SignBox,
} from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { useKept } from "@/components/papers/use-kept";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import type { QuotationProblem } from "@/lib/quotation/save";
import { isSameClient, keptTerms } from "@/lib/quotation/terms";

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
  /** What every save is for: this request, for the client that the page names. */
  const request = { tenderId: tender.id, clientName: tender.clientName };
  const [typed, type] = useState(begunWith(view));
  const [noteOfAnother, setNoteOfAnother] = useState(view.noteOfAnother);
  // Off every time the page is opened, and never kept. It is for the pictures that were there:
  // with others in their place it is to be ticked again.
  const [signsWith, setSignsWith] = useState<string | null>(null);
  const signs = signsWith === view.signMark;
  const [seen, setSeen] = useState(false);
  const [noteIsTheLast, setNoteIsTheLast] = useState(view.noteIsTheLast);
  const [isPending, startTransition] = useTransition();
  // The client that what is typed was typed for.
  const typedFor = useRef(tender.clientName);
  const { problem, keep, keepIfChanged, discard, send: sendIt } = useKept<
    typeof typed,
    QuotationProblem
  >({
    view,
    draft: quotation,
    isSent: sent,
    begun: begunWith(view),
    isToBeSaved: view.isTypedForAnother,
    // For another client the note is left out, until it is asked for.
    refilled: (now) =>
      isSameClient(typedFor.current, tender.clientName) ? null : { ...now, note: view.terms.note },
    typed,
    asKept: keptTerms,
    save: (draft, terms) => saveQuotationAction({ ...request, draft, terms }),
    // It is saved for this client now, and with the note that is on it.
    onKept: () => setNoteOfAnother(null),
    onShow(terms, { note }) {
      const client = typedFor.current;

      typedFor.current = tender.clientName;
      type(terms);
      setNoteIsTheLast(view.noteIsTheLast);
      setNoteOfAnother(
        !isSameClient(client, tender.clientName) && note.trim() !== "" && note !== view.terms.note
          ? { clientName: client.trim(), note }
          : view.noteOfAnother,
      );
      // It was ticked for the quotation that stood there.
      setSignsWith(null);
    },
  });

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
  const keepWhenLeft = () => {
    if (wrong === null) keepIfChanged();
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
      await sendIt((draft) =>
        sendQuotationAction({ ...request, draft, terms: typed, shown: view.mark }),
      );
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

          {sent ? null : <CompanyMissing company={says.company} mayFill={mayStamp} />}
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
                      action={() =>
                        discard((draft) =>
                          deleteDraftQuotationAction({ tenderId: tender.id, draft }),
                        )
                      }
                      explain={(error) => t(`problem.${error}`)}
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

          <SignBox
            pictures={pictures}
            checked={signs}
            onChange={(checked) => setSignsWith(checked ? view.signMark : null)}
          />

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
              named={{ tenderId: tender.id, quotationId: quotation.id }}
              explain={(error) => t(`problem.${error}`)}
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

/** What the boxes begin with. */
const begunWith = ({ terms }: QuotationView) => ({
  ...terms,
  discount: groupedMoney(terms.discount),
});

const columns = "lg:grid-cols-[minmax(0,1fr)_6rem_6.5rem_7rem] gap-x-3";
