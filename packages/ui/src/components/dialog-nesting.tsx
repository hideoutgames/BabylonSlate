"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"

/** Whether the nearest dialog, alert or sheet stands inside another one; null outside all of them. */
const NestedDialogContext = React.createContext<boolean | null>(null)

/** Put around each dialog, alert and sheet root. */
export function DialogNesting({ children }: { children: React.ReactNode }) {
  const nested = React.useContext(NestedDialogContext) !== null
  return <NestedDialogContext.Provider value={nested}>{children}</NestedDialogContext.Provider>
}

/**
 * The backdrop of a window, or what stands for it over another window: Base UI
 * leaves out a nested window's backdrop, and the press beside it then reaches
 * the window below, its buttons included. This one dims nothing and takes it.
 */
export function DialogShield({ children }: { children: React.ReactNode }) {
  return React.useContext(NestedDialogContext)
    ? <DialogPrimitive.Backdrop forceRender data-slot="dialog-shield" className="fixed inset-0 z-50" />
    : children
}
