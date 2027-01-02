"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { saveClientDetailsAction, type ClientDetailsState } from "@/app/actions/papers";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { PaperParty } from "@/lib/papers/paper";
import type { KnownClient } from "@/lib/quotation/save";

const initialState: ClientDetailsState = {};

/** Who the quotation is to. What is typed here is kept for the company, under the client's name. */
export function QuotationClient({
  tenderId,
  client,
  known,
  fixed,
}: {
  tenderId: string;
  client: PaperParty;
  /** Whose details these are and as of when, which a change is held to. */
  known: KnownClient;
  /** On a sent quotation, which keeps the words it was sent with. */
  fixed: boolean;
}) {
  const t = useTranslations("quotation");
  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState<ClientDetailsState["status"]>();
  const under = [
    client.branch,
    client.address,
    client.taxNumber && t("taxNumber", { number: client.taxNumber }),
  ].filter(Boolean);

  return (
    <section aria-labelledby="quotation-client">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="quotation-client" className="text-ink-faint text-xs">
          {t("client")}
        </h2>
        {fixed ? null : (
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => {
              setIsOpen(!isOpen);
              setStatus(undefined);
            }}
            className="-my-3 flex min-h-11 min-w-11 items-center justify-end underline underline-offset-4 lg:my-0 lg:min-h-6"
          >
            {t("change")}
          </button>
        )}
      </div>
      <p className="font-medium">{client.name}</p>
      {under.length === 0 ? null : (
        <p className="text-muted-foreground text-sm whitespace-pre-line">{under.join(" · ")}</p>
      )}
      {isOpen ? (
        <div className="mt-3 flex flex-col gap-3">
          <ClientDetailsForm
            // Begun again for another client, or other details: what was typed was about the first.
            key={JSON.stringify(known)}
            tenderId={tenderId}
            client={client}
            known={known}
            onAnswer={(next) => {
              setStatus(next);
              if (next === "saved") setIsOpen(false);
            }}
          />
          {status && status !== "saved" ? (
            <p role="alert" className="text-destructive text-sm">
              {t(`problem.${status}`)}
            </p>
          ) : null}
        </div>
      ) : status === "saved" ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("details.saved")}
        </p>
      ) : null}
    </section>
  );
}

/** There only while it is open, so that `useSettingsAction` has its form from the start. */
function ClientDetailsForm({
  tenderId,
  client,
  known,
  onAnswer,
}: {
  tenderId: string;
  client: PaperParty;
  known: KnownClient;
  /** Said by who stays: a refusal can have this begun again, with what had changed. */
  onAnswer: (status: ClientDetailsState["status"]) => void;
}) {
  const t = useTranslations("quotation");
  const { formAction, problem, isPending, form } = useSettingsAction(
    async (previous: ClientDetailsState, data: FormData) => {
      onAnswer(undefined);

      const answer = await saveClientDetailsAction(previous, data);

      onAnswer(answer.status);

      return answer;
    },
    initialState,
  );

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="knownName" value={known.name} />
      <input type="hidden" name="knownId" value={known.id ?? ""} />
      <input type="hidden" name="knownVersion" value={known.version ?? ""} />
      <p className="text-muted-foreground text-sm">{t("details.help")}</p>
      <Labelled id="client-name" label={t("details.name")}>
        <Input id="client-name" name="name" defaultValue={client.name} maxLength={200} />
      </Labelled>
      <Labelled id="client-address" label={t("details.address")}>
        <Textarea
          id="client-address"
          name="address"
          defaultValue={client.address}
          maxLength={500}
        />
      </Labelled>
      <div className="grid gap-3 lg:grid-cols-2">
        <Labelled id="client-tax" label={t("details.taxNumber")}>
          <Input
            id="client-tax"
            name="taxNumber"
            defaultValue={client.taxNumber}
            maxLength={40}
          />
        </Labelled>
        <Labelled id="client-branch" label={t("details.branch")}>
          <Input
            id="client-branch"
            name="branch"
            defaultValue={client.branch}
            maxLength={80}
          />
        </Labelled>
      </div>
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        focusableWhenDisabled
        disabled={isPending}
      >
        {t(isPending ? "details.saving" : "details.save")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function Labelled({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
