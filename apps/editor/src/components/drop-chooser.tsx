import { useCallback, useState, type ReactNode } from "react";
import { popupMenuFrame } from "@haptic/editor-kit";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";

export type DropChooserProps = {
  open: boolean;
  /** Where the entries were dropped, in the window: the chooser opens there. */
  anchor: { x: number; y: number } | null;
  title: string;
  description: string;
  onOpenChange: (open: boolean) => void;
  /** The choices, as buttons. */
  children: ReactNode;
  footerClassName?: string;
  "data-testid": string;
};

/**
 * The small choice a drop onto the graph asks for: like Add Node's menu, its corner is where the entries were dropped,
 * moved only as far as the window needs, and the graph around it is not dimmed.
 */
export function DropChooser({
  open,
  anchor,
  title,
  description,
  onOpenChange,
  children,
  footerClassName,
  "data-testid": testId,
}: DropChooserProps) {
  // The caller forgets the drop as it closes, and the chooser fades out where it is.
  const [at, setAt] = useState(anchor);
  if (anchor && (anchor.x !== at?.x || anchor.y !== at?.y)) setAt(anchor);
  const x = at?.x;
  const y = at?.y;
  // Placed by its own size before it is painted, with no transition: reading the size starts one from the centre.
  const place = useCallback((popup: HTMLDivElement | null) => {
    if (!popup || x === undefined || y === undefined) return;
    const { left, top } = popupMenuFrame({ x, y }, { width: popup.offsetWidth, height: popup.offsetHeight });
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }, [x, y]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={place}
        data-testid={testId}
        overlayClassName="bg-transparent"
        className={at ? "translate-x-0 translate-y-0 transition-none" : undefined}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton={false} className={footerClassName}>
          {children}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
