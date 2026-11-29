import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";

/**
 * The tab title's unsaved "*", for an asset's name where it is listed (a
 * Content Browser tile, a folder tree row): a never-saved new asset or one
 * with unsaved edits in an open tab. Named and explained by its tooltip.
 */
export function UnsavedMarker() {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        aria-label="Unsaved Changes"
        data-testid="content-item-unsaved"
        className="shrink-0 text-muted-foreground"
      >
        *
      </TooltipTrigger>
      <TooltipContent>Unsaved Changes</TooltipContent>
    </Tooltip>
  );
}
