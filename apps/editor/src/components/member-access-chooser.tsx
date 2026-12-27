import type { VariableAccessKind } from "../lib/class-members";
import { DropChooser } from "./drop-chooser";

export type MemberAccessChooserProps = {
  open: boolean;
  /** Where the variables were dropped, in the window (`DropChooser`). */
  anchor: { x: number; y: number } | null;
  memberName: string;
  /** Variables the choice applies to; with several, each gets the chosen node and a header counts them. */
  variableCount?: number;
  /** What the header counts. */
  countLabel?: "Variables" | "Components";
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
  countLabel = "Variables",
  showValidatedGet = false,
  showSet = true,
  onOpenChange,
  onChoose,
}: MemberAccessChooserProps) {
  const several = variableCount > 1;
  const choice = (access: VariableAccessKind, label: string, testId: string) => ({
    id: access,
    label: several ? label : `${label} ${memberName}`,
    testId,
    onSelect: () => onChoose(access),
  });
  return (
    <DropChooser
      open={open}
      anchor={anchor}
      title={several ? `${variableCount} ${countLabel}` : memberName}
      showTitle={several}
      choices={[
        choice("get", "Get", "member-access-get"),
        ...(showValidatedGet ? [choice("validatedGet", "Validated Get", "member-access-validated-get")] : []),
        ...(showSet ? [choice("set", "Set", "member-access-set")] : []),
      ]}
      onOpenChange={onOpenChange}
      data-testid="member-access-chooser"
    />
  );
}
