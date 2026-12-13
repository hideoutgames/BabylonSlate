/**
 * The 2D Button's visual states (UMG's Button style): a User Interface Material per state, all optional, and the one
 * rule every host draws the button with. Which state a button is in is the game worker's (`SceneLayerButtonStates`);
 * the editor shows Normal, or Disabled while Is Enabled is off.
 */

export const OVERLAY_BUTTON_CLASS_ID = "2DButtonComponent";

export const OVERLAY_BUTTON_STATES = ["normal", "hovered", "pressed", "disabled", "focused"] as const;
export type OverlayButtonState = (typeof OVERLAY_BUTTON_STATES)[number];

/** Each state's Material property key. */
export const OVERLAY_BUTTON_MATERIAL_KEYS: Readonly<Record<OverlayButtonState, string>> = {
  normal: "normalMaterialGuid",
  hovered: "hoveredMaterialGuid",
  pressed: "pressedMaterialGuid",
  disabled: "disabledMaterialGuid",
  focused: "focusedMaterialGuid",
};

export const OVERLAY_BUTTON_STATE_LABELS: Readonly<Record<OverlayButtonState, string>> = {
  normal: "Normal",
  hovered: "Hovered",
  pressed: "Pressed",
  disabled: "Disabled",
  focused: "Focused",
};

const guidOf = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

/** A button's state Materials, by state; null where unset. */
export function parseOverlayButtonMaterials(properties: Readonly<Record<string, unknown>> | undefined): Record<OverlayButtonState, string | null> {
  const source = properties ?? {};
  return {
    normal: guidOf(source[OVERLAY_BUTTON_MATERIAL_KEYS.normal]),
    hovered: guidOf(source[OVERLAY_BUTTON_MATERIAL_KEYS.hovered]),
    pressed: guidOf(source[OVERLAY_BUTTON_MATERIAL_KEYS.pressed]),
    disabled: guidOf(source[OVERLAY_BUTTON_MATERIAL_KEYS.disabled]),
    focused: guidOf(source[OVERLAY_BUTTON_MATERIAL_KEYS.focused]),
  };
}

/** Every state Material a button names, once each: what Play loads and export packs for it. */
export function overlayButtonMaterialGuids(properties: Readonly<Record<string, unknown>> | undefined): string[] {
  return [...new Set(Object.values(parseOverlayButtonMaterials(properties)).filter((guid): guid is string => guid !== null))];
}

/** Whether a button names any state Material: then it draws its own rectangle, even beside another visual. */
export function overlayButtonHasMaterial(properties: Readonly<Record<string, unknown>> | undefined): boolean {
  return overlayButtonMaterialGuids(properties).length > 0;
}

/** What a button's state is, by priority: Disabled, then Pressed, then Hovered, then Focused, else Normal. */
export function overlayButtonState(flags: { enabled: boolean; pressed: boolean; hovered: boolean; focused: boolean }): OverlayButtonState {
  if (!flags.enabled) return "disabled";
  if (flags.pressed) return "pressed";
  if (flags.hovered) return "hovered";
  if (flags.focused) return "focused";
  return "normal";
}

/** The Material a button draws in `state`: that state's, else Normal's; null draws nothing. */
export function overlayButtonStateMaterial(properties: Readonly<Record<string, unknown>> | undefined, state: OverlayButtonState): string | null {
  const materials = parseOverlayButtonMaterials(properties);
  return materials[state] ?? materials.normal;
}

/**
 * The Material a button draws from its own variables or properties: its Is Enabled (`enabled`) and the read-only
 * `pressed`, `hovered` and `focused` the game worker keeps; the editor has none of the three, so it shows Normal, or
 * Disabled while Is Enabled is off.
 */
export function overlayButtonCurrentMaterial(properties: Readonly<Record<string, unknown>> | undefined): string | null {
  const source = properties ?? {};
  return overlayButtonStateMaterial(source, overlayButtonState({
    enabled: source.enabled !== false, pressed: source.pressed === true, hovered: source.hovered === true, focused: source.focused === true,
  }));
}
