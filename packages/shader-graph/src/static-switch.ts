import { QUALITY_LEVELS, type QualityLevel } from "@haptic/core";

/**
 * The nodes that pick one of their inputs while the Material compiles. Lowering follows the chosen wire alone
 * (`lower.ts`), so neither the node nor the other branches are in the plan: no code, no textures, no cost.
 */
export const STATIC_SWITCH_TYPE = "logic.staticSwitch";
/** A Static Switch whose choice has a name, which a Material Instance can set. */
export const STATIC_SWITCH_PARAMETER_TYPE = "param.staticSwitch";
/** Picks by the quality level the Material is compiled for. */
export const QUALITY_SWITCH_TYPE = "logic.qualitySwitch";

export function isCompileTimeSwitch(type: string): boolean {
  return type === STATIC_SWITCH_TYPE || type === STATIC_SWITCH_PARAMETER_TYPE || type === QUALITY_SWITCH_TYPE;
}

/** The choice a Static Switch Parameter holds: False unless it is set. */
export function staticSwitchValue(properties: Readonly<Record<string, unknown>>): boolean {
  return properties.value === true;
}

/** A Quality Switch's inputs: Default, which a level without a value of its own gives, then one for each level. */
export const QUALITY_SWITCH_PINS: readonly { id: "default" | QualityLevel; name: string }[] = [
  { id: "default", name: "Default" },
  ...QUALITY_LEVELS.map((id) => ({ id, name: id[0]!.toUpperCase() + id.slice(1) })),
];
