"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";

import { saveSupplierAction } from "@/app/actions/suppliers";
import { announce } from "@/components/frame/announcer";
import {
  Panel,
  PanelBody,
  PanelFoot,
  panelMain,
  PanelNotice,
  PanelRefusal,
  usePanelClose,
} from "@/components/panel/panel";
import { Field } from "@/components/papers/form-parts";
import { ShownOrgField } from "@/components/shown-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useIsLive } from "@/components/ui/use-is-live";
import { useDay } from "@/components/use-day";
import { lostReply, type NoAnswer } from "@/lib/lost-reply";
import type { Supplier, SupplierAnswer, TypedSupplier } from "@/lib/suppliers/details";
import { chatSaid, chatTyped, phoneLink, type Chat } from "@/lib/suppliers/reach";

type Said = Omit<TypedSupplier, "chatIs" | "chatBefore">;
type Answer = SupplierAnswer | { status: NoAnswer } | null;

/** The most each box takes, which is what the database keeps. Two IDs fit in the one for both. */
const most: Record<keyof Said, number> = {
  name: 200,
  otherName: 200,
  sells: 300,
  contactPerson: 200,
  phone: 80,
  chat: 180,
  email: 200,
  goodToKnow: 2000,
  legalName: 200,
  address: 500,
  taxNumber: 40,
  branch: 80,
  country: 80,
};

/**
 * **Adding a supplier, and correcting one** (ADR-0050). The one form for both, wherever it is
 * opened: on the list, on the supplier's own page and on an order to them.
 *
 * Nothing typed goes: not with a refusal, and not when a colleague saves another correction
 * first. The boxes nobody touched then say what the colleague wrote, and beside one that both of
 * them changed stands what it is now, before this one is saved over it.
 */
export function SupplierForm(props: Asked) {
  // Begun again for another supplier: what was typed was about the one before.
  return <Boxes key={props.supplier?.id} {...props} />;
}

type Asked = {
  /** Null for a new one. */
  supplier: Supplier | null;
  /** Who corrected it last, for an Org Admin. */
  lastChange?: { name: string; on: string } | null;
  today: string;
  /** What a paper says of them stands behind More, and open for whoever came from an order. */
  openMore?: boolean;
};

function Boxes({ supplier, lastChange = null, today, openMore = false }: Asked) {
  const t = useTranslations("supplierDetails");
  const kinds = useTranslations("suppliers.kind");
  const offline = useTranslations("quotes.notSaved")("offline");
  const say = useDay(today);
  const close = usePanelClose();
  const isLive = useIsLive();
  const form = useRef<HTMLFormElement>(null);
  const [known, setKnown] = useState(supplier);
  const [theirs, setTheirs] = useState<Partial<Said>>({});
  const [chat, setChat] = useState(() => saidOf(supplier).chat);
  const defaults = saidOf(known);

  const [answer, post, isPending] = useActionState(
    async (_last: Answer, data: FormData): Promise<Answer> => {
      if (navigator.onLine === false) return { status: "offline" };

      try {
        const next = await saveSupplierAction(data);

        if (next.status === "saved") {
          announce(t("saved"));
          close();
        }

        return next;
      } catch (error) {
        return { status: lostReply(error) };
      }
    },
    null,
  );
  // Saved, and the panel is on its way out.
  const isBusy = isPending || answer?.status === "saved";

  // On a slow line the box is there before its scripts are, and what was typed in it told nobody.
  useEffect(() => {
    setChat(new FormData(form.current!).get("chat") as string);
  }, []);

  // A colleague has saved it since: what they wrote, in every box that nobody touched here.
  useEffect(() => {
    if (supplier === null || known === null || supplier.version === known.version) return;

    const before = saidOf(known);
    const now = saidOf(supplier);
    const both: Partial<Said> = {};

    for (const name of Object.keys(most) as (keyof Said)[]) {
      const box = form.current?.elements.namedItem(name);

      if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement)) continue;
      if (now[name] === before[name] || box.value === now[name]) continue;
      if (box.value === before[name]) box.value = now[name];
      else both[name] = now[name];
    }

    // What the boxes hold is read from them, so it is known only after they are drawn.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKnown(supplier);
    setTheirs(both);
    setChat(new FormData(form.current!).get("chat") as string);
  }, [supplier, known]);

  function save(isSure: boolean) {
    if (isBusy || form.current === null) return;

    const data = new FormData(form.current);

    data.set("sure", String(isSure));
    startTransition(() => post(data));
  }

  const box = (name: Exclude<keyof Said, "goodToKnow" | "address">, more: ComponentProps<"input"> = {}) => (
    <Field id={`supplier-${name}`} label={t(name)}>
      <Input
        id={`supplier-${name}`}
        name={name}
        defaultValue={defaults[name]}
        maxLength={most[name]}
        autoComplete="off"
        {...more}
      />
      <Theirs value={theirs[name]} />
    </Field>
  );
  const area = (name: "goodToKnow" | "address", rows: number) => (
    <Field id={`supplier-${name}`} label={t(name)}>
      <Textarea
        id={`supplier-${name}`}
        name={name}
        rows={rows}
        defaultValue={defaults[name]}
        maxLength={most[name]}
      />
      <Theirs value={theirs[name]} />
    </Field>
  );

  return (
    <Panel title={t(supplier === null ? "addTitle" : "editTitle")}>
      <form
        ref={form}
        noValidate
        aria-label={t(supplier === null ? "addTitle" : "editTitle")}
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save(false);
        }}
      >
        <ShownOrgField />
        <input type="hidden" name="knownId" value={known?.id ?? ""} />
        <input type="hidden" name="knownVersion" value={known?.version ?? ""} />
        <input type="hidden" name="knownLineId" value={known?.lineId ?? ""} />
        <input type="hidden" name="knownWechatId" value={known?.wechatId ?? ""} />
        <PanelBody>
          <div className="flex flex-col gap-5 pb-4 lg:gap-4 lg:pb-2">
            {box("name", {
              "aria-invalid": answer?.status === "name_missing" || undefined,
              ...{ "data-first": true },
            })}
            <div className={pair}>
              {box("otherName")}
              {box("sells")}
              {box("contactPerson")}
              <div>
                {box("phone", { inputMode: "tel" })}
                {defaults.phone !== "" && phoneLink(defaults.phone) === undefined ? (
                  <p className="text-muted-foreground mt-1.5 text-sm">{t("asTyped")}</p>
                ) : null}
              </div>
              <div>
                {box("chat", {
                  autoCapitalize: "none",
                  "aria-invalid": answer?.status === "which_chat" || undefined,
                  onChange: (event) => setChat(event.target.value),
                })}
                {chatTyped(chat, null, known ?? undefined) === null ? <WhichChat kinds={kinds} /> : null}
              </div>
              {box("email", { inputMode: "email", autoCapitalize: "none" })}
            </div>
            {area("goodToKnow", 2)}
            <details open={openMore} className="group/more">
              <summary className="text-muted-foreground hover:text-foreground rounded-control flex min-h-11 cursor-pointer list-none items-start gap-2 text-sm font-medium lg:min-h-8 lg:items-center [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  aria-hidden
                  className="text-icon size-4 shrink-0 -rotate-90 group-open/more:rotate-0 max-lg:mt-3.5"
                />
                <span className="min-w-0 max-lg:py-2.5 lg:flex lg:items-baseline lg:gap-2">
                  {t("more")}
                  <span className="text-ink-faint block min-w-0 text-[13px] font-normal group-open/more:hidden">
                    {t("moreHint")}
                  </span>
                </span>
              </summary>
              <div className="flex flex-col gap-5 pt-2 pb-1 lg:gap-4">
                {box("legalName")}
                {area("address", 2)}
                <div className={pair}>
                  {box("taxNumber")}
                  {box("branch")}
                  {box("country")}
                </div>
              </div>
            </details>
            <p className="text-muted-foreground text-sm">{t("help")}</p>
            {lastChange === null ? null : (
              <p className="text-ink-faint text-sm wrap-anywhere">
                {t("changedBy", { name: lastChange.name, day: say(lastChange.on) })}
              </p>
            )}
          </div>
          {isPending || answer === null || answer.status === "saved" ? null : answer.status === "already" ? (
            <PanelRefusal>
              {t.rich("already", {
                name: answer.name,
                supplier: (name) => <SupplierLink id={answer.id}>{name}</SupplierLink>,
              })}
            </PanelRefusal>
          ) : answer.status === "alike" ? (
            <div className="mt-auto flex flex-col items-start gap-2 pt-4 lg:pt-3">
              <PanelNotice className="font-medium">{t("alike")}</PanelNotice>
              <ul className="text-sm">
                {answer.suppliers.map(({ id, name }) => (
                  <li key={id}>
                    <SupplierLink id={id}>{name}</SupplierLink>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="outline" onClick={() => save(true)}>
                {t(supplier === null ? "another" : "keepAnother")}
              </Button>
            </div>
          ) : (
            // Said again, and brought into sight, once a colleague's words stand in the form.
            <PanelRefusal key={known?.version}>
              {answer.status === "offline" ? offline : t(`problem.${answer.status}`)}
            </PanelRefusal>
          )}
        </PanelBody>
        <PanelFoot>
          <Button
            type="submit"
            className={panelMain}
            focusableWhenDisabled={isLive}
            disabled={!isLive || isBusy}
          >
            {t(isBusy ? "saving" : "save")}
          </Button>
        </PanelFoot>
      </form>
    </Panel>
  );
}

const pair = "grid gap-5 lg:grid-cols-2 lg:gap-x-4 lg:gap-y-4 [&>*]:min-w-0";

/** Which of the two an ID is, where no word in the box says so. Neither is chosen for anybody. */
function WhichChat({ kinds }: { kinds: ReturnType<typeof useTranslations<"suppliers.kind">> }) {
  const t = useTranslations("supplierDetails");

  return (
    <fieldset className="mt-1.5 text-sm">
      <legend className="float-left mr-3 flex min-h-11 items-center lg:min-h-7">{t("whichChat")}</legend>
      <div className="flex flex-wrap gap-x-4">
        {(["line", "wechat"] satisfies Chat[]).map((chat) => (
          <label key={chat} className="flex min-h-11 items-center gap-2 lg:min-h-7">
            <input type="radio" name="chatIs" value={chat} className="accent-primary size-5 lg:size-4" />
            {kinds(chat)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a colleague wrote in a box that was changed here too. */
function Theirs({ value }: { value: string | undefined }) {
  const t = useTranslations("supplierDetails");

  return value === undefined ? null : (
    <p className="text-sm wrap-anywhere whitespace-pre-line">
      {value === "" ? t("theirsEmpty") : t("theirs", { value })}
    </p>
  );
}

function SupplierLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link
      href={`/suppliers/${id}`}
      prefetch={false}
      className="text-foreground inline-flex min-h-11 items-center underline underline-offset-4 lg:min-h-7"
    >
      {children}
    </Link>
  );
}

/** What is kept, as the boxes say it. */
function saidOf(supplier: Supplier | null): Said {
  const of = (name: Exclude<keyof Said, "chat">) =>
    // A box says every new line in one way, however it was sent.
    (supplier?.[name] ?? "").replace(/\r\n?/g, "\n");

  return {
    name: of("name"),
    otherName: of("otherName"),
    sells: of("sells"),
    contactPerson: of("contactPerson"),
    phone: of("phone"),
    chat: supplier === null ? "" : chatSaid(supplier),
    email: of("email"),
    goodToKnow: of("goodToKnow"),
    legalName: of("legalName"),
    address: of("address"),
    taxNumber: of("taxNumber"),
    branch: of("branch"),
    country: of("country"),
  };
}
