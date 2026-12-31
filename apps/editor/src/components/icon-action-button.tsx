import type { ComponentProps } from "react";
import {
  ariaKeyShortcuts,
  ShortcutKeys,
  useEditorReadOnly,
  type KeyChord,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";

/** Icon-only control with aria-label plus a tooltip (hover is secondary). One that `edits` the document is off where the editor is read-only. */
export function IconActionButton({
  label,
  shortcut,
  children,
  variant = "outline",
  size = "icon-sm",
  edits = false,
  disabled,
  ...props
}: ComponentProps<typeof Button> & {
  label: string;
  /** Chord shown beside the tooltip label. */
  shortcut?: KeyChord;
  edits?: boolean;
}) {
  const readOnly = useEditorReadOnly();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={variant}
            size={size}
            {...props}
            disabled={disabled || (edits && readOnly)}
            aria-label={label}
            aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>
        {label}
        <ShortcutKeys chord={shortcut} decorative />
      </TooltipContent>
    </Tooltip>
  );
}
