import { useState } from "react";

import {
  setLandedCostAction,
  setSellingPriceAction,
  type PricingState,
} from "@/app/actions/comparison";
import type { StoredPricing } from "@/lib/comparison/pricing";
import { storedPrice } from "@/lib/quotes/stored-price";
import { isOffered, type DecidedItem } from "@/lib/tenders/outcome";

type Field = "sellingPricePerUnit" | "landedCostPerUnit";
type Row = StoredPricing & { id: string };
type Draft = {
  text: string;
  shown: number | null;
  confirmed: string | null;
  state: "typing" | "saving" | "answered" | "lost" | NonNullable<PricingState["error"]>;
};

/** A reply and the page it redraws can arrive in either order. Keep the digits and hold
 * the file until both agree. No answer for one box can clear another box's refusal. */
export function useFigures<T extends Row & DecidedItem>(tenderId: string, rows: T[]) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [kept, setKept] = useState(rows);
  const blocked = Object.keys(drafts).length > 0;

  // Keep only withdrawn rows with typing in them. Their neighbours follow the new page.
  const offered = new Set(rows.filter(isOffered).map((row) => row.id));
  const withdrawn = kept.filter(({ id }) => !offered.has(id) &&
    (drafts[id + "sellingPricePerUnit"] || drafts[id + "landedCostPerUnit"]));
  const changed = withdrawn.length > 0;
  const visible = changed
    ? rows.filter((row) => !withdrawn.some((old) => old.id === row.id)).concat(withdrawn)
    : rows;
  if (!changed && kept !== rows) setKept(rows);

  function field(row: Row, name: Field) {
    const key = row.id + name;
    const draft = drafts[key];
    const stored = String(row[name] ?? "");
    const cost = name === "landedCostPerUnit";
    const confirmed = cost ? row.landedCostConfirmedAt : null;
    const text = draft?.text ?? stored;
    const moved = draft && (draft.shown !== row[name] || draft.confirmed !== confirmed);
    const answered = draft?.state === "answered";
    const removed = !offered.has(row.id);
    const saving = draft?.state === "saving" || (answered && !moved && !removed);
    const conflict = draft && (removed || (moved && !saving));

    function put(next: Draft | null) {
      setDrafts((all) => {
        const copy = { ...all };
        if (next) copy[key] = next;
        else delete copy[key];
        return copy;
      });
    }

    const start = { text, shown: row[name], confirmed };
    async function save(enter: boolean) {
      // Somebody who has typed the newer figure and left has nothing of their own to keep.
      if (!enter && moved && draft.state === "typing" && text === stored) {
        put(null);
        return;
      }
      // Enter in an untouched box only moves on, unless it confirms a supplier’s price as the cost.
      if (!draft && !(cost && row[name] !== null && !confirmed)) return;
      if (saving || removed || (!enter && (conflict || draft?.state !== "typing"))) return;
      // Only Enter, or its button, may replace a newer figure. Typing and leaving may not.
      // A text box keeps half-typed numbers intact. Accept the same decimal syntax as the
      // item’s number box, without treating a pasted hexadecimal string as money.
      if (text !== "" && !/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(text)) {
        put({ ...start, state: "invalid_amount" });
        return;
      }
      const form = new FormData();
      form.set("tenderId", tenderId);
      form.set("tenderItemId", row.id);
      form.set("shown", stored);
      form.set("confirmed", confirmed ?? "");
      form.set(name, text);
      put({ ...start, state: "saving" });
      try {
        const action = cost ? setLandedCostAction : setSellingPriceAction;
        const result = await action({}, form);
        put({ ...start, state: result.error ?? "answered" });
      } catch {
        put({ ...start, state: "lost" });
      }
    }

    return {
      text, saving, save, dirty: !!draft, newer: moved && !saving && !removed ? stored : undefined,
      problem: draft?.state === "lost" ? "lost" as const
        : conflict ? "changed" as const
        : draft?.state === "typing" || answered || saving ? undefined : draft?.state,
      edit(value: string) {
        // A draft stays on the figure it was typed over, even when its digits pass through
        // the newer one, so that the next digit does not take the warning away.
        const from = moved ? draft : start;
        put(value === stored && !moved && draft?.state !== "lost" ? null : {
          ...from, text: value, state: "typing",
        });
      },
    };
  }

  // Reconcile outside the individual rows, so a field never updates its parent in render.
  if (blocked) {
    for (const row of rows) {
      for (const name of ["sellingPricePerUnit", "landedCostPerUnit"] as const) {
        const key = row.id + name;
        const draft = drafts[key];
        if (draft?.state !== "answered") continue;
        const amount = draft.text.trim() === "" ? null : storedPrice(draft.text) ?? 0;
        if (row[name] !== amount || (name === "landedCostPerUnit" && amount !== null &&
            !row.landedCostConfirmedAt)) continue;
        setDrafts((all) => {
          const copy = { ...all };
          delete copy[key];
          return copy;
        });
      }
    }
  }

  return { blocked, field, changed, visible, drafts };
}
