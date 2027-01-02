import type { ReactNode } from "react";

import { Measure } from "@/components/ui/screen-body";

/**
 * The top of one of these pages: its name, whose it is, and what is so today. Everything
 * under it changes that, and stands below a line ({@link Ways}).
 */
export function SettingsHead({
  title,
  company,
  children,
}: {
  title: string;
  company: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 px-4 pt-4 pb-5 lg:pr-5 lg:pl-12 lg:pt-5">
      <div>
        <h1 className="type-display break-words">{title}</h1>
        <p className="text-muted-foreground break-words">{company}</p>
      </div>
      {children ? <Measure className="flex flex-col gap-4">{children}</Measure> : null}
    </header>
  );
}

/** A column on a computer, a label beside its value on a phone. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-7 grid-cols-[10.5rem_minmax(0,1fr)] items-center lg:block">
      <dt className="text-ink-faint text-xs">{label}</dt>
      <dd className="break-words tabular-nums lg:mt-1">{children}</dd>
    </div>
  );
}

/** Give a pasted address or a paragraph the wider first column. */
export function Ways({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const columns = wide
    ? "lg:grid-cols-[minmax(0,520px)_minmax(0,340px)]"
    : "lg:grid-cols-[repeat(2,minmax(0,340px))]";

  return (
    <div className={`border-hairline-soft grid border-t px-4 pt-1 lg:gap-x-12 lg:gap-y-5 lg:pt-5 lg:pr-5 lg:pl-12 ${columns}`}>
      {children}
    </div>
  );
}

export function Way({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-hairline-soft flex min-w-0 flex-col gap-1 border-t py-4 first:border-t-0 lg:border-t-0 lg:py-0">
      <h2 className="text-ink-faint text-xs">{title}</h2>
      {children}
    </section>
  );
}
