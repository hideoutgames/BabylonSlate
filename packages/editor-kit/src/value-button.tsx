import { useId, type ComponentProps } from "react";
import { Button } from "@haptic/ui/components/button";

/**
 * A button named by its row's label (`aria-label`, or a `<label htmlFor>`) that shows the value it changes. Such a
 * name replaces the button's text, so the text describes the button instead and the value is still read out.
 */
export function ValueButton({ children, "aria-describedby": describedBy, ...props }: ComponentProps<typeof Button>) {
  const valueId = useId();
  return (
    <Button {...props} aria-describedby={describedBy ? `${valueId} ${describedBy}` : valueId}>
      <span id={valueId} className="contents">{children}</span>
    </Button>
  );
}
