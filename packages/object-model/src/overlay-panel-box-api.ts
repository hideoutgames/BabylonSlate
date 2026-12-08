import {
  OVERLAY_GRID_PANEL_CLASS_ID, OVERLAY_SCALE_BOX_CLASS_ID, OVERLAY_SIZE_BOX_CLASS_ID, OVERLAY_SIZE_BOX_KEYS, OVERLAY_SIZE_BOX_RATIO_KEYS, OVERLAY_UNIFORM_GRID_CLASS_ID,
  OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS, OVERLAY_WRAP_BOX_CLASS_ID,
} from "@haptic/core";
import type { EngineScriptVariable } from "./engine-script-api";

const label = (property: string) => property.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
const floats = (keys: readonly string[]): EngineScriptVariable[] => keys.map(propertyKey => ({ name: label(propertyKey), typeId: "float", propertyKey }));
const strings = (keys: readonly string[]): EngineScriptVariable[] => keys.map(propertyKey => ({ name: label(propertyKey), typeId: "string", propertyKey }));
const PADDING = ["paddingLeft", "paddingRight", "paddingTop", "paddingBottom"] as const;
const SIZE = [...floats(["width", "height"]), ...strings(["widthMode", "heightMode"])];

/**
 * The script variables of the Named Slot, Size Box, Scale Box, Wrap Box, Uniform Grid and Grid Panel: the box fields each has and its
 * own (a negative write clears a Size Box size or Wrap Size, and one of 0 or less a Size Box aspect ratio, which layout then treats as unset); undefined for other classes.
 */
export function overlayPanelBoxScriptVariables(classId: string): EngineScriptVariable[] | undefined {
  switch (classId) {
    // A Named Slot's Slot Name is set in its Class only: scripts read it.
    case "2DNamedSlotComponent": return [...floats(PADDING), { name: "Slot Name", typeId: "string", propertyKey: "slotName", getOnly: true }];
    case OVERLAY_SIZE_BOX_CLASS_ID: return [...floats(PADDING), ...floats(OVERLAY_SIZE_BOX_KEYS), ...floats(OVERLAY_SIZE_BOX_RATIO_KEYS)];
    case OVERLAY_SCALE_BOX_CLASS_ID: return [...SIZE, ...floats(PADDING), ...strings(["stretch", "stretchDirection"]), ...floats(["userSpecifiedScale"])];
    case OVERLAY_WRAP_BOX_CLASS_ID: return [...SIZE, ...floats(["gap", ...PADDING]), ...strings(["orientation"]), ...floats(["lineGap", "wrapSize"])];
    case OVERLAY_UNIFORM_GRID_CLASS_ID: return [...SIZE, ...floats([...PADDING, "minDesiredSlotWidth", "minDesiredSlotHeight", ...OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS])];
    case OVERLAY_GRID_PANEL_CLASS_ID: return [...SIZE, ...floats(PADDING),
      ...["columnFill", "rowFill"].map((propertyKey): EngineScriptVariable => ({ name: label(propertyKey), typeId: "float", container: "array", propertyKey }))];
    default: return undefined;
  }
}
