"use client"

import * as React from "react"
import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { type VariantProps } from "class-variance-authority"

import { cn } from "#lib/utils"
import { toggleVariants } from "#components/toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }
>({
  size: "default",
  variant: "default",
  spacing: 2,
  orientation: "horizontal",
})

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 2,
  orientation = "horizontal",
  children,
  ...props
}: ToggleGroupPrimitive.Props &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      orientation={orientation}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] rounded-md data-vertical:flex-col data-vertical:items-stretch",
        // Segmented (outline, no spacing): one filled track; the pressed segment is a raised chip inside it.
        "data-[spacing=0]:data-[variant=outline]:bg-control data-[spacing=0]:data-[variant=outline]:ring-1 data-[spacing=0]:data-[variant=outline]:ring-input data-[spacing=0]:data-[variant=outline]:ring-inset",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider
        value={{ variant, size, spacing, orientation }}
      >
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        "shrink-0 group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 focus:z-10 focus-visible:z-10 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pr-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:pl-1.5 group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-l-md group-data-vertical/toggle-group:data-[spacing=0]:first:rounded-t-md group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-r-md group-data-vertical/toggle-group:data-[spacing=0]:last:rounded-b-md",
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        // The chip is drawn inside the segment, so a segment keeps its full height as its hit area.
        "data-[spacing=0]:data-[variant=outline]:relative data-[spacing=0]:data-[variant=outline]:isolate data-[spacing=0]:data-[variant=outline]:border-transparent data-[spacing=0]:data-[variant=outline]:bg-transparent data-[spacing=0]:data-[variant=outline]:text-muted-foreground data-[spacing=0]:data-[variant=outline]:hover:text-foreground data-[spacing=0]:data-[variant=outline]:aria-pressed:text-foreground data-[spacing=0]:data-[variant=outline]:before:absolute data-[spacing=0]:data-[variant=outline]:before:inset-[2px] data-[spacing=0]:data-[variant=outline]:before:-z-10 data-[spacing=0]:data-[variant=outline]:before:rounded-[5px] data-[spacing=0]:data-[variant=outline]:aria-pressed:before:bg-secondary",
        className
      )}
      {...props}
    >
      {children}
    </TogglePrimitive>
  )
}

export { ToggleGroup, ToggleGroupItem }
