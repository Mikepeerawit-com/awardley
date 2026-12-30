import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The platform's own `<select>`, styled to sit beside `Input`.
 *
 * Deliberately not shadcn's `Select`, which is a listbox built out of divs. On a phone
 * the native control opens the OS picker — one thumb, no scroll trapping — and inside
 * the WeCom webview, where every reminder link lands, that is the control most likely
 * to behave. The name keeps the file out of the way of a future `shadcn add select`.
 */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "select-arrow appearance-none pr-8 lg:pr-8 h-11 w-full min-w-0 rounded-control border border-input bg-[var(--field-ground)] pl-3 py-1 text-base transition-colors focus-visible:border-ring focus-visible:outline-offset-0 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-field disabled:text-ink-faint aria-invalid:border-destructive lg:pl-2.5 lg:h-8",
        className
      )}
      {...props}
    />
  )
}

export { NativeSelect }
