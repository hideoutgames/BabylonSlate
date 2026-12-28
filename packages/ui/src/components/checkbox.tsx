"use client"

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"

import { cn } from "#lib/utils"
import { CheckIcon, MinusIcon } from "lucide-react"

function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer relative flex size-[calc(1rem*var(--density-scale,1))] shrink-0 items-center justify-center rounded-[5px] border border-[color-mix(in_oklch,var(--input),var(--foreground)_14%)] transition-colors outline-none group-data-[disabled=true]/field:opacity-[var(--label-disabled-control-opacity,50%)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 data-disabled:cursor-not-allowed data-disabled:opacity-[var(--label-disabled-control-opacity,50%)] aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary bg-control dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-[calc(0.875rem*var(--density-scale,1))]"
        render={(indicatorProps, state) => (
          <span {...indicatorProps}>
            {state.indeterminate ? <MinusIcon /> : <CheckIcon />}
          </span>
        )}
      />
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
