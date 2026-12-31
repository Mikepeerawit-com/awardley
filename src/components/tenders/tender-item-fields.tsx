"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fieldLimits } from "@/lib/item-list/lines";
import type { SubmittedItem } from "@/lib/tenders/tender-form";
import type { EditAnswer } from "@/components/tenders/use-edit-save";

/** The server still decides whether an Item can be saved. The reason it gives picks
 * the field to go back to, from what was typed rather than the Item on the page. */
export function TenderItemInputs({
  domId,
  defaults,
  state,
  pending,
}: {
  domId: string;
  defaults: SubmittedItem;
  state: EditAnswer;
  pending: boolean;
}) {
  const t = useTranslations("tenders");
  const root = useRef<HTMLDivElement>(null);
  const entered = state.submitted?.items?.[0] ?? defaults;
  const fault =
    state.error === "invalid_quantity"
      ? "quantity"
      : state.error === "incomplete"
        ? entered.productName.trim()
          ? "unit"
          : "productName"
        : state.error === "too_long"
          ? entered.materialCode.trim().length > fieldLimits.materialCode
            ? "materialCode"
            : "clientRequestNumber"
          : undefined;

  useEffect(() => {
    if (state.error)
      root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
  }, [state]);

  function field(key: keyof SubmittedItem, optional = false) {
    const id = `${domId}-${key}`;
    const props = {
      id,
      name: "item" + key[0].toUpperCase() + key.slice(1),
      defaultValue: defaults[key],
      readOnly: pending,
      "aria-invalid": key === fault || undefined,
      "aria-describedby": key === fault ? `${id}-error` : undefined,
    };

    return (
      <div className="flex min-w-0 flex-col gap-label">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <Label htmlFor={id}>{t(`item.${key}`)}</Label>
          {optional && <span className="text-muted-foreground text-xs">{t("list.optional")}</span>}
        </div>
        {key === "description" ? (
          <Textarea {...props} rows={2} />
        ) : key === "quantity" ? (
          <Input {...props} type="number" inputMode="decimal" min="0" step="any" />
        ) : (
          <Input
            {...props}
            data-first={key === "productName" ? "" : undefined}
            placeholder={key === "unit" ? t("item.unitPlaceholder") : undefined}
          />
        )}
        {fault === key && <TenderProblemNotice id={`${id}-error`} error={state.error} />}
      </div>
    );
  }

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-field">
      {field("productName")}
      {field("description", true)}
      <div className="grid grid-cols-2 gap-3">
        {field("quantity")}
        {field("unit")}
      </div>
      <div className="grid grid-cols-2 items-end gap-3">
        {field("materialCode", true)}
        {field("clientRequestNumber", true)}
      </div>
      {!fault && <TenderProblemNotice error={state.error} />}
    </div>
  );
}
