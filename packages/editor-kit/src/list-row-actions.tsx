import { ChevronDownIcon, ChevronUpIcon, Trash2Icon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";

/** A phone's rows have no width to spare, so there Touch Target Size raises the buttons in height alone. */
const TOUCH_ACTION = "pointer-coarse:size-[var(--touch-control)] max-md:pointer-coarse:w-11";

export type ListRowActionsProps = {
  index: number;
  count: number;
  /** Accessible name fragment (`Move {name} up`). Defaults to `row N`. */
  name?: string;
  testIdPrefix: string;
  /** When set, test ids use this instead of the row index. */
  rowId?: string;
  onMove: (delta: number) => void;
  onRemove: () => void;
  removeDisabled?: boolean;
  touchAdaptive?: boolean;
  className?: string;
};

/** Compact up / down / trash cluster matching PinListEditor row actions; off where the editor is read-only. */
export function ListRowActions({
  index,
  count,
  name,
  testIdPrefix,
  rowId,
  onMove,
  onRemove,
  removeDisabled,
  touchAdaptive = false,
  className,
}: ListRowActionsProps) {
  const readOnly = useEditorReadOnly();
  const label = name ?? `row ${index + 1}`;
  const id = rowId ?? String(index);

  return (
    <div className={cn("flex shrink-0 items-center gap-0 self-center", className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && TOUCH_ACTION)}
        aria-label={`Move ${label} up`}
        data-testid={`${testIdPrefix}-${id}-move-up`}
        disabled={readOnly || index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && TOUCH_ACTION)}
        aria-label={`Move ${label} down`}
        data-testid={`${testIdPrefix}-${id}-move-down`}
        disabled={readOnly || index === count - 1}
        onClick={() => onMove(1)}
      >
        <ChevronDownIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && TOUCH_ACTION)}
        aria-label={`Remove ${label}`}
        data-testid={`${testIdPrefix}-${id}-remove`}
        onClick={onRemove}
        disabled={readOnly || removeDisabled}
      >
        <Trash2Icon />
      </Button>
    </div>
  );
}
