import { useCallback, useState } from "react";
import { popupMenuFrame } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import type { VariableAccessKind } from "../lib/class-members";

export type MemberAccessChooserProps = {
  open: boolean;
  /** Where the variables were dropped, in the window: the chooser opens there. */
  anchor: { x: number; y: number } | null;
  memberName: string;
  /** Variables the choice applies to; with several, each gets the chosen node. */
  variableCount?: number;
  showValidatedGet?: boolean;
  showSet?: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (access: VariableAccessKind) => void;
};

/**
 * Small Get/Set chooser after dropping one or more variables onto the graph: like Add Node's menu, its corner is where
 * they were dropped, moved only as far as the window needs, and the graph around it is not dimmed.
 */
export function MemberAccessChooser({
  open,
  anchor,
  memberName,
  variableCount = 1,
  showValidatedGet = false,
  showSet = true,
  onOpenChange,
  onChoose,
}: MemberAccessChooserProps) {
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
        data-testid="member-access-chooser"
        overlayClassName="bg-transparent"
        className={at ? "translate-x-0 translate-y-0 transition-none" : undefined}
      >
        <DialogHeader>
          <DialogTitle>{memberName}</DialogTitle>
          <DialogDescription>
            {showSet
              ? showValidatedGet
                ? "Add a Get, Validated Get, or Set node to the graph"
                : "Add a Get or Set node to the graph"
              : showValidatedGet
                ? "Add a Get or Validated Get node to the graph"
                : "Add a Get node to the graph"}
            {variableCount > 1 ? " for each variable." : "."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton={false}>
          <Button
            type="button"
            variant="outline"
            data-testid="member-access-get"
            onClick={() => onChoose("get")}
          >
            Get
          </Button>
          {showValidatedGet ? (
            <Button
              type="button"
              variant="outline"
              data-testid="member-access-validated-get"
              onClick={() => onChoose("validatedGet")}
            >
              Validated Get
            </Button>
          ) : null}
          {showSet ? (
            <Button
              type="button"
              variant="outline"
              data-testid="member-access-set"
              onClick={() => onChoose("set")}
            >
              Set
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
