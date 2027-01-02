/** How Play Sound Attached reads its Location. */
export const ATTACH_LOCATION_TYPES = ["Keep Relative Offset", "Keep World Position", "Snap to Target"] as const;
export type AttachLocationType = (typeof ATTACH_LOCATION_TYPES)[number];
/** The Location Type pin's enum; its members are the labels. */
export const ENGINE_ATTACH_LOCATION_TYPE_ENUM_ID = "engine:AttachLocationType";

/** A location type from its label (an enum value) or its member index; Keep Relative Offset otherwise. */
export function parseAttachLocationType(value: unknown): AttachLocationType {
  if (typeof value === "number") return ATTACH_LOCATION_TYPES[value] ?? "Keep Relative Offset";
  return ATTACH_LOCATION_TYPES.find((type) => type === value) ?? "Keep Relative Offset";
}
