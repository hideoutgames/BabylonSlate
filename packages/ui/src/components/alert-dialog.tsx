import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "#lib/utils"
import { Button } from "#components/button"
import { DialogNesting, DialogShield } from "#components/dialog-nesting"

const alertDialogContentVariants = cva(
  "editor-dialog group/alert-dialog-content [--alert-dialog-title-column:auto] has-data-[slot=alert-dialog-media]:[--alert-dialog-title-column:2] fixed top-1/2 left-1/2 z-50 grid w-full grid-cols-[minmax(0,1fr)] wrap-break-word -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl bg-popover p-4 shadow-xl text-popover-foreground ring-1 duration-100 outline-none data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none",
  {
    variants: {
      variant: {
        default: "ring-border data-[size=default]:sm:max-w-sm",
        destructive: "ring-destructive/30 sm:max-w-md",
        warning: "ring-(color:--warning)/40 sm:max-w-md",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function AlertDialog({ ...props }: AlertDialogPrimitive.Root.Props) {
  return (
    <DialogNesting>
      <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
    </DialogNesting>
  )
}

function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  )
}

function AlertDialogOverlay({
  className,
  ...props
}: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-background/60 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  size = "default",
  variant = "default",
  ...props
}: AlertDialogPrimitive.Popup.Props &
  VariantProps<typeof alertDialogContentVariants> & {
    size?: "default" | "sm"
  }) {
  return (
    <AlertDialogPortal>
      <DialogShield>
        <AlertDialogOverlay />
      </DialogShield>
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        data-size={size}
        data-variant={variant}
        className={cn(alertDialogContentVariants({ variant }), className)}
        {...props}
      />
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-rows-[auto_1fr] place-items-start gap-1.5 text-left has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-4 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-wrap items-center justify-end gap-2 px-4 pb-4",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-10 items-center justify-center rounded-md bg-muted sm:group-data-[size=default]/alert-dialog-content:row-span-2 group-data-[variant=destructive]/alert-dialog-content:bg-destructive/10 group-data-[variant=destructive]/alert-dialog-content:text-destructive group-data-[variant=warning]/alert-dialog-content:bg-(--warning)/10 group-data-[variant=warning]/alert-dialog-content:text-(--warning) *:[svg:not([class*='size-'])]:size-6",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "font-heading text-base font-medium sm:group-data-[size=default]/alert-dialog-content:col-start-(--alert-dialog-title-column) group-data-[variant=destructive]/alert-dialog-content:text-destructive group-data-[variant=warning]/alert-dialog-content:text-(--warning)",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        "text-sm text-balance text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

/**
 * The dialog's action button. Unlike `AlertDialogCancel` it does not close the dialog: the caller's `onClick` does the
 * action and closes the controlled dialog itself (or keeps it open while the action runs), so `onClick` is required.
 * An action without it does nothing when pressed, and a pointer user cannot dismiss the dialog any other way.
 */
function AlertDialogAction({
  className,
  ...props
}: React.ComponentProps<typeof Button> & {
  onClick: NonNullable<React.ComponentProps<typeof Button>["onClick"]>
}) {
  return (
    <Button
      data-slot="alert-dialog-action"
      className={cn(className)}
      {...props}
    />
  )
}

function AlertDialogCancel({
  className,
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={cn(className)}
      render={<Button variant={variant} size={size} />}
      {...props}
    />
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  alertDialogContentVariants,
}
