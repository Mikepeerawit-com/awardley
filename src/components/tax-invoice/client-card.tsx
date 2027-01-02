"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  saveInvoiceClientAction,
  type InvoiceClientState,
} from "@/app/actions/tax-invoices";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { ClientFields } from "@/components/papers/client-fields";
import { Field } from "@/components/papers/form-parts";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { InvoiceClient } from "@/lib/invoices/po-form";
import type { PaperParty } from "@/lib/papers/paper";

import { wordKey } from "./invoice-parts";

/** Who the PO is from: one of the saved clients, or a new one at the end of them. */
export function ClientPicker({
  clients,
  chosen,
  isFound,
  isFixed,
  isWrong,
  onChoose,
}: {
  clients: InvoiceClient[];
  chosen: string;
  /** Nobody chose it: its name stands in the file. It is shown in full, to be agreed with. */
  isFound: boolean;
  isFixed: boolean;
  isWrong: boolean;
  onChoose: (id: string) => void;
}) {
  const t = useTranslations("taxInvoices.po");
  /** Who was chosen before a new one was begun, to go back to. Null while none is. */
  const [before, setBefore] = useState<string | null>(null);
  const isAdding = before !== null;
  const [isChanging, setIsChanging] = useState(false);
  const client = clients.find(({ id }) => id === chosen);

  if (isFound && client && !isChanging) {
    return (
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-ink-faint text-xs">{t("client")}</p>
          <button
            type="button"
            className={`${wordKey} justify-end`}
            onClick={() => setIsChanging(true)}
          >
            {t("change")}
          </button>
        </div>
        <p>
          <b className="font-semibold">{client.name}</b>
          {client.branch ? ` (${client.branch})` : null}
        </p>
        <ClientUnder client={client} />
        <p className="text-muted-foreground mt-1 text-sm">{t("foundClient")}</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field id="po-client" label={t("client")}>
        <NativeSelect
          id="po-client"
          value={isAdding ? another : chosen}
          disabled={isFixed}
          aria-invalid={(isWrong && chosen === "") || undefined}
          onChange={({ target: { value } }) => {
            // Until the new one is saved the PO is nobody's, and cannot be saved for the last one.
            setBefore(value === another ? chosen : null);
            onChoose(value === another ? "" : value);
          }}
        >
          <option value="" disabled>
            {t("chooseClient")}
          </option>
          {clients.map(({ id, name, branch }) => (
            <option key={id} value={id}>
              {branch ? `${name} (${branch})` : name}
            </option>
          ))}
          <option value={another}>{t("newClient")}</option>
        </NativeSelect>
        {client && !isAdding ? <ClientUnder client={client} /> : null}
      </Field>
      {isAdding ? (
        <InvoiceClientForm
          client={null}
          onSaved={(id) => {
            setBefore(null);
            onChoose(id);
          }}
          onCancel={() => {
            setBefore(null);
            onChoose(before);
          }}
        />
      ) : null}
    </div>
  );
}

/** The last one in the list, which is no client. */
const another = "another";

/** What a paper says under the client's name. */
function ClientUnder({ client }: { client: PaperParty }) {
  const t = useTranslations("taxInvoices.clientForm");
  const { address, taxNumber } = client;

  return address === "" && taxNumber === "" ? null : (
    <p className="text-muted-foreground text-sm whitespace-pre-line">
      {address}
      {address !== "" && taxNumber !== "" ? " · " : null}
      {taxNumber === "" ? null : (
        <span className="inline-block">{t("taxNumber", { number: taxNumber })}</span>
      )}
    </p>
  );
}

/** A new client, or what a paper says of one that is saved: the quotation's own boxes. */
export function InvoiceClientForm({
  client,
  onSaved,
  onCancel,
}: {
  client: InvoiceClient | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("taxInvoices");
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    async (previous: InvoiceClientState, data: FormData) => {
      const answer = await saveInvoiceClientAction(previous, data);

      if (answer.saved !== undefined) onSaved(answer.saved);

      return answer;
    },
    {} as InvoiceClientState,
  );
  const refused =
    problem ?? (state.status && state.status !== "saved" ? t(`problem.${state.status}`) : null);

  return (
    <form
      // Begun again for another client, or other details: what was typed was about the first.
      key={`${client?.id}-${client?.version}`}
      ref={form}
      action={formAction}
      aria-label={t(client ? "clientForm.change" : "clientForm.new")}
      className="border-hairline-soft rounded-control flex flex-col gap-3 border p-4"
    >
      <ShownOrgField />
      <input type="hidden" name="knownId" value={client?.id ?? ""} />
      <input type="hidden" name="knownVersion" value={client?.version ?? ""} />
      <p className="text-muted-foreground text-sm">{t("clientForm.help")}</p>
      <ClientFields client={client ?? nobody} />
      <label className="flex min-h-11 w-fit items-center gap-3 lg:min-h-7">
        <input
          type="checkbox"
          name="isNotVatRegistered"
          defaultChecked={client !== null && !client.isVatRegistered}
          className="accent-primary size-5 lg:size-4"
        />
        {t("clientForm.notVatRegistered")}
      </label>
      <Field id="client-days" label={t("clientForm.days")}>
        <Input
          id="client-days"
          name="paymentDays"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          defaultValue={client?.paymentDays ?? ""}
          className="lg:max-w-32"
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={isPending}>
          {t(isPending ? "clientForm.saving" : "clientForm.save")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("clientForm.cancel")}
        </Button>
      </div>
      {refused ? (
        <p role="alert" className="text-destructive text-sm">
          {refused}
        </p>
      ) : null}
    </form>
  );
}

const nobody: PaperParty = { name: "", address: "", taxNumber: "", branch: "" };
