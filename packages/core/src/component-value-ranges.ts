import { AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES } from "./area-rect-light";
import { MIRROR_CLASS_ID, MIRROR_RANGES } from "./mirror";
import { PORTAL_CLASS_ID, PORTAL_RANGES } from "./portal";
import { CAMERA_FIELD_OF_VIEW_RANGE } from "./project";
import type { ValueRange } from "./value-range";

const COMPONENT_VALUE_RANGES: ReadonlyMap<string, Readonly<Record<string, ValueRange>>> = new Map<string, Readonly<Record<string, ValueRange>>>([
  ["CameraComponent", { fieldOfView: CAMERA_FIELD_OF_VIEW_RANGE }],
  [PORTAL_CLASS_ID, PORTAL_RANGES],
  [MIRROR_CLASS_ID, MIRROR_RANGES],
  [AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES],
]);

/** The range a write to a component's property is held to while the game runs, if it has one. */
export function componentValueRange(classId: string, propertyKey: string): ValueRange | undefined {
  const ranges = COMPONENT_VALUE_RANGES.get(classId);
  return ranges && Object.hasOwn(ranges, propertyKey) ? ranges[propertyKey] : undefined;
}
