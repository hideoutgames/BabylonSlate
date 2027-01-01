import {
  ArrowUpRightIcon,
  CheckCheckIcon,
  CircleCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useTouchUi } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";

/** Select mode's **Select All** / **Deselect All** toggle, over every tile the grid lists. */
export type ContentBrowserSelectAll = {
  /** Every listed tile is selected, so the button reads Deselect All. */
  allSelected: boolean;
  /** Nothing is listed. */
  empty: boolean;
  onToggle: () => void;
};

/**
 * The selection's toolbar actions: Open, Deselect (outside Select mode),
 * Select All / Deselect All (in Select mode) and Delete (N).
 */
export function ContentBrowserSelectionActions({
  selectionCount,
  busy,
  onOpen,
  onDeselectAll,
  onRequestDelete,
  readOnly = false,
  selectAll,
  compact = false,
}: {
  selectionCount: number;
  busy: boolean;
  /** Shown when the selection is one openable asset or folder. */
  onOpen?: () => void;
  onDeselectAll: () => void;
  onRequestDelete: () => void;
  /** Part of the selection is in a read-only root, so Delete is off. */
  readOnly?: boolean;
  /** Set in Select mode, which shows Select All instead of Deselect and keeps Delete with nothing selected. */
  selectAll?: ContentBrowserSelectAll;
  compact?: boolean;
}) {
  const touch = useTouchUi() && compact;
  if (selectionCount <= 0 && !selectAll) return null;
  const selectAllLabel = selectAll?.allSelected ? "Deselect All" : "Select All";
  return (
    <>
      {onOpen ? (
        <Button
          type="button"
          variant="outline"
          size={touch ? "touch" : "sm"}
          data-testid="content-browser-open-selected"
          disabled={busy}
          onClick={onOpen}
        >
          <ArrowUpRightIcon data-icon="inline-start" />
          Open
        </Button>
      ) : null}
      {selectAll ? (
        <Button
          type="button"
          variant="outline"
          size={touch ? "touch" : "sm"}
          aria-label={selectAllLabel}
          data-testid="content-browser-select-all"
          disabled={busy || selectAll.empty}
          onClick={selectAll.onToggle}
        >
          <CheckCheckIcon data-icon="inline-start" />
          {selectAllLabel}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size={compact ? touch ? "touch-icon" : "icon-sm" : "sm"}
          aria-label="Deselect"
          data-testid="content-browser-deselect-all"
          disabled={busy}
          onClick={onDeselectAll}
        >
          <XIcon data-icon="inline-start" />
          {!compact ? "Deselect" : null}
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        size={touch ? "touch" : "sm"}
        data-testid="content-browser-delete-selected"
        disabled={busy || readOnly || selectionCount <= 0}
        onClick={onRequestDelete}
      >
        <Trash2Icon data-icon="inline-start" />
        Delete ({selectionCount})
      </Button>
    </>
  );
}

/**
 * Turns Select mode on (**Select**) or off (**Cancel**, which also clears the
 * selection), as the Project Browser's button does. It sits last in its group
 * so Cancel takes Select's place.
 */
export function ContentBrowserSelectModeButton({
  selecting,
  busy,
  onToggle,
  size,
  iconOnly = false,
}: {
  selecting: boolean;
  busy: boolean;
  onToggle: () => void;
  size: "sm" | "touch" | "icon-sm" | "touch-icon";
  iconOnly?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      aria-label={selecting ? "Cancel Selection" : "Select Assets"}
      data-testid="content-browser-select-mode"
      disabled={busy}
      onClick={onToggle}
    >
      {selecting ? <XIcon data-icon="inline-start" /> : <CircleCheckIcon data-icon="inline-start" />}
      {iconOnly ? null : selecting ? "Cancel" : "Select"}
    </Button>
  );
}
