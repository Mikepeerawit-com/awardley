"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";

import { askSupplierAction } from "@/app/actions/suppliers";
import { announce } from "@/components/frame/announcer";
import { PanelNotice } from "@/components/panel/panel";
import { SupplierShown } from "@/components/quotes/supplier-shown";
import { usePrice } from "@/components/request/amount";
import { rowKey } from "@/components/request/looks";
import { useWays } from "@/components/suppliers/ways";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDay } from "@/components/use-day";
import { lostReply, type NoAnswer } from "@/lib/lost-reply";
import type { AskProblem } from "@/lib/suppliers/asks";
import type { Askable } from "@/lib/suppliers/load";
import { cn } from "@/lib/utils";

/** What the price panel knows of suppliers when it opens. */
export type Asking = {
  /** Who sells something like the Item. */
  suggested: Askable[];
  /** Filled in already, for whoever came from a supplier that was asked. */
  picked: { id: string; name: string } | null;
  /** Whether the reader is still looking for a price of this Item. */
  mayAsk: boolean;
  /** The org's day. */
  today: string;
};

/**
 * **The supplier of a price, and whom to ask for one** (ADR-0050).
 *
 * Under an empty field stands who sells something like the Item, and under a name begun whoever
 * has such a name. Pressing one fills in the name and never a price: what they gave last time is
 * said and not taken over (ADR-0042). With nobody to name there is no box and no line, and a name
 * that is new still makes a new supplier.
 */
export function WhomToAsk({
  id,
  tenderId,
  itemId,
  today,
  suggested,
  picked,
  mayAsk,
  isGone = false,
}: Asking & {
  id: string;
  tenderId: string;
  itemId: string;
  /** The last save found that whoever was picked has been deleted. */
  isGone?: boolean;
}) {
  const t = useTranslations("suppliers.ask");
  const hint = useId();
  const field = useRef<HTMLInputElement>(null);
  const name = picked?.name ?? "";
  const [typed, setTyped] = useState(name);
  /** Whose name was filled in last. */
  const [supplier, setSupplier] = useState(picked);
  const [found, setFound] = useState<Askable[]>([]);
  /** The name in the field is that of a supplier, and there is nothing to offer. */
  const [isPicked, setIsPicked] = useState(name !== "");
  /** What was pressed here, by supplier: the lists were read before it. */
  const [asked, setAsked] = useState<Record<string, string | null>>({});
  const shown = isPicked ? [] : typed === "" ? suggested : found;

  function read(next: string) {
    // Those shown stay until the answer comes, so that the page does not jump with every letter.
    setFound(shown);
    setIsPicked(false);
    // Typed again, it is a name like any other.
    if (isGone) setSupplier(null);
    setTyped(next.trim());
  }

  // On a slow line the field is there before its scripts are, and what was typed told nobody.
  useEffect(() => {
    const already = field.current?.value.trim() ?? "";

    if (already !== name) read(already);
    // Once, when the page takes the field over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typed === "" || isPicked) return;

    const search = new AbortController();
    const wait = setTimeout(async () => {
      const answer = await fetch(
        `/tenders/${tenderId}/items/${itemId}/suppliers?${new URLSearchParams({ typed })}`,
        { signal: search.signal },
      )
        .then((response): Promise<Askable[]> | [] => (response.ok ? response.json() : []))
        // Without a list the name is typed out, as it always could be.
        .catch(() => []);

      if (!search.signal.aborted) setFound(answer);
    }, 200);

    return () => {
      clearTimeout(wait);
      search.abort();
    };
  }, [typed, isPicked, tenderId, itemId]);

  function pick(supplier: Askable) {
    const input = field.current!;
    const price = input.form?.elements.namedItem("unitPrice");

    input.value = supplier.name;
    setSupplier(supplier);
    setTyped(supplier.name);
    setIsPicked(true);
    if (price instanceof HTMLElement) price.focus();
  }

  return (
    <>
      <Input
        ref={field}
        id={id}
        name={id}
        data-first
        defaultValue={name}
        placeholder={t("placeholder")}
        autoComplete="off"
        aria-describedby={shown.length > 0 ? hint : undefined}
        onChange={(event) => read(event.target.value)}
      />
      <SupplierShown supplier={supplier} />
      {shown.length > 0 ? (
        <>
          <ul aria-label={t("list")} className="rounded-control border">
            {shown.map((supplier) => (
              <SupplierToAsk
                key={supplier.id}
                supplier={supplier}
                askedOn={supplier.id in asked ? asked[supplier.id] : supplier.askedOn}
                itemId={itemId}
                today={today}
                mayAsk={mayAsk && !supplier.isPriced}
                onPick={() => pick(supplier)}
                onAsked={(on) => setAsked((last) => ({ ...last, [supplier.id]: on }))}
              />
            ))}
          </ul>
          <p id={hint} className="type-quiet">
            {t(!mayAsk ? "hintPick" : typed === "" ? "hint" : "hintTyped")}
          </p>
        </>
      ) : null}
    </>
  );
}

/**
 * One supplier: the row fills in their name. Its button writes down that they were asked, and
 * then takes that back: one button, so the keyboard stays where it is.
 */
function SupplierToAsk({
  supplier,
  askedOn,
  itemId,
  today,
  mayAsk,
  onPick,
  onAsked,
}: {
  supplier: Askable;
  askedOn: string | null;
  itemId: string;
  today: string;
  mayAsk: boolean;
  onPick: () => void;
  onAsked: (on: string | null) => void;
}) {
  const t = useTranslations("suppliers.ask");
  const offline = useTranslations("quotes.notSaved")("offline");
  const say = useDay(today);
  const price = usePrice();
  const [way] = useWays()(supplier);
  const [problem, setProblem] = useState<AskProblem | NoAnswer | null>(null);
  const [isPending, startTransition] = useTransition();
  const isAsked = askedOn !== null;
  const about =
    supplier.price !== null
      ? t("gave", {
          price: price(supplier.price.amount, supplier.price.currency),
          day: say(supplier.price.on),
        })
      : supplier.sells === ""
        ? null
        : t("sells", { what: supplier.sells });

  function press() {
    if (isPending) return;
    startTransition(async () => {
      if (navigator.onLine === false) return setProblem("offline");

      try {
        const { error } = await askSupplierAction({
          itemId,
          supplierId: supplier.id,
          isTakenBack: isAsked,
        });

        setProblem(error ?? null);
        if (error !== undefined) return;
        onAsked(isAsked ? null : today);
        if (!isAsked) announce(t("rowToday", { supplier: supplier.name }));
      } catch (error) {
        setProblem(lostReply(error));
      }
    });
  }

  return (
    <li className="before:border-hairline-soft hover:bg-hover relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 text-sm wrap-anywhere before:absolute before:inset-x-3 before:top-0 before:border-t first:before:hidden lg:px-2.5">
      <div className="min-w-0">
        <button
          type="button"
          className="text-left font-medium after:absolute after:inset-0"
          onClick={onPick}
        >
          {supplier.name}
        </button>
        {[about, way].map((line, index) =>
          line ? (
            <p key={index} className="text-muted-foreground text-[13px] leading-5 lg:text-sm">
              {line}
            </p>
          ) : null,
        )}
      </div>
      {mayAsk || isAsked ? (
        <div className="relative flex flex-col items-end">
          {isAsked ? (
            <span className="font-medium">
              {askedOn === today ? t("today") : t("on", { day: say(askedOn) })}
            </span>
          ) : null}
          <Button
            type="button"
            variant={isAsked ? "ghost" : "outline"}
            size="sm"
            focusableWhenDisabled
            disabled={isPending}
            className={cn(
              rowKey,
              isAsked &&
                "text-muted-foreground decoration-key-line min-w-11 justify-end px-0 font-normal underline underline-offset-3 hover:bg-transparent lg:h-5 lg:min-w-0 lg:px-0 lg:text-sm",
            )}
            aria-label={t(isAsked ? "undoFor" : "pressFor", { supplier: supplier.name })}
            onClick={press}
          >
            {isPending ? t("saving") : t(isAsked ? "undo" : "press")}
          </Button>
        </div>
      ) : null}
      {problem === null || isPending ? null : (
        <PanelNotice className="text-destructive col-span-2 mt-1">
          {problem === "offline" ? offline : t(`problem.${problem}`, { supplier: supplier.name })}
        </PanelNotice>
      )}
    </li>
  );
}
