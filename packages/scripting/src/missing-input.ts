import type { GraphPin } from "./ir";
import { pinAcceptsLiteralDefault } from "./pin-defaults";
import type { PinType } from "./types";

/** What `pin.missing_input` reports for one empty required input: how bad it is, and the Compiler Results text; null when it reports nothing. */
export type MissingInputReport = { severity: "error" | "warning"; message: string };

export type MissingInputFacts = {
  /** `"Target" on Destroy Actor`: the pin by label on the node by title. */
  place: string;
  /** The pin as its catalog declares it (else as saved): its flags say why the input is required. */
  pin: GraphPin;
  /** The type the input is judged as: a wildcard resolved by its node's wires. */
  type: PinType;
  /** The input is an Output of a Script Interface function's implementation, which every caller reads. */
  interfaceOutput: boolean;
};

/**
 * The one rule for an unwired, unset required input (a Class or asset pick cleared to "" is unset): an error only
 * where compile or the game cannot proceed, or the node cannot mean anything; a warning, saying what the node does
 * instead, everywhere else.
 *
 * Errors, each declared on the pin or node: an input that changes the variable wired to it (`reference: "required"`;
 * with none wired there is nothing to change), an Interface function Output (the caller reads it), an extension
 * Class's required property (`mustBeSet`), and an input the node cannot do its work without (`requiredToRun`: the
 * Class or asset a spawn, create or register node makes something from, or a Scene to change to).
 * Warnings: a `subject` the null guard skips (reported once per node in Play as `runtime.nullAccess`), an input that
 * declares what the node does without it (`whenEmpty`), any other Object, Event, Class or Asset input (read as None),
 * and any other value (its type's default). Nothing: an input where an empty pick is a value to set (`emptyIsValue`).
 */
export function missingInputReport({ place, pin, type, interfaceOutput }: MissingInputFacts): MissingInputReport | null {
  // None is a value to set there: Select Asset's choices, a Material or Render Target cleared.
  if (pin.emptyIsValue === true && !interfaceOutput) return null;
  const kind = type.kind;
  const empty = kind === "classRef" ? "has no Class chosen" : kind === "assetRef" ? "has no asset chosen" : "is not connected";
  const fix = kind === "classRef"
    ? "Choose a Class."
    : kind === "assetRef" ? "Choose one or wire one in." : kind === "objectRef" ? "Wire an object into it." : "Wire a value into it.";
  if (pin.reference === "required") {
    return { severity: "error", message: `${place} is not connected, so the node has no variable to change and cannot run. Wire the variable's Get node into it.` };
  }
  if (interfaceOutput) {
    return { severity: "error", message: `${place} is not connected, so the Interface function has no value to return to its callers. ${fix}` };
  }
  if (pin.mustBeSet === true) {
    return { severity: "error", message: `${place} is a required property of the Class it creates and ${empty === "is not connected" ? "is not set" : empty}. Wire or set a value.` };
  }
  if (pin.requiredToRun) {
    if (pinAcceptsLiteralDefault(type) && kind !== "classRef" && kind !== "assetRef") {
      return { severity: "error", message: `${place} is not set, so the node cannot ${pin.requiredToRun}. Type a value, or wire one into it.` };
    }
    return { severity: "error", message: `${place} ${empty}, so the node cannot ${pin.requiredToRun}. ${fix}` };
  }
  if ((kind === "objectRef" || kind === "delegate") && pin.subject === true) {
    return { severity: "warning", message: `${place} ${empty}, so the node does nothing. ${fix}` };
  }
  return { severity: "warning", message: `${place} ${empty}, so the node ${pin.whenEmpty ?? emptyReading(type)}. ${fix}` };
}

/** What a node reads from an empty input of `type`: the value the compiler passes in its place. */
function emptyReading(type: PinType): string {
  switch (type.kind) {
    case "objectRef":
    case "delegate":
    case "classRef":
    case "assetRef":
      return "reads None";
    case "array":
      return "reads an empty Array";
    case "map":
      return "reads an empty Map";
    case "transform":
      return "reads the default Transform";
    default:
      return "reads an empty value";
  }
}
