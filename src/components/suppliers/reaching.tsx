"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { waysOf, type Reach, type Way } from "@/lib/suppliers/reach";

/**
 * The ways to a supplier, and only those there are. A computer shows what each one is, and a
 * phone has a button for it, and what the button cannot do: an extension, or a second number.
 * WeChat has no address that opens somebody, so its ID is copied and
 * that is said.
 */
export function Reaching({
  reach,
  contact,
  children,
}: {
  reach: Reach;
  /** Who it is, before the ways to them. */
  contact: ReactNode;
  /** What else there is to know at a glance, after them. */
  children: ReactNode;
}) {
  const t = useTranslations("suppliers");
  const [copied, setCopied] = useState<{ id: string; worked: boolean } | null>(null);
  const ways = waysOf(reach);
  // Opened with one press, in the order a phone has them.
  const pressed = (["phone", "line", "wechat", "email"] as const).flatMap(
    (kind) => ways.find((way) => way.kind === kind && (kind === "wechat" || way.href)) ?? [],
  );

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopied({ id, worked: true });
    } catch {
      setCopied({ id, worked: false });
    }
  }

  const shown = (way: Way) =>
    way.kind === "wechat" ? (
      <button
        type="button"
        onClick={() => copy(way.text)}
        aria-label={t("copy", { id: way.text })}
        className={opens}
      >
        {way.text}
      </button>
    ) : way.href ? (
      <a href={way.href} {...elsewhere(way)} className={opens}>
        {way.text}
      </a>
    ) : (
      way.text
    );

  return (
    <div className="flex flex-col gap-4">
      {pressed.length === 0 ? null : (
        <div className="grid auto-cols-fr grid-flow-col gap-3 lg:hidden">
          {pressed.map((way) => {
            const name = way.kind === "phone" ? t("call") : t(`kind.${way.kind}`);

            return way.kind === "wechat" ? (
              <Button
                key={way.kind}
                type="button"
                variant="outline"
                className="px-1"
                aria-label={t("copy", { id: way.text })}
                onClick={() => copy(way.text)}
              >
                {name}
              </Button>
            ) : (
              <Button
                key={way.kind}
                variant="outline"
                nativeButton={false}
                className="px-1"
                render={<a href={way.href} {...elsewhere(way)} aria-label={`${name}: ${way.text}`} />}
              >
                {name}
              </Button>
            );
          })}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 lg:flex lg:flex-wrap lg:gap-x-9">
        {contact}
        {ways.map((way) => (
          <Said
            key={way.kind}
            name={t(`kind.${way.kind}`)}
            // A phone has the button for it, unless that leaves something unsaid.
            className={pressed.includes(way) && saysAll(way) ? "max-lg:hidden" : "max-lg:col-span-2"}
          >
            {shown(way)}
          </Said>
        ))}
        {children}
      </dl>
      <p role="status" className="text-muted-foreground text-sm wrap-anywhere empty:hidden">
        {copied === null ? null : t(copied.worked ? "copied" : "notCopied", { id: copied.id })}
      </p>
    </div>
  );
}

/** Whether the button for it does all that was typed. A call rings one number, and no extension. */
function saysAll({ kind, text, href = "" }: Way): boolean {
  return kind !== "phone" || digits(text) === digits(href);
}

const digits = (text: string) => text.replace(/\D/g, "");

/** One thing that is known, under its name. */
export function Said({
  name,
  className,
  children,
}: {
  name: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="text-ink-faint text-xs">{name}</dt>
      <dd className="wrap-anywhere whitespace-pre-line">{children}</dd>
    </div>
  );
}

const opens = "decoration-hairline hover:decoration-current underline underline-offset-4";

/** LINE's page opens beside this one, and a call or an email leaves it where it is. */
function elsewhere({ kind }: Way) {
  return kind === "line" ? { target: "_blank", rel: "noreferrer" } : {};
}
