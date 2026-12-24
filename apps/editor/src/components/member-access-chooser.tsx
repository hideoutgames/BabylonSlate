import { Button } from "@haptic/ui/components/button";
import type { VariableAccessKind } from "../lib/class-members";
import { DropChooser } from "./drop-chooser";

export type MemberAccessChooserProps = {
  open: boolean;
  /** Where the variables were dropped, in the window (`DropChooser`). */
  anchor: { x: number; y: number } | null;
  memberName: string;
  /** Variables the choice applies to; with several, each gets the chosen node. */
  variableCount?: number;
  showValidatedGet?: boolean;
  showSet?: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (access: VariableAccessKind) => void;
};

/** Get/Set choice after dropping one or more variables onto the graph. */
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
  const choices = showSet
    ? showValidatedGet ? "a Get, Validated Get, or Set" : "a Get or Set"
    : showValidatedGet ? "a Get or Validated Get" : "a Get";
  return (
    <DropChooser
      open={open}
      anchor={anchor}
      title={memberName}
      description={`Add ${choices} node to the graph${variableCount > 1 ? " for each variable" : ""}.`}
      onOpenChange={onOpenChange}
      data-testid="member-access-chooser"
    >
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
    </DropChooser>
  );
}
