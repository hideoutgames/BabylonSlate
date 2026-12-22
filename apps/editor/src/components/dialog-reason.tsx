import type { ComponentProps } from "react";
import { CircleAlertIcon } from "lucide-react";

/** Why a dialog's action is not available yet: first in its `DialogFooter`, and on a phone on a line of its own above the buttons. */
export function DialogReason({ children, ...props }: Omit<ComponentProps<"span">, "className">) {
  return (
    <span role="status" className="flex min-w-0 grow basis-full items-center gap-1.5 text-xs text-muted-foreground sm:basis-0" {...props}>
      <CircleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{children}</span>
    </span>
  );
}
