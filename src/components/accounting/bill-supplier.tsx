"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { addBillSupplierAction } from "@/app/actions/bills";
import { Field } from "@/components/papers/form-parts";
import { useShownOrg } from "@/components/shown-org";
import { wordKey } from "@/components/tax-invoice/invoice-parts";
import { Question } from "@/components/ui/ask-first";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { BillSupplier } from "@/lib/accounting/load-bills";
import type { BillRead } from "@/lib/accounting/read-bill";
import type { BillProblem, NewSupplier } from "@/lib/accounting/save-bills";

/** Whose bill it is: one of the suppliers, or a new one at the end of them. */
export function SupplierPicker({
  suppliers,
  chosen,
  read,
  offered,
  isWrong,
  isAdding,
  onAdding,
  onChoose,
}: {
  suppliers: BillSupplier[];
  chosen: string;
  /** What the file says of who sent it. */
  read: BillRead | null;
  /** One that the file names without saying that they sold. */
  offered: string | null;
  isWrong: boolean;
  /** A new one is being typed. Until it is added or left, none is chosen. */
  isAdding: boolean;
  onAdding: (now: boolean) => void;
  onChoose: (id: string) => void;
}) {
  const t = useTranslations("accounting.bill.supplier");
  const branchOf = useBranch();
  const supplier = suppliers.find(({ id }) => id === chosen);
  const inFile = chosen === "" ? suppliers.find(({ id }) => id === offered) : undefined;
  const [name, number] = [read?.sellerName ?? "", read?.sellerTaxNumber ?? ""];
  // What tells them apart is said for as long as the two do not have the same number.
  const isSame = number !== "" && supplier?.taxNumber.replace(/\D/g, "") === number;
  const isOther = !isSame && (name !== "" || number !== "");
  const under = [
    supplier?.legalName === supplier?.name ? "" : (supplier?.legalName ?? ""),
    supplier?.taxNumber ? t("taxNumber", { number: supplier.taxNumber }) : "",
  ].filter((each) => each !== "");

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field id="bill-supplier" label={t("label")}>
        <NativeSelect
          id="bill-supplier"
          value={isAdding ? another : chosen}
          aria-invalid={(isWrong && (isAdding || chosen === "")) || undefined}
          aria-describedby={isOther ? "bill-supplier-in-file" : undefined}
          onChange={({ target: { value } }) => {
            onAdding(value === another);
            if (value !== another) onChoose(value);
          }}
        >
          <option value="" disabled>
            {t("choose")}
          </option>
          {suppliers.map(({ id, name, branch }) => (
            <option key={id} value={id}>
              {branch === "" ? name : `${name} (${branchOf(branch)})`}
            </option>
          ))}
          <option value={another}>{t("another")}</option>
        </NativeSelect>
        {under.length === 0 || isAdding || isSame ? null : (
          <p className="text-muted-foreground text-sm">{under.join(" · ")}</p>
        )}
        {isOther ? (
          <p id="bill-supplier-in-file" className="text-sm">
            {name === ""
              ? t("inFileOnlyNumber", { number })
              : number === ""
                ? t("inFile", { name })
                : t("inFileNumber", { name, number })}
          </p>
        ) : null}
        {inFile && !isAdding ? (
          <div className="flex flex-wrap items-center gap-x-3 text-sm">
            <p>{t("offered", { name: inFile.name })}</p>
            <button
              type="button"
              aria-label={`${t("yes")} ${inFile.name}`}
              className={wordKey}
              onClick={() => onChoose(inFile.id)}
            >
              {t("yes")}
            </button>
          </div>
        ) : null}
      </Field>
      {isAdding ? (
        <SupplierForm
          begun={{
            name,
            legalName: name,
            taxNumber: number,
            branch: read?.sellerBranch ? branchOf(read.sellerBranch) : "",
          }}
          onAdded={(id) => {
            onAdding(false);
            onChoose(id);
          }}
          onCancel={() => onAdding(false)}
        />
      ) : null}
    </div>
  );
}

/** The last one in the list, which is no supplier. */
const another = "another";

/** The five digits of a branch in words, and anything else as it was written. */
export function useBranch() {
  const t = useTranslations("accounting.bill");

  return (branch: string) =>
    !/^\d{5}$/.test(branch)
      ? branch
      : branch === "00000"
        ? t("headOffice")
        : t("branchNumber", { number: branch });
}

/** These four and nothing else. All the rest of a supplier is on their own page. */
function SupplierForm({
  begun,
  onAdded,
  onCancel,
}: {
  begun: NewSupplier;
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("accounting.bill.supplier");
  const explain = useTranslations("accounting.bills.problem");
  const [says, setSays] = useState(begun);
  const [alike, setAlike] = useState<{ id: string; name: string }[]>([]);
  const [refused, setRefused] = useState<BillProblem | null>(null);
  const shownOrgId = useShownOrg();
  const [isAdding, startAdding] = useTransition();

  const add = (sure: boolean) =>
    startAdding(async () => {
      const answer = await addBillSupplierAction({ says, sure, shownOrgId }).catch(() => ({
        error: "failed" as const,
      }));

      if ("id" in answer) onAdded(answer.id);
      else if ("alike" in answer) setAlike(answer.alike);
      else setRefused(answer.error);
    });
  const box = (field: keyof NewSupplier, label: string, most: number) => (
    <Field id={`new-supplier-${field}`} label={label}>
      <Input
        id={`new-supplier-${field}`}
        value={says[field]}
        maxLength={most}
        autoComplete="off"
        onChange={(event) => {
          setSays({ ...says, [field]: event.target.value });
          // Anything said of it was about what stood there.
          setAlike([]);
          setRefused(null);
        }}
      />
    </Field>
  );

  return (
    <form
      aria-label={t("another")}
      className="border-hairline-soft rounded-control flex flex-col gap-3 border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        add(false);
      }}
    >
      {box("name", t("name"), 200)}
      {box("legalName", t("legalName"), 200)}
      {box("taxNumber", t("tax"), 40)}
      {box("branch", t("branch"), 80)}
      {alike.length === 0 ? (
        <div className="flex gap-2">
          <Button type="submit" variant="outline" focusableWhenDisabled disabled={isAdding}>
            {t(isAdding ? "adding" : "add")}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      ) : (
        <>
          <ul className="flex flex-col items-start gap-2">
            {alike.map(({ id, name }) => (
              <li key={id}>
                <Button variant="outline" className="h-auto min-h-11 whitespace-normal lg:min-h-7" onClick={() => onAdded(id)}>
                  {t("use", { name })}
                </Button>
              </li>
            ))}
          </ul>
          <Question
            ask={t("alike")}
            confirm={t("sure")}
            pending={t("adding")}
            isPending={isAdding}
            keep={t("cancel")}
            onKeep={onCancel}
            onConfirm={() => add(true)}
            variant="outline"
          />
        </>
      )}
      {refused === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {explain(refused)}
        </p>
      )}
    </form>
  );
}
