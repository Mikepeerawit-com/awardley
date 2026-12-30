import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content min-h-20 w-full rounded-control border border-input bg-[var(--field-ground)] px-3 py-2.5 text-base transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-offset-0 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-field disabled:text-ink-faint aria-invalid:border-destructive lg:px-2.5 lg:min-h-16 lg:py-1.5",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
