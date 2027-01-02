"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";

import {
  billOrdersAction,
  billWithNumberAction,
  cancelBillAction,
  removeBillFileAction,
  saveBillAction,
} from "@/app/actions/bills";
import { Field } from "@/components/papers/form-parts";
import { useUpload } from "@/components/papers/use-upload";
import { useShownOrg } from "@/components/shown-org";
import { column, Halves, wordKey } from "@/components/tax-invoice/invoice-parts";
import { More } from "@/components/tax-invoice/po-lines";
import { useHeld } from "@/components/tax-invoice/use-held";
import { Question, useAsking } from "@/components/ui/ask-first";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { branchInWords } from "@/lib/accounting/branch";
import { billFileTypes } from "@/lib/accounting/bill-file";
import type { BillFormView } from "@/lib/accounting/load-bills";
import { less } from "@/lib/accounting/money-in";
import {
  billKinds,
  claimsFrom,
  laterMonths,
  monthAfter,
  specials,
  taxInvoices,
  workedOut,
  type BillKind,
  type Special,
  type TypedBill,
} from "@/lib/accounting/money-out";
import { isWhole } from "@/lib/accounting/read-bill";
import type { BillProblem } from "@/lib/accounting/save-bills";
import { isCalendarDate } from "@/lib/calendar-date";
import { groupedMoney } from "@/lib/papers/figures";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { InsideAccounting } from "./accounting-parts";
import { BillChecks } from "./bill-checks";
import { BillLinks, BillPaper } from "./bill-paper";
import { SupplierPicker } from "./bill-supplier";
import { UndoForm } from "./payment-screen";
import { UnlockBill } from "./unlock-bill";
import { sendBillFile } from "./use-bill-uploads";

/**
 * **One bill, before it is saved or to put it right**, with its file beside it. What was read stands in
 * the boxes, and what the file did not say is left for whoever looks at it.
 */
export function BillForm({
  view,
  isOld = false,
  notice,
  children,
}: {
  view: BillFormView;
  /** What has to be known before it is changed. */
  notice?: ReactNode;
  /** It was saved before, and the answer was lost on the way. */
  isOld?: boolean;
  /** What stands under the boxes of a saved one. */
  children?: ReactNode;
}) {
  const t = useTranslations("accounting.bill");
  const words = useTranslations("accounting");
  const router = useRouter();
  const { bill, files, read, unread, offered, company, rates } = view;
  const { typed, isBack, change, forget, startAgain } = useHeld(view.heldAs, begunWith(view));
  const [listed, setListed] = useState({
    of: view.begun.supplierId || (offered?.supplierId ?? ""),
    orders: view.orders,
  });
  const [there, setThere] = useState<{ by: string; id: string } | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [isShowingWrong, setIsShowingWrong] = useState(false);
  const [isGone, setIsGone] = useState(false);
  /** A new supplier is being typed, so nobody has said yet whose bill it is. */
  const [isAdding, setIsAdding] = useState(false);
  const [sending, setSending] = useState(0);
  const [isSaving, startSaving] = useTransition();
  const form = useRef<HTMLDivElement>(null);

  const { supplierId, number } = typed;
  const orders = listed.of === supplierId ? listed.orders : [];
  const worked = workedOut(typed, { company, rates, orders });
  const { before, vat, total, base, rate, held, workedHeld, hasVat, claims } = worked;
  const heldRates = [...new Set([...worked.heldRates, ...(rate === "none" ? [] : [Number(rate)])])];
  const numberAt = `${supplierId} ${number}`;
  const sameNumber = there?.by === numberAt && there.id !== bill?.id ? there.id : null;
  // Somebody else saved it since. What is typed here is about what stood there before.
  const isStale = !isSaving && !isGone && typed.version !== (bill?.version ?? null);
  const shown = files.find(({ address }) => address !== null);
  const locked = unread === "locked" && shown?.kind === "pdf" ? shown : null;

  const set = (fields: Partial<Typed>) => {
    setRefused(null);
    change(fields);
  };

  // Also when what was typed before came back with another supplier.
  useEffect(() => {
    if (supplierId === "" || supplierId === listed.of) return;

    let isLatest = true;

    billOrdersAction(supplierId).then(
      (orders) => isLatest && setListed({ of: supplierId, orders }),
      () => undefined,
    );

    return () => {
      isLatest = false;
    };
  }, [supplierId, listed.of]);

  // Only to say it early. The saving looks again.
  useEffect(() => {
    if (supplierId === "" || number.trim() === "") return;

    const asking = setTimeout(
      () =>
        billWithNumberAction({ supplierId, number }).then(
          (id) => setThere(id === null ? null : { by: `${supplierId} ${number}`, id }),
          () => undefined,
        ),
      400,
    );

    return () => clearTimeout(asking);
  }, [supplierId, number]);

  const wrong = {
    number: !/[\p{L}\p{N}]/u.test(number),
    billedOn: !isLikely(typed.billedOn),
    dueOn: typed.dueOn !== "" && !isLikely(typed.dueOn),
    beforeVat: before === undefined,
    vat: vat === undefined,
    vatBase: typed.vatBase !== null && hasVat && !base,
    total: !total || total === nothing,
    held: held === undefined,
    noHeld: rate !== "none" && Number(rate) > 0 && (held === null || held === nothing),
    heldTooMuch: !!total && !!held && held !== nothing && less(total, held) === nothing,
  };

  /** What is in the way, the first thing first. The database asks all of it again. */
  function wrongNow(): Refused["problem"] | null {
    if (isAdding) return "supplier_open";
    if (supplierId === "") return "no_supplier";
    if (wrong.number) return "no_number";
    if (wrong.billedOn) return "no_bill_date";
    if (wrong.dueOn) return "no_due_date";
    if (wrong.beforeVat || wrong.vat || wrong.vatBase || wrong.held) return "no_amount";
    if (wrong.total) return total === undefined ? "no_amount" : "no_total";
    if (wrong.noHeld) return "no_held";

    return wrong.heldTooMuch ? "held_too_much" : null;
  }

  function save() {
    const problem = wrongNow();

    setIsShowingWrong(true);
    setRefused(problem && { problem });

    if (problem !== null || !total) {
      // After the boxes that are wrong have been marked.
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );

      return;
    }

    // With the mark of this save. Where its answer is lost, the same one is sent again.
    change(typed);
    startSaving(async () => {
      const answer = await saveBillAction({
        request: typed.request,
        known: bill && { id: bill.id, version: bill.version },
        files: typed.files.map(({ id }) => id),
        bill: {
          supplierId,
          branch: typed.branch,
          number,
          billedOn: typed.billedOn,
          dueOn: typed.dueOn || null,
          beforeVat: before ?? null,
          vatBase: base ?? null,
          vat: vat ?? null,
          total,
          buyerName: typed.buyerName,
          buyerTaxNumber: typed.buyerTaxNumber,
          kind: typed.kind,
          withheldRate: rate === "none" ? null : Number(rate),
          withheld: held ?? nothing,
          taxInvoice: typed.taxInvoice,
          special: typed.special || null,
          claimedIn: claims ? worked.claimedIn : null,
          orderId: typed.orderId || null,
          note: typed.note,
        },
      }).catch(() => ({ error: "unanswered" as const }));

      if ("error" in answer) {
        setRefused({ problem: answer.error, other: "other" in answer ? answer.other : undefined });

        return;
      }

      forget();
      setIsGone(true);
      // What was typed after the one that is saved is not in it, so that one is shown.
      router.push(answer.wasSaved ? `/accounting/bills/${answer.id}?already` : "/accounting/bills");
    });
  }

  // Its tax invoice is a paper of its own, with its own number.
  const hasLate = !!bill?.taxInvoice && typed.taxInvoice === "full";
  const ownMonth = (month: string) =>
    claimsFrom(typed) === typed.billedOn
      ? t("ownMonth", { month })
      : words("late.ownMonthIs", { month });
  const isBusy = isSaving || isGone;
  const isChecking = bill === null && files.length > 0;
  const moneyBox = (
    field: "beforeVat" | "vat" | "total" | "vatBase",
    label: string,
    isWrong: boolean,
    className?: string,
  ) => (
    <div className={className}>
      <Field id={`bill-${field}`} label={label}>
        <Input
          id={`bill-${field}`}
          inputMode="decimal"
          autoComplete="off"
          maxLength={20}
          value={typed[field] ?? ""}
          aria-invalid={isWrong || undefined}
          className="tabular-nums"
          onChange={(event) => set({ [field]: event.target.value })}
        />
      </Field>
    </div>
  );
  const wordBox = (field: "buyerName" | "buyerTaxNumber" | "branch", most: number) => (
    <Field id={`bill-${field}`} label={t(field)}>
      <Input
        id={`bill-${field}`}
        value={typed[field]}
        maxLength={most}
        autoComplete="off"
        onChange={(event) => set({ [field]: event.target.value })}
      />
      {field === "branch" && branchInWords(typed.branch) !== typed.branch ? (
        <p className="text-muted-foreground text-sm">{branchInWords(typed.branch)}</p>
      ) : null}
    </Field>
  );

  return (
    <InsideAccounting
      of="moneyOut"
      here={number.trim() === "" ? t("typing") : t("named", { number: bill?.number ?? number })}
    >
      <div
        className={cn(
          "flex flex-1 flex-col",
          files.length > 0 && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]",
        )}
      >
        <div ref={form} className="flex min-w-0 flex-1 flex-col pt-4 wrap-anywhere lg:pt-5">
          <div className={cn(column, "flex flex-1 flex-col gap-5 pb-5")}>
            <header>
              <h1 className="type-display">
                {bill ? t("named", { number: bill.number }) : t(isChecking ? "check" : "type")}
              </h1>
              <p className="text-muted-foreground">
                {t(bill ? "changeHelp" : isChecking ? "checkHelp" : "typeHelp")}
              </p>
              {isOld ? <p role="status">{t("already")}</p> : null}
              {notice}
            </header>

            {unread !== null ? (
              <p role="status">
                {unread === "locked" && !locked ? t("lockedHere") : t(`unread.${unread}`)}
              </p>
            ) : read !== null && !isWhole(read) ? (
              <p role="status">{t("part")}</p>
            ) : null}
            {locked ? <UnlockBill id={locked.id} address={locked.address!} /> : null}
            {isStale || isBack ? (
              <div
                role={isStale ? "alert" : "status"}
                className="flex flex-wrap items-center gap-x-3"
              >
                <p className={isStale ? undefined : "text-muted-foreground"}>
                  {isStale ? words("bills.problem.changed") : t("back")}
                </p>
                <button
                  type="button"
                  className={wordKey}
                  // A file on its way would land on the bill that is begun instead.
                  disabled={isBusy || sending > 0}
                  onClick={() => {
                    // What was refused was about what stood there.
                    setRefused(null);
                    setIsShowingWrong(false);
                    setIsAdding(false);
                    startAgain(begunWith(view));
                  }}
                >
                  {t("startAgain")}
                </button>
              </div>
            ) : null}

            <BillChecks
              typed={typed}
              worked={worked}
              company={company}
              onPart={
                typed.vatBase === null
                  ? () => {
                      set({ vatBase: "" });
                      requestAnimationFrame(() =>
                        form.current?.querySelector<HTMLElement>("#bill-vatBase")?.focus(),
                      );
                    }
                  : null
              }
              onOurs={() =>
                set({
                  buyerName: company.names.find((name) => name !== "") ?? "",
                  buyerTaxNumber: company.taxNumber,
                })
              }
            />

            <BillLinks files={files} />

            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:gap-x-4">
              <div className="col-span-2 lg:col-span-1">
                <SupplierPicker
                  suppliers={view.suppliers}
                  chosen={supplierId}
                  read={read}
                  isWrong={isShowingWrong}
                  isAdding={isAdding}
                  onAdding={(now) => {
                    setRefused(null);
                    setIsAdding(now);
                  }}
                  offered={offered?.supplierId ?? null}
                  onChoose={(supplierId) =>
                    set({
                      supplierId,
                      orderId: supplierId === offered?.supplierId ? offered.orderId : "",
                    })
                  }
                />
              </div>
              <div className="col-span-2 lg:col-span-1">
                <Field
                  id="bill-number"
                  label={t(typed.taxInvoice === "none" || hasLate ? "number" : "taxNumber")}
                >
                  <Input
                    id="bill-number"
                    value={number}
                    maxLength={60}
                    autoComplete="off"
                    aria-invalid={(isShowingWrong && wrong.number) || undefined}
                    aria-describedby={sameNumber ? "bill-there" : undefined}
                    onChange={(event) => set({ number: event.target.value })}
                  />
                  {sameNumber ? (
                    <div id="bill-there" role="status" className="text-sm">
                      <p className="text-destructive">{t("there")}</p>
                      <Link
                        href={`/accounting/bills/${sameNumber}`}
                        prefetch={false}
                        className={wordKey}
                      >
                        {words("bills.seeBill")}
                      </Link>
                    </div>
                  ) : null}
                </Field>
              </div>
              <Field id="bill-billedOn" label={t("billedOn")}>
                <Input
                  id="bill-billedOn"
                  type="date"
                  value={typed.billedOn}
                  min={firstDay}
                  max={lastDay}
                  aria-invalid={(isShowingWrong && wrong.billedOn) || undefined}
                  onChange={(event) => set({ billedOn: event.target.value })}
                />
              </Field>
              <Field id="bill-dueOn" label={t("dueOn")}>
                <Input
                  id="bill-dueOn"
                  type="date"
                  value={typed.dueOn}
                  min={firstDay}
                  max={lastDay}
                  aria-invalid={(isShowingWrong && wrong.dueOn) || undefined}
                  onChange={(event) => set({ dueOn: event.target.value })}
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:grid-cols-3 lg:gap-x-4">
              {moneyBox("beforeVat", t("beforeVat"), wrong.beforeVat)}
              {moneyBox("vat", t("vat"), wrong.vat)}
              {moneyBox(
                "total",
                t("total"),
                total === undefined || (isShowingWrong && wrong.total),
                "max-lg:col-span-2",
              )}
              {typed.vatBase === null ? null : (
                <div className="col-span-2 flex flex-wrap items-end gap-x-4">
                  {moneyBox(
                    "vatBase",
                    t("vatBase"),
                    base === undefined || (isShowingWrong && wrong.vatBase),
                    "max-lg:w-full",
                  )}
                  <button
                    type="button"
                    className={wordKey}
                    onClick={() => set({ vatBase: null })}
                  >
                    {t("onAll")}
                  </button>
                </div>
              )}
            </div>

            <div className="grid items-start gap-x-4 gap-y-4 lg:grid-cols-2">
              <Field id="bill-kind" label={t("kind")}>
                <NativeSelect
                  id="bill-kind"
                  value={typed.kind}
                  onChange={(event) =>
                    // What goes with it is suggested anew.
                    set({ kind: event.target.value as BillKind, rate: null, held: null })
                  }
                >
                  {billKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`kinds.${kind}`)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Halves
                id="bill-rate"
                label={t("heldBack")}
                choices={[
                  { value: "none", label: t("notHeld") },
                  ...heldRates
                    .sort((a, b) => a - b)
                    .map((rate) => ({ value: String(rate), label: `${rate / 100}%` })),
                ]}
                chosen={rate}
                onChoose={(rate) => set({ rate, held: null })}
              />
              {rate === "none" ? null : (
                // Under the rate: after it on a phone, and below it where there are two columns.
                <div className="lg:order-last">
                  <Field id="bill-held" label={t("held")}>
                    <Input
                      id="bill-held"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={20}
                      value={typed.held ?? (workedHeld === null ? "" : groupedMoney(workedHeld))}
                      aria-invalid={
                        wrong.held || wrong.heldTooMuch || (isShowingWrong && wrong.noHeld) || undefined
                      }
                      aria-describedby="bill-held-help"
                      className="tabular-nums"
                      onChange={(event) => set({ held: event.target.value })}
                    />
                    <p id="bill-held-help" className="text-muted-foreground text-sm">
                      {t(workedHeld === null && typed.held === null ? "heldOpen" : "heldHelp")}
                    </p>
                  </Field>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Halves
                  id="bill-tax-invoice"
                  label={t("taxInvoice")}
                  choices={taxInvoices.map((value) => ({
                    value,
                    label: t(`taxInvoices.${value}`),
                  }))}
                  chosen={typed.taxInvoice}
                  onChoose={(taxInvoice) => set({ taxInvoice, claims: null })}
                />
                {typed.taxInvoice === "none" ? (
                  <p className="text-muted-foreground text-sm">{t("noTaxInvoice")}</p>
                ) : null}
              </div>
            </div>

            <div>
              {hasVat ? (
                <label
                  className={cn(
                    "flex min-h-11 w-fit items-center gap-3 lg:min-h-7",
                    !worked.mayClaim && "text-muted-foreground",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={claims}
                    disabled={!worked.mayClaim}
                    onChange={(event) => set({ claims: event.target.checked })}
                    className="accent-primary size-5 lg:size-4"
                  />
                  <span>
                    {t("claim")}{" "}
                    <b className="font-semibold tabular-nums">
                      {words("baht", { amount: groupedMoney(vat!) })}
                    </b>
                  </span>
                </label>
              ) : null}
              {worked.mayClaim && !claims && typed.claims === null && worked.buyer.is !== "right" ? (
                <p className="text-muted-foreground text-sm">{t("claimBuyer")}</p>
              ) : null}
              <More inside={t("more")}>
                <div className="grid items-start gap-x-4 gap-y-4 lg:grid-cols-2">
                  {wordBox("branch", 80)}
                  <Field id="bill-order" label={t("order")}>
                    <NativeSelect
                      id="bill-order"
                      value={orders.some(({ id }) => id === typed.orderId) ? typed.orderId : ""}
                      disabled={orders.length === 0}
                      onChange={(event) => set({ orderId: event.target.value })}
                    >
                      <option value="">{t(orders.length === 0 ? "noOrders" : "noOrder")}</option>
                      {orders.map(({ id, number, orderedOn, total }) => (
                        <option key={id} value={id}>
                          {[number, paperDate(orderedOn), groupedMoney(total)].join(" · ")}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  {wordBox("buyerName", 200)}
                  {wordBox("buyerTaxNumber", 40)}
                  <Halves
                    id="bill-special"
                    label={t("special")}
                    choices={(["none", ...specials] as const).map((value) => ({
                      value,
                      label: t(`specials.${value}`),
                    }))}
                    chosen={typed.special === "" ? "none" : typed.special}
                    onChoose={(chosen) =>
                      set({ special: chosen === "none" ? "" : (chosen as Special), claims: null })
                    }
                  />
                  {claims && isLikely(typed.billedOn) ? (
                    <Field id="bill-claimed" label={t("claimedIn")}>
                      <NativeSelect
                        id="bill-claimed"
                        value={typed.claimLater}
                        onChange={(event) => set({ claimLater: Number(event.target.value) })}
                      >
                        {Array.from({ length: laterMonths + 1 }, (_, later) => {
                          const month = monthIn(monthAfter(claimsFrom(typed), later));

                          return (
                            <option key={later} value={later}>
                              {later === 0 ? ownMonth(month) : month}
                            </option>
                          );
                        })}
                      </NativeSelect>
                    </Field>
                  ) : null}
                  <div className="lg:col-span-2">
                    <Field id="bill-note" label={t("note")}>
                      <Textarea
                        id="bill-note"
                        value={typed.note}
                        maxLength={1000}
                        rows={2}
                        onChange={(event) => set({ note: event.target.value })}
                      />
                    </Field>
                  </div>
                  <AttachBillFile
                    attached={typed.files.filter(({ id }) => !files.some((file) => file.id === id))}
                    isOff={isBusy}
                    onSending={(by) => setSending((now) => now + by)}
                    onLeft={(id) => set({ files: typed.files.filter((file) => file.id !== id) })}
                    onLanded={(file) =>
                      change((now) => ({
                        files: [...now.files.filter(({ id }) => id !== file.id), file],
                      }))
                    }
                  />
                </div>
              </More>
            </div>
            {children}
          </div>

          <div className="border-hairline-soft bg-background border-t py-4 lg:sticky lg:bottom-0">
            <div
              className={cn(
                column,
                "flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
              )}
            >
              <p className="flex justify-between gap-x-2 lg:justify-start">
                {t("mustPay")}
                <b className="font-semibold tabular-nums">
                  {total && worked.toPay === null
                    ? "–"
                    : words("baht", { amount: groupedMoney(worked.toPay ?? nothing) })}
                </b>
              </p>
              <div className="grid gap-2 lg:flex lg:flex-row-reverse">
                {/* A file that lands after the save would stay behind in the list. */}
                <Button
                  focusableWhenDisabled
                  disabled={isBusy || isStale || sending > 0}
                  onClick={save}
                >
                  {t(isBusy ? "saving" : sending > 0 ? "attaching" : "save")}
                </Button>
                {bill ? (
                  <Cancel billId={bill.id} version={typed.version} isOff={isBusy || isStale} />
                ) : isChecking ? (
                  <Remove
                    fileId={files[0].id}
                    isOff={isBusy}
                    onGone={() => {
                      forget();
                      setIsGone(true);
                      router.push("/accounting/bills");
                    }}
                  />
                ) : null}
              </div>
              {refused === null ? null : (
                <div role="alert" className="w-full text-sm">
                  <p className="text-destructive">{words(`bills.problem.${refused.problem}`)}</p>
                  {refused.other ? (
                    <Link
                      href={`/accounting/bills/${refused.other}`}
                      prefetch={false}
                      className={wordKey}
                    >
                      {words("bills.seeBill")}
                    </Link>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>

        {files.length === 0 ? null : <BillPaper files={files} />}
      </div>
    </InsideAccounting>
  );
}

/** Another file of the same bill: its tax invoice, for one, where that comes later. */
function AttachBillFile({
  attached,
  isOff,
  onSending,
  onLeft,
  onLanded,
}: {
  attached: HeldFile[];
  isOff: boolean;
  /** One more is on its way, or one less. */
  onSending: (by: 1 | -1) => void;
  /** It does not go with this bill after all. It is in the list of those that wait, as it was. */
  onLeft: (id: string) => void;
  onLanded: (file: HeldFile) => void;
}) {
  const t = useTranslations("accounting.bill");
  const explain = useTranslations("accounting.bills.problem");
  const shownOrgId = useShownOrg();
  const picker = useRef<HTMLInputElement>(null);
  const { upload, isSending, problem } = useUpload<BillProblem>(async (file) => {
    onSending(1);

    const sent = await sendBillFile(file, shownOrgId, () => undefined).finally(() => onSending(-1));

    if ("error" in sent) return sent.error;
    if (sent.billId !== null) return "exists";

    onLanded({ id: sent.id, name: file.name });

    return null;
  });

  return (
    <div className="flex flex-col items-start gap-1 lg:col-span-2">
      <input
        ref={picker}
        type="file"
        accept={billFileTypes}
        aria-label={t("attach")}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];

          event.target.value = "";
          upload(file);
        }}
      />
      <Button
        variant="outline"
        focusableWhenDisabled
        disabled={isSending || isOff}
        onClick={() => picker.current?.click()}
      >
        {t(isSending ? "attaching" : "attach")}
      </Button>
      {attached.map(({ id, name }) => (
        <div key={id} className="flex flex-wrap items-center gap-x-4">
          <p role="status" className="text-muted-foreground">
            {t("attached", { name })}
          </p>
          <button
            type="button"
            disabled={isOff}
            aria-label={`${t("leaveOut")} ${name}`}
            className={wordKey}
            onClick={() => onLeft(id)}
          >
            {t("leaveOut")}
          </button>
        </div>
      ))}
      {problem === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {explain(problem)}
        </p>
      )}
    </div>
  );
}

/** A file that is no bill, or not one to keep. It was never saved as one. */
function Remove({
  fileId,
  isOff,
  onGone,
}: {
  fileId: string;
  isOff: boolean;
  onGone: () => void;
}) {
  const t = useTranslations("accounting.bill.remove");
  const explain = useTranslations("accounting.bills");
  const { isAsking, ask, keep, opener, back } = useAsking(fileId);
  const [refused, setRefused] = useState<BillProblem | null>(null);
  const [isRemoving, startRemoving] = useTransition();

  return isAsking ? (
    <Question
      ask={t("ask")}
      says={[t("says")]}
      confirm={t("yes")}
      pending={explain("removing")}
      isPending={isRemoving}
      keep={t("no")}
      onKeep={keep}
      onConfirm={() =>
        startRemoving(async () => {
          const answer = await removeBillFileAction(fileId).catch(() => ({
            error: "failed" as const,
          }));

          if (answer.error) setRefused(answer.error);
          else onGone();
        })
      }
      back={back}
      problem={
        refused === null ? null : (
          <p role="alert" className="text-destructive">
            {explain(`problem.${refused}`)}
          </p>
        )
      }
    />
  ) : (
    <Button ref={opener} variant="outline" focusableWhenDisabled disabled={isOff} onClick={ask}>
      {t("press")}
    </Button>
  );
}

/** A bill that was saved wrongly. Why is asked for, and it keeps its place. */
function Cancel({
  billId,
  version,
  isOff,
}: {
  billId: string;
  /** Of the bill as it stands in the boxes. What somebody else made of it since is not cancelled. */
  version: number | null;
  isOff: boolean;
}) {
  const t = useTranslations("accounting.bill.cancel");
  const explain = useTranslations("accounting.bills.problem");
  const { isAsking, ask, keep, opener, back } = useAsking(`${billId} ${version}`);

  return isAsking ? (
    <UndoForm
      action={cancelBillAction}
      named={{ bill: billId, version: String(version) }}
      ask={t("ask")}
      says={[t("says")]}
      yes={t("yes")}
      explain={explain}
      onKeep={keep}
      back={back}
    />
  ) : (
    <Button ref={opener} variant="outline" focusableWhenDisabled disabled={isOff} onClick={ask}>
      {t("press")}
    </Button>
  );
}

const nothing = "0.00";
export const [firstDay, lastDay] = ["1990-01-01", "2199-12-31"];

/** A day that somebody could mean, as the database has it. */
export const isLikely = (day: string) => isCalendarDate(day) && day >= firstDay && day <= lastDay;

/** `mm/yyyy`, as every day here is `dd/mm/yyyy`. */
export const monthIn = (day: string) => paperDate(day).slice(3);

type Refused = { problem: BillProblem | "supplier_open" | "unanswered"; other?: string };
type HeldFile = { id: string; name: string };

/** What is typed, as it is held until it is saved. A password is never part of it. */
type Typed = TypedBill & {
  request: string;
  /** The saved bill that was being put right. */
  version: number | null;
  /** That go with it when it is saved. */
  files: HeldFile[];
};

function begunWith({ begun, bill, files, request }: BillFormView): Typed {
  const grouped = (amount: string) => (amount === "" ? "" : groupedMoney(amount));

  return {
    ...begun,
    beforeVat: grouped(begun.beforeVat),
    vatBase: begun.vatBase && grouped(begun.vatBase),
    vat: grouped(begun.vat),
    total: grouped(begun.total),
    held: begun.held && grouped(begun.held),
    request,
    version: bill?.version ?? null,
    // Those of a saved bill are with it already.
    files: bill ? [] : files.map(({ id, name }) => ({ id, name })),
  };
}
