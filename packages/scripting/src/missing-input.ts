import type { GraphPin } from "./ir";
import type { PinType } from "./types";

/** What `pin.missing_input` reports for one empty required input: how bad it is, and the Compiler Results text. */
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
  /** A Class as Compiler Results names it. */
  className: (classId: string) => string;
};

/**
 * The one rule for an unwired, unset required input: an error only where compile or the game cannot proceed, or
 * the node cannot mean anything; a warning, saying what the node does instead, everywhere else.
 *
 * Errors, each declared on the pin or node: an input that changes the variable wired to it (`reference: "required"`;
 * with none wired there is nothing to change), an Interface function Output (the caller reads it), an extension
 * Class's required property (`mustBeSet`), and an input the node fails without (`requiredToRun`).
 * Warnings: a `subject` the null guard skips (reported once per node in Play as `runtime.nullAccess`), any other
 * Object or Event input (read as None), a Class input (the pin's base Class), an Asset input (none), and any other
 * value (its type's default).
 */
export function missingInputReport({ place, pin, type, interfaceOutput, className }: MissingInputFacts): MissingInputReport {
  const kind = type.kind;
  const empty = kind === "classRef" ? "has no Class chosen" : kind === "assetRef" ? "has no asset chosen" : "is not connected";
  const fix = kind === "classRef" || kind === "assetRef"
    ? "Choose one or wire one in."
    : kind === "objectRef" ? "Wire an object into it." : "Wire a value into it.";
  if (pin.reference === "required") {
    return { severity: "error", message: `${place} is not connected, so the node has no variable to change and cannot run. Wire the variable's Get node into it.` };
  }
  if (interfaceOutput) {
    return { severity: "error", message: `${place} is not connected, so the Interface function has no value to return to its callers. ${fix}` };
  }
  if (pin.mustBeSet === true) {
    return { severity: "error", message: `${place} is a required property of the Class it creates and ${empty === "is not connected" ? "is not set" : empty}. Wire or set a value.` };
  }
  if (pin.requiredToRun === true) {
    return { severity: "error", message: `${place} ${empty}, so the node fails when it runs and stops its event. ${fix}` };
  }
  if ((kind === "objectRef" || kind === "delegate") && pin.subject === true) {
    return { severity: "warning", message: `${place} ${empty}, so the node does nothing. ${fix}` };
  }
  return { severity: "warning", message: `${place} ${empty}, so the node ${emptyReading(type, className)}. ${fix}` };
}

/** What a node reads from an empty input of `type`: the value the compiler passes in its place. */
function emptyReading(type: PinType, className: (classId: string) => string): string {
  switch (type.kind) {
    case "objectRef":
    case "delegate":
      return "reads None";
    case "classRef":
      return `uses ${className(type.classId)}`;
    case "assetRef":
      return "runs without one";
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
