/**
 * Which input a game session hands to whom (Set Input Mode). One mode for the whole session: Play starts in Scene &
 * Layers, and a Scene change keeps the mode the game set.
 */

/** Scene & Layers: everything gets input. Scene Only: Scene Layer controls take none (scripts keep it). Layers Only: only Scene Layers take it. */
export const INPUT_MODES = ["sceneAndLayers", "sceneOnly", "layersOnly"] as const;
export type InputMode = (typeof INPUT_MODES)[number];
/** The `engine:InputMode` members: the labels, which are the enum values scripts pass and read. */
export const INPUT_MODE_LABELS: Record<InputMode, string> = {
  sceneAndLayers: "Scene & Layers",
  sceneOnly: "Scene Only",
  layersOnly: "Layers Only",
};
/** Set Input Mode's and Get Input Mode's enum. */
export const ENGINE_INPUT_MODE_ENUM_ID = "engine:InputMode";
/** The mode every Play session starts in. */
export const DEFAULT_INPUT_MODE: InputMode = "sceneAndLayers";

/** An input mode from its id, its label (an enum value) or its member index; undefined otherwise. */
export function parseInputMode(value: unknown): InputMode | undefined {
  if (typeof value === "number") return INPUT_MODES[value];
  if (typeof value !== "string") return undefined;
  return INPUT_MODES.find((mode) => mode === value || INPUT_MODE_LABELS[mode] === value);
}

/** Whether the Scene's side (everything outside Scene Layers) reads pointer, key, touch and gamepad input in `mode`. */
export function inputModeReachesScene(mode: InputMode): boolean {
  return mode !== "layersOnly";
}

/** Whether Scene Layer controls (buttons, form controls, scroll boxes, joysticks, focus) take input in `mode`; Scene Layer scripts always do. */
export function inputModeReachesLayers(mode: InputMode): boolean {
  return mode !== "sceneOnly";
}
