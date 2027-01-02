"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { saveSupplierDetailsAction, type SupplierDetailsState } from "@/app/actions/orders";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Field } from "@/components/papers/form-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Supplier } from "@/lib/suppliers/details";

const initialState: SupplierDetailsState = {};

/** What a paper says of a supplier, and how to reach them. Kept for the company. */
export function SupplierDetailsForm({
  supplier,
  onSaved,
}: {
  supplier: Supplier;
  onSaved?: () => void;
}) {
  const t = useTranslations("supplierDetails");
  const [status, setStatus] = useState<SupplierDetailsState["status"]>();

  return (
    <div className="flex flex-col gap-3">
      <Boxes
        // Begun again for other details: what was typed was about the ones before.
        key={supplier.version}
        supplier={supplier}
        onAnswer={(next) => {
          setStatus(next);
          if (next === "saved") onSaved?.();
        }}
      />
      {status && status !== "saved" ? (
        <p role="alert" className="text-destructive text-sm">
          {t(`problem.${status}`)}
        </p>
      ) : null}
    </div>
  );
}

/** Whole and not only its form, so that `useSettingsAction` has the form from the start. */
function Boxes({
  supplier,
  onAnswer,
}: {
  supplier: Supplier;
  /** Said by who stays: a refusal can have this begun again, with what had changed. */
  onAnswer: (status: SupplierDetailsState["status"]) => void;
}) {
  const t = useTranslations("supplierDetails");
  const { formAction, problem, isPending, form } = useSettingsAction(
    async (previous: SupplierDetailsState, data: FormData) => {
      onAnswer(undefined);

      const answer = await saveSupplierDetailsAction(previous, data);

      onAnswer(answer.status);

      return answer;
    },
    initialState,
  );
  const box = (name: "legalName" | "taxNumber" | "branch" | "contactPerson" | "phone" | "email", most: number) => (
    <Field id={`supplier-${name}`} label={t(name)}>
      <Input
        id={`supplier-${name}`}
        name={name}
        type={name === "email" ? "email" : name === "phone" ? "tel" : "text"}
        autoComplete="off"
        defaultValue={supplier[name]}
        maxLength={most}
      />
    </Field>
  );

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="supplierId" value={supplier.id} />
      <input type="hidden" name="knownVersion" value={supplier.version} />
      <p className="text-muted-foreground text-sm">{t("help")}</p>
      {box("legalName", 200)}
      <Field id="supplier-address" label={t("address")}>
        <Textarea
          id="supplier-address"
          name="address"
          defaultValue={supplier.address}
          maxLength={500}
        />
      </Field>
      <div className="grid gap-3 lg:grid-cols-2">
        {box("taxNumber", 40)}
        {box("branch", 80)}
        {box("contactPerson", 200)}
        {box("phone", 80)}
        {box("email", 200)}
      </div>
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        focusableWhenDisabled
        disabled={isPending}
      >
        {t(isPending ? "saving" : "save")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      ) : null}
    </form>
  );
}
