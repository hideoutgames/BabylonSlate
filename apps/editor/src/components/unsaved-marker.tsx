import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";

/**
 * The unsaved "*" right after an asset's or a document's name, with no space
 * (`main*`): a never-saved new asset or one with unsaved edits. Named
 * "Unsaved Changes" and explained by its tooltip; `plain` uses the native
 * title instead, for places that already sit in a button or menu row (tabs,
 * Open Documents).
 */
export function UnsavedMarker({
  plain = false,
  className,
  "data-testid": testId = "content-item-unsaved",
}: {
  plain?: boolean;
  className?: string;
  "data-testid"?: string;
}) {
  const classes = cn("shrink-0", className ?? "text-muted-foreground");
  if (plain) {
    return (
      <span aria-label="Unsaved Changes" title="Unsaved Changes" data-testid={testId} className={classes}>
        *
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        aria-label="Unsaved Changes"
        data-testid={testId}
        className={classes}
      >
        *
      </TooltipTrigger>
      <TooltipContent>Unsaved Changes</TooltipContent>
    </Tooltip>
  );
}
