"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"

import { cn } from "#lib/utils"
import { Button } from "#components/button"
import { DialogNesting, DialogShield } from "#components/dialog-nesting"
import { XIcon } from "lucide-react"

// Local change: Base UI never sets aria-modal on a Dialog popup, so the editor
// keybind dispatcher cannot tell a modal dialog from the page. The root passes
// its `modal` prop down and DialogContent marks modal popups, including
// `trap-focus` ones (focus cannot leave them, so their keys are theirs).
const DialogModalContext = React.createContext(true)

function Dialog({ modal = true, ...props }: DialogPrimitive.Root.Props) {
  return (
    <DialogModalContext.Provider value={modal !== false}>
      <DialogNesting>
        <DialogPrimitive.Root data-slot="dialog" modal={modal} {...props} />
      </DialogNesting>
    </DialogModalContext.Provider>
  )
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/55 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}

/**
 * Modal frame plus scrolling body. `className`, `style`, `ref` and data props
 * size and position the fixed frame, which also holds the pinned close
 * button; `bodyClassName` sets the content layout (padding, gap, flex).
 *
 * Local change: the frame clips (`overflow-clip`) rather than hiding overflow.
 * It is the containing block of the body's absolutely positioned content
 * (`sr-only` descriptions and legends), which overflows it, and an
 * `overflow: hidden` box still scrolls programmatically: a focus or
 * scroll-into-view inside the body would shift the whole dialog, header and
 * all, with no way to scroll it back. Only the body scrolls.
 */
function DialogContent({
  className,
  bodyClassName,
  children,
  showCloseButton = true,
  showOverlay = true,
  overlayClassName,
  portalContainer,
  ...props
}: DialogPrimitive.Popup.Props & {
  /** Where the popup mounts; defaults to the document body. */
  portalContainer?: DialogPrimitive.Portal.Props["container"]
  showCloseButton?: boolean
  /** Disable the backdrop for nonmodal tools over an interactive view. */
  showOverlay?: boolean
  overlayClassName?: string
  /** Layout classes for the scrolling body that receives `children`. */
  bodyClassName?: string
}) {
  const modal = React.useContext(DialogModalContext)
  return (
    <DialogPortal container={portalContainer}>
      {showOverlay && (
        <DialogShield>
          <DialogOverlay className={overlayClassName} />
        </DialogShield>
      )}
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        aria-modal={modal ? true : undefined}
        className={cn(
          "editor-dialog fixed top-1/2 left-1/2 z-50 flex w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-clip rounded-[14px] bg-popover shadow-(--popup-shadow) text-sm text-popover-foreground ring-1 ring-input duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none",
          // Room for the corner's Close, which Touch Target Size enlarges.
          showCloseButton && "[--dialog-close-inset:max(3rem,calc(var(--touch-control)_+_0.25rem))] [--dialog-close-height:calc(var(--touch-control)-0.5rem)]",
          className
        )}
        {...props}
      >
        <div
          data-slot="dialog-body"
          className={cn(
            "grid min-h-0 flex-auto grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto overscroll-contain p-4",
            bodyClassName
          )}
        >
          {children}
        </div>
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-2 right-2"
                size="touch-icon"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex min-h-[max(2.5rem,var(--dialog-close-height,0px))] flex-col justify-center gap-1 pr-(--dialog-close-inset)", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-wrap items-center justify-end gap-2 px-4 pb-4",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-[0.9375rem] leading-none font-semibold",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
