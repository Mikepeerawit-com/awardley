"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { PaperCompany, PaperPictures } from "@/lib/papers/paper";

/** What the form of every paper the company makes has alike, and the page beside it. */

/** The bands run to the edges, and the words stand in from them. */
export const inset = "flex min-w-0 flex-col gap-5 px-4 lg:px-12";

/** Whether its details are enough for a paper of it. */
export const isCompanyKnown = ({
  nameTh,
  nameEn,
  addressTh,
  addressEn,
  taxNumber,
}: PaperCompany) => (nameTh || nameEn) !== "" && (addressTh || addressEn) !== "" && taxNumber !== "";

/** What the company's own side of the page still lacks, and who can fill it in. */
export function CompanyMissing({
  company,
  mayFill,
  needsBranch = false,
}: {
  company: PaperCompany;
  mayFill: boolean;
  /** The paper cannot go without it. */
  needsBranch?: boolean;
}) {
  const t = useTranslations("quotation.company");

  if (isCompanyKnown(company) && (company.branch !== "" || !needsBranch)) return null;

  return (
    <p className="text-sm">
      {t("missing")}{" "}
      {mayFill ? (
        <Link
          href="/settings/papers"
          prefetch={false}
          className="text-signal-ink underline underline-offset-4"
        >
          {t("fill")}
        </Link>
      ) : (
        t("ask")
      )}
    </p>
  );
}

/** One box for the signature and the stamp. Whoever draws it starts it off, every time. */
export function SignBox({
  pictures,
  checked,
  onChange,
}: {
  pictures: PaperPictures<string>;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("quotation.sign");
  const kind =
    pictures.signature && pictures.stamp
      ? "both"
      : pictures.signature
        ? "signature"
        : pictures.stamp
          ? "stamp"
          : null;

  return kind === null ? (
    <p className="text-muted-foreground text-sm">
      {t("none")}{" "}
      <Link
        href="/settings/papers"
        prefetch={false}
        className="text-signal-ink underline underline-offset-4"
      >
        {t("add")}
      </Link>
    </p>
  ) : (
    <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="accent-primary size-5 lg:size-4"
      />
      {t(kind)}
    </label>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-7 grid-cols-[8rem_minmax(0,1fr)] items-baseline lg:block">
      <dt className="text-ink-faint text-xs">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** A press that is a form of its own, with what it does said under it. */
export function Press<P extends string>({
  action,
  named,
  help,
  working,
  explain,
  variant,
  children,
}: {
  action: (previous: { error?: P }, data: FormData) => Promise<{ error?: P }>;
  /** What the action is told by the form: which request, and which paper of it. */
  named?: Record<string, string>;
  help: string;
  /** What the button says until it is answered. */
  working: string;
  /** A refusal, in words. */
  explain: (problem: P) => string;
  variant: "outline" | "destructive";
  children: ReactNode;
}) {
  const [state, formAction, isPending] = useActionState<{ error?: P }, FormData>(action, {});

  return (
    <form action={formAction} className="flex flex-col items-start gap-1">
      {Object.entries(named ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" variant={variant} focusableWhenDisabled disabled={isPending}>
        {isPending ? working : children}
      </Button>
      <p className="text-muted-foreground text-sm">{help}</p>
      {state.error ? (
        <p role="alert" className="text-destructive text-sm">
          {explain(state.error)}
        </p>
      ) : null}
    </form>
  );
}
