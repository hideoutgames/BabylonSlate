import type { DispatcherDropAction } from "../lib/class-members";
import { DropChooser } from "./drop-chooser";

const ACTIONS: ReadonlyArray<{ action: DispatcherDropAction; label: string; eventGraphOnly?: boolean }> = [
  { action: "call", label: "Call" },
  { action: "bind", label: "Bind" },
  { action: "unbind", label: "Unbind" },
  { action: "unbindAll", label: "Unbind All" },
  { action: "event", label: "Event", eventGraphOnly: true },
  { action: "assign", label: "Assign", eventGraphOnly: true },
];

export type DispatcherActionChooserProps = {
  open: boolean;
  /** Where the dispatchers were dropped, in the window (`DropChooser`). */
  anchor: { x: number; y: number } | null;
  dispatcherName: string;
  /** Event Dispatchers the choice applies to; with several, each gets the chosen node and the header counts them. */
  dispatcherCount?: number;
  /** Event and Assign add a custom event, which only the Event Graph holds. */
  inEventGraph?: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (action: DispatcherDropAction) => void;
};

/** Unreal's dispatcher drop menu: Call, Bind, Unbind, Unbind All, Event or Assign. */
export function DispatcherActionChooser({
  open,
  anchor,
  dispatcherName,
  dispatcherCount = 1,
  inEventGraph = true,
  onOpenChange,
  onChoose,
}: DispatcherActionChooserProps) {
  return (
    <DropChooser
      open={open}
      anchor={anchor}
      title={dispatcherCount > 1 ? `${dispatcherCount} Event Dispatchers` : dispatcherName}
      showTitle
      choices={ACTIONS.filter((entry) => inEventGraph || !entry.eventGraphOnly).map(({ action, label }) => ({
        id: action,
        label,
        testId: `dispatcher-action-${action}`,
        onSelect: () => onChoose(action),
      }))}
      onOpenChange={onOpenChange}
      data-testid="dispatcher-action-chooser"
    />
  );
}
