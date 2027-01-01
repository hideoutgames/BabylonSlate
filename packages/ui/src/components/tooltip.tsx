import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"

import { markTooltipEscape } from "#lib/tooltip-escape"
import { cn } from "#lib/utils"

function TooltipProvider({
  delay = 0,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  )
}

/**
 * Local change: the mouse goes through an open tooltip, which closes as the mouse leaves its trigger, and so does a
 * press: one that opens over its label, or over a node or pin of a zoomed-out graph, never keeps it from being dragged.
 */
function Tooltip({ onOpenChange, ...props }: TooltipPrimitive.Root.Props) {
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // The press goes on up the page, marked so listeners can tell the tooltip took nothing.
        if (!open && details.reason === "escape-key") {
          details.allowPropagation()
          markTooltipEscape(details.event)
        }
        onOpenChange?.(open, details)
      }}
      {...props}
    />
  )
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  anchor,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "anchor" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            // The editor's popover surface, like its menus: bordered, no arrow, a short fade.
            "z-50 inline-flex w-fit max-w-xs items-center gap-2.5 rounded-md border border-input bg-popover px-2 py-1 text-xs leading-snug text-popover-foreground shadow-(--popup-shadow) has-data-[slot=kbd]:pr-1 data-open:animate-in data-open:fade-in-0 data-open:duration-75 data-closed:animate-out data-closed:fade-out-0 data-closed:duration-75",
            className
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
