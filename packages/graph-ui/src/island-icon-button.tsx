import type { ComponentProps, ReactNode } from "react";
import { ariaKeyShortcuts, ShortcutKeys, type KeyChord } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";

/** An icon-only toolbar island action whose label is its accessible name and tooltip. */
export function IslandIconButton({
  label,
  hint,
  shortcut,
  side,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "aria-label" | "title"> & {
  label: string;
  /** Longer tooltip text; defaults to the label. */
  hint?: ReactNode;
  /** The chord of the command the button runs, shown after the tooltip text. */
  shortcut?: KeyChord;
  side?: ComponentProps<typeof TooltipContent>["side"];
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={label}
            aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>
        {hint ?? label}
        <ShortcutKeys chord={shortcut} decorative />
      </TooltipContent>
    </Tooltip>
  );
}
