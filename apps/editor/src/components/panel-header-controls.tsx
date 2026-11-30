import { forwardRef, type ComponentProps } from "react";
import { SearchInput, type SearchInputProps } from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { IconActionButton } from "./icon-action-button";

// Panel header controls stay compact (28px) on desktop and tablets, touch
// layout included; only the phone touch layout grows them to 44px.

/** A docked panel's search field, sized like its header actions. */
export const PanelHeaderSearch = forwardRef<HTMLInputElement, SearchInputProps>(
  function PanelHeaderSearch({ className, ...props }, ref) {
    const touchSizing = usePhoneTouchSizing();
    return (
      <SearchInput
        ref={ref}
        className={cn(touchSizing ? "h-11" : "h-7", className)}
        {...props}
      />
    );
  },
);

/**
 * A docked panel header's icon action (Add, New Folder). In the tablet touch
 * layout the visible button stays 28px and an invisible box reaches 2px past
 * its sides and 4px past its top and bottom: half of the 4px header gap and the
 * header's own padding, so neighbouring hit areas never overlap.
 */
export function PanelHeaderAction({
  className,
  ...props
}: ComponentProps<typeof IconActionButton>) {
  const touchSizing = usePhoneTouchSizing();
  return (
    <IconActionButton
      size={touchSizing ? "touch-icon" : "icon-sm"}
      className={cn(
        "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-x-0.5 pointer-coarse:after:-inset-y-1 pointer-coarse:after:content-['']",
        className,
      )}
      {...props}
    />
  );
}
