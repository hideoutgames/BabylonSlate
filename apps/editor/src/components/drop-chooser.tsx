import { useCallback, useLayoutEffect, useRef } from "react";
import { ContextMenuOverlay } from "@haptic/editor-kit";

export type DropChoice = { id: string; label: string; onSelect: () => void; testId: string };

export type DropChooserProps = {
  open: boolean;
  /** Where the entries were dropped, in the window: the menu opens there. */
  anchor: { x: number; y: number } | null;
  /** What was dropped: the menu's accessible name. */
  title: string;
  /** Draws the title as a muted line above the choices, for choices that do not name what was dropped. */
  showTitle?: boolean;
  choices: readonly DropChoice[];
  onOpenChange: (open: boolean) => void;
  "data-testid": string;
};

/**
 * The choice a drop onto the graph asks for: a context menu whose corner is where the entries were dropped, moved only
 * as far as the window needs.
 */
export function DropChooser({
  open,
  anchor,
  title,
  showTitle = false,
  choices,
  onOpenChange,
  "data-testid": testId,
}: DropChooserProps) {
  // A stable close: the overlay starts waiting for a fresh press again whenever its `onClose` changes.
  const latest = useRef(onOpenChange);
  useLayoutEffect(() => {
    latest.current = onOpenChange;
  });
  const close = useCallback(() => latest.current(false), []);
  if (!open || !anchor) return null;
  return (
    <ContextMenuOverlay
      menu={{
        open: true,
        ...anchor,
        items: [
          ...(showTitle ? [{ type: "label" as const, id: "title", label: title, testId: `${testId}-title` }] : []),
          ...choices,
        ],
      }}
      onClose={close}
      contentTestId={testId}
      label={title}
    />
  );
}
