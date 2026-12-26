"use client";

import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SubmittedItem } from "@/lib/tenders/tender-form";

/**
 * One Item's fields.
 *
 * The inputs keep the same names wherever they appear, because the server action
 * reads repeated fields as parallel lists — the nth `itemProductName` belongs with the
 * nth `itemQuantity`. `domId` only keeps the label/input pairing unique on a page that
 * renders several of these.
 *
 * Nothing here is `required`. A Tender needs at least one Item and an Item needs a
 * quantity, but both rules live in one place on the server; enforcing them a second
 * time in the browser is what makes a blank spare row impossible to submit past.
 */
export function TenderItemInputs({
  domId,
  defaults,
}: {
  domId: string;
  defaults?: SubmittedItem;
}) {
  const t = useTranslations("tenders.item");

  return (
    <div className="flex flex-col gap-field">
      <div className="grid gap-field sm:grid-cols-2">
        <div className="flex flex-col gap-label">
          <Label htmlFor={`${domId}-productName`}>{t("productName")}</Label>
          <Input
            id={`${domId}-productName`}
            name="itemProductName"
            defaultValue={defaults?.productName}
            className="h-11"
          />
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor={`${domId}-description`}>{t("description")}</Label>
          <Input
            id={`${domId}-description`}
            name="itemDescription"
            defaultValue={defaults?.description}
            className="h-11"
          />
        </div>
      </div>

      {/* **Two columns at every width, unlike the pair above.** A quantity and its unit
          are one fact — *12,000 pieces* — and stacking them made two rows of a 66px
          field out of a number and a word that between them are rarely twelve
          characters. Product and Description keep the `sm:` because they are prose and a
          half-width input for either is worse than a second row.

          At 390px each half is about 165px, which is wide enough for `box of 50` and for
          单位 with room over, and far past the 44px floor `target.layout.test.tsx`
          holds every control to. */}
      <div className="grid grid-cols-2 gap-field">
        <div className="flex flex-col gap-label">
          <Label htmlFor={`${domId}-quantity`}>{t("quantity")}</Label>
          <Input
            id={`${domId}-quantity`}
            name="itemQuantity"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            defaultValue={defaults?.quantity}
            className="h-11"
          />
        </div>

        <div className="flex flex-col gap-label">
          <Label htmlFor={`${domId}-unit`}>{t("unit")}</Label>
          <Input
            id={`${domId}-unit`}
            name="itemUnit"
            defaultValue={defaults?.unit}
            placeholder={t("unitPlaceholder")}
            className="h-11"
          />
        </div>
      </div>

      {/* The client's own two codes, both optional. `items-end` because the longer label
          takes two lines at 390px and the inputs still belong on one. */}
      <div className="grid grid-cols-2 items-end gap-field">
        <div className="flex min-w-0 flex-col gap-label">
          <Label htmlFor={`${domId}-materialCode`}>{t("materialCode")}</Label>
          <Input
            id={`${domId}-materialCode`}
            name="itemMaterialCode"
            defaultValue={defaults?.materialCode}
            className="h-11"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-label">
          <Label htmlFor={`${domId}-clientRequestNumber`}>{t("clientRequestNumber")}</Label>
          <Input
            id={`${domId}-clientRequestNumber`}
            name="itemClientRequestNumber"
            defaultValue={defaults?.clientRequestNumber}
            className="h-11"
          />
        </div>
      </div>
    </div>
  );
}
