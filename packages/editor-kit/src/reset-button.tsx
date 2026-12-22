import type { ComponentProps } from "react";
import { RotateCcwIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";

/** Restores the default of the property or setting `name`; shown beside one that differs from it. */
export function ResetButton({
  name,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "aria-label" | "variant" | "size"> & { name: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn("text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5", className)}
      aria-label={`Reset ${name}`}
      {...props}
    >
      <RotateCcwIcon />
    </Button>
  );
}
