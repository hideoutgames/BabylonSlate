import { ChevronDownIcon, ChevronUpIcon, CopyPlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";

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
  /** Adds a Duplicate button before Remove (`Duplicate {name}`); hosts without it keep three buttons. */
  onDuplicate?: () => void;
  touchAdaptive?: boolean;
  className?: string;
};

/** Compact up / down / (duplicate) / trash cluster matching PinListEditor row actions. */
export function ListRowActions({
  index,
  count,
  name,
  testIdPrefix,
  rowId,
  onMove,
  onRemove,
  removeDisabled,
  onDuplicate,
  touchAdaptive = false,
  className,
}: ListRowActionsProps) {
  const label = name ?? `row ${index + 1}`;
  const id = rowId ?? String(index);

  return (
    <div className={cn("flex shrink-0 items-center gap-0 self-center", className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && "pointer-coarse:size-11")}
        aria-label={`Move ${label} up`}
        data-testid={`${testIdPrefix}-${id}-move-up`}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && "pointer-coarse:size-11")}
        aria-label={`Move ${label} down`}
        data-testid={`${testIdPrefix}-${id}-move-down`}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <ChevronDownIcon />
      </Button>
      {onDuplicate ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn("size-7", touchAdaptive && "pointer-coarse:size-11")}
          aria-label={`Duplicate ${label}`}
          data-testid={`${testIdPrefix}-${id}-duplicate`}
          onClick={onDuplicate}
        >
          <CopyPlusIcon />
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("size-7", touchAdaptive && "pointer-coarse:size-11")}
        aria-label={`Remove ${label}`}
        data-testid={`${testIdPrefix}-${id}-remove`}
        onClick={onRemove}
        disabled={removeDisabled}
      >
        <Trash2Icon />
      </Button>
    </div>
  );
}
