import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * **A button is as tall as what presses it** (ADR-0045): 44px under a thumb and 28px under
 * a pointer, stated here once so that no call site has to ask for either. `lg` is the one
 * button of a form that stands on its own page.
 *
 * There is one filled button on a screen, the thing it is for. Everything else is a key
 * (`outline`) or words alone (`ghost`), and what removes something is a key in the colour
 * of what was refused.
 *
 * The focus ring is `globals.css`'s, for this control as for every other.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-control border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:text-ink-faint aria-disabled:text-ink-faint aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary bg-clip-border text-primary-foreground shadow-key hover:bg-primary-hover disabled:bg-field disabled:shadow-none aria-disabled:bg-field aria-disabled:shadow-none",
        outline:
          "border-key-line bg-key shadow-key hover:bg-muted aria-expanded:bg-muted disabled:bg-field disabled:shadow-none aria-disabled:bg-field aria-disabled:shadow-none",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        ghost:
          "text-muted-foreground hover:bg-hover hover:text-foreground aria-expanded:bg-selected aria-expanded:text-foreground",
        destructive:
          "border-key-line bg-key text-destructive shadow-key hover:bg-muted disabled:bg-field disabled:shadow-none aria-disabled:bg-field aria-disabled:shadow-none",
        link: "text-signal-ink underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 gap-1.5 px-4 lg:h-7 lg:px-3",
        sm: "h-11 gap-1 px-3 lg:h-6 lg:px-2 lg:text-xs",
        lg: "h-12 gap-1.5 px-4 text-base lg:h-8 lg:px-3",
        icon: "size-11 lg:size-7 [&_svg:not([class*='size-'])]:size-5 lg:[&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
