"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { keepPaperPictureAction, signPaperPictureAction } from "@/app/actions/paper-pictures";
import { setCompanyDetailsAction, type CompanyDetailsState } from "@/app/actions/papers";
import { useSettingsAction } from "@/components/admin/use-settings-action";
import { SettingsHead, Way, Ways } from "@/components/settings/settings-parts";
import { ShownOrgField, useShownOrg, useTyped } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { TypedCompany } from "@/lib/papers/company-details";
import type { PaperPictures } from "@/lib/papers/paper";
import {
  papersBucket,
  paperPictureType,
  pictureTypes,
  type PictureKind,
  type PictureProblem,
} from "@/lib/papers/picture";
import { createStorageClient } from "@/lib/supabase/storage-client";

const initialState: CompanyDetailsState = {};

/** `details` is null for a member, who has a signature here and nothing else. */
export function PapersForm({
  company,
  details,
  pictures,
}: {
  company: string;
  details: TypedCompany | null;
  pictures: PaperPictures<string>;
}) {
  const t = useTranslations("papers");

  return (
    <>
      <SettingsHead title={t(details ? "title" : "picture.signature")} company={company}>
        {details ? <p className="text-muted-foreground">{t("description")}</p> : null}
      </SettingsHead>
      <Ways wide>
        {details ? (
          <Way title={t("details")}>
            <Details details={details} />
          </Way>
        ) : null}
        <div>
          {details ? (
            <>
              <Picture kind="logo" address={pictures.logo} />
              <Picture kind="stamp" address={pictures.stamp} />
            </>
          ) : null}
          <Picture kind="signature" address={pictures.signature} />
        </div>
      </Ways>
    </>
  );
}

const fields = [
  { name: "nameTh", long: false, most: 200 },
  { name: "nameEn", long: false, most: 200 },
  { name: "addressTh", long: true, most: 500 },
  { name: "addressEn", long: true, most: 500 },
  { name: "taxNumber", long: false, most: 40 },
  { name: "branch", long: false, most: 80 },
  { name: "bankTh", long: true, most: 500 },
  { name: "bankEn", long: true, most: 500 },
] as const;

function Details({ details }: { details: TypedCompany }) {
  const t = useTranslations("papers");
  // What the boxes began with, or what was saved from them since, also where a later answer is lost.
  // The page may be read again under them, after a picture was added, and then has what somebody else
  // saved meanwhile, which the boxes do not.
  const [begun, setBegun] = useState(details);
  const { state, formAction, problem, isPending, form } = useSettingsAction(
    async (previous: CompanyDetailsState, data: FormData) => {
      data.set("known", JSON.stringify(begun));

      const answer = await setCompanyDetailsAction(previous, data);

      if (answer.known) setBegun(answer.known);

      return answer;
    },
    initialState,
  );
  const { keep, typed } = useTyped(state.status);

  return (
    <form action={formAction} onSubmit={keep} ref={form} className="mt-1 flex flex-col gap-3">
      <ShownOrgField />
      {fields.map(({ name, long, most }) => {
        const Box = long ? Textarea : Input;

        return (
          <div key={name} className="flex flex-col gap-1.5">
            <Label htmlFor={name}>{t(name)}</Label>
            <Box
              id={name}
              name={name}
              maxLength={most}
              autoComplete="off"
              defaultValue={typed(name, begun[name])}
            />
          </div>
        );
      })}
      <Button type="submit" className="self-start" disabled={isPending}>
        {t(isPending ? "saving" : "save")}
      </Button>
      {problem ? (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      ) : state.status ? (
        <p
          role="status"
          className={state.status === "saved" ? "text-muted-foreground" : "text-destructive"}
        >
          {t(`status.${state.status}`)}
        </p>
      ) : null}
    </form>
  );
}

/** Sign, upload straight to Storage, record: `useFileUpload`'s three steps, for one picture. */
function Picture({ kind, address }: { kind: PictureKind; address: string | null }) {
  const t = useTranslations("papers");
  const shownOrgId = useShownOrg();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<PictureProblem | "uploading" | "added" | null>(null);

  async function send(file: File): Promise<PictureProblem | "added"> {
    const pending = { type: file.type, byteSize: file.size };
    const type = paperPictureType(pending);

    if (!type.ok) return type.reason;

    const signed = await signPaperPictureAction({ kind, file: pending, shownOrgId });

    if (!signed.ok) return signed.reason;

    // Under a name of ours, so that Storage never hears the person's.
    const body = new File([file], `picture.${type.extension}`, {
      type: file.type,
    });
    const { error } = await createStorageClient()
      .storage.from(papersBucket)
      .uploadToSignedUrl(signed.storagePath, signed.token, body);

    if (error) return "failed";

    const kept = await keepPaperPictureAction({
      kind,
      storagePath: signed.storagePath,
      shownOrgId,
    });

    return kept.ok ? "added" : kept.reason;
  }

  return (
    <Way title={t(`picture.${kind}`)}>
      <p className="text-muted-foreground">{t(`pictureHelp.${kind}`)}</p>
      {address ? (
        // A signed address, good for the hour, and white under it as on paper.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={address}
          alt={t(`picture.${kind}`)}
          className="border-hairline-soft my-1 h-24 w-fit max-w-full border bg-white object-contain p-2"
        />
      ) : (
        <p>{t("none")}</p>
      )}
      <input
        ref={input}
        type="file"
        accept={pictureTypes}
        aria-label={t(`picture.${kind}`)}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];

          event.target.value = "";

          if (!file || state === "uploading") return;

          setState("uploading");
          send(file).then(setState, () => setState("failed"));
        }}
      />
      <Button
        variant="outline"
        className="self-start"
        aria-label={`${t(address ? "replace" : "choose")}: ${t(`picture.${kind}`)}`}
        focusableWhenDisabled
        disabled={state === "uploading"}
        onClick={() => input.current?.click()}
      >
        {t(state === "uploading" ? "uploading" : address ? "replace" : "choose")}
      </Button>
      {state === null || state === "uploading" ? null : state === "added" ? (
        <p role="status" className="text-muted-foreground">
          {t("added")}
        </p>
      ) : (
        <p role="alert" className="text-destructive text-xs">
          {t(`problem.${state}`)}
        </p>
      )}
    </Way>
  );
}
