import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"

import { cn } from "#lib/utils"
import { Button } from "#components/button"
import { DialogNesting, DialogShield } from "#components/dialog-nesting"
import { XIcon } from "lucide-react"

// Local change: see dialog.tsx. Modal sheets are marked aria-modal; nonmodal
// tools such as the Play console stay unmarked so editor shortcuts keep working.
const SheetModalContext = React.createContext(true)

function Sheet({ modal = true, ...props }: SheetPrimitive.Root.Props) {
  return (
    <SheetModalContext.Provider value={modal === true}>
      <DialogNesting>
        <SheetPrimitive.Root data-slot="sheet" modal={modal} {...props} />
      </DialogNesting>
    </SheetModalContext.Provider>
  )
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-background/60 transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

/**
 * Side panel frame plus scrolling body. `className`, `style`, `ref` and data
 * props size and position the fixed frame, which also holds the pinned close
 * button; `bodyClassName` sets the content layout (gap, padding, flex).
 * Local change: the frame clips (`overflow-clip`) so a focus or
 * scroll-into-view inside the body can never scroll the frame itself, as
 * DialogContent does.
 */
function SheetContent({
  className,
  bodyClassName,
  children,
  side = "right",
  showCloseButton = true,
  showOverlay = true,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
  /** Disable the backdrop for nonmodal tools over an interactive view. */
  showOverlay?: boolean
  /** Layout classes for the scrolling body that receives `children`. */
  bodyClassName?: string
}) {
  const modal = React.useContext(SheetModalContext)
  return (
    <SheetPortal>
      {showOverlay && (
        <DialogShield>
          <SheetOverlay />
        </DialogShield>
      )}
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        aria-modal={modal ? true : undefined}
        data-side={side}
        className={cn(
          "editor-sheet fixed z-50 flex flex-col overflow-clip bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm",
          // Room for the corner's Close, which Touch Target Size enlarges.
          showCloseButton && "[--sheet-close-inset:max(3.5rem,calc(var(--touch-control)_+_0.75rem))] [--sheet-close-height:calc(var(--touch-control)_+_0.5rem)]",
          className
        )}
        {...props}
      >
        <div
          data-slot="sheet-body"
          className={cn(
            "flex min-h-0 flex-auto flex-col gap-4 overflow-y-auto overscroll-contain",
            bodyClassName
          )}
        >
          {children}
        </div>
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-[calc(var(--safe-top)+0.5rem)] right-[calc(var(--safe-right)+0.5rem)]"
                size="touch-icon"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex min-h-[var(--sheet-close-height,0px)] shrink-0 flex-col gap-1 p-4 pr-(--sheet-close-inset,--spacing(4))", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "font-heading text-base font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
