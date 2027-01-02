"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/papers/form-parts";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PaperParty } from "@/lib/papers/paper";

/** What a paper says of a client, to type in. The form round it says which client, and saves. */
export function ClientFields({ client }: { client: PaperParty }) {
  const t = useTranslations("quotation.details");

  return (
    <>
      <Field id="client-name" label={t("name")}>
        <Input id="client-name" name="name" defaultValue={client.name} maxLength={200} />
      </Field>
      <Field id="client-address" label={t("address")}>
        <Textarea
          id="client-address"
          name="address"
          defaultValue={client.address}
          maxLength={500}
        />
      </Field>
      <div className="grid gap-3 lg:grid-cols-2">
        <Field id="client-tax" label={t("taxNumber")}>
          <Input id="client-tax" name="taxNumber" defaultValue={client.taxNumber} maxLength={40} />
        </Field>
        <Field id="client-branch" label={t("branch")}>
          <Input id="client-branch" name="branch" defaultValue={client.branch} maxLength={80} />
        </Field>
      </div>
    </>
  );
}
