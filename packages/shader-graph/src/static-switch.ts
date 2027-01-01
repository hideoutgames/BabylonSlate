/**
 * The nodes that pick one of their inputs while the Material compiles. Lowering follows the chosen wire alone
 * (`lower.ts`), so neither the node nor the other branches are in the plan: no code, no textures, no cost.
 */
export const STATIC_SWITCH_TYPE = "logic.staticSwitch";
/** A Static Switch whose choice has a name, which a Material Instance can set. */
export const STATIC_SWITCH_PARAMETER_TYPE = "param.staticSwitch";

export function isCompileTimeSwitch(type: string): boolean {
  return type === STATIC_SWITCH_TYPE || type === STATIC_SWITCH_PARAMETER_TYPE;
}

/** The choice a Static Switch Parameter holds: False unless it is set. */
export function staticSwitchValue(properties: Readonly<Record<string, unknown>>): boolean {
  return properties.value === true;
}
