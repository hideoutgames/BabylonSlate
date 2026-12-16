import { CheckIcon } from "lucide-react";
import { cn } from "@haptic/ui/lib/utils";

/**
 * Select mode's mark on a Content Browser tile, as on the Project Browser's
 * cards: an outlined circle, filled with a check while the tile is selected.
 * It takes no pointer input; the tile itself toggles the selection.
 */
export function ContentBrowserTileSelectMark({
  selected,
  className,
}: {
  selected: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid="content-browser-tile-select-mark"
      data-selected={selected ? "true" : "false"}
      className={cn(
        "pointer-events-none grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] border-foreground text-background shadow-[0_1px_3px_oklch(0_0_0/45%)]",
        selected ? "bg-foreground" : "bg-card/60",
        className,
      )}
    >
      {selected ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
    </span>
  );
}
