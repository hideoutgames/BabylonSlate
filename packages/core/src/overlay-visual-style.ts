import { OVERLAY_SLOT_BOX_CLASS_IDS } from "./overlay-slot";
import { isUIControl2DClass } from "./ui-controls2d-classes";

/** Multipliers belong to one visual component, never its shared material asset. */
export type OverlayVisualStyle = { opacity: number; tint: [number, number, number, number] };

const classes = new Set(["2DTextureComponent", "2DMaterialComponent", "2DPanelComponent", "2DBackgroundBlurComponent", "2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "2DJoystickComponent"]);
/** Classes that draw their own visual with a Tint and an Opacity (2D Texture, Material, Panel, Background Blur, Text, Rich Text, Painter, Joystick, UI controls). */
export function supportsOverlayVisualStyle(classId: string): boolean { return classes.has(classId) || isUIControl2DClass(classId); }

/**
 * Containers with an Opacity but no Tint: every layout box, the 2D Button and the Post Processing Panel draw nothing
 * of their own (or nothing tinted) but hold drawing children, which their Opacity fades. Spacer, Mask, Focus Target
 * and Anchor have none: they hold no drawing descendants of their own.
 */
const containerOpacityClasses: ReadonlySet<string> = new Set<string>([...OVERLAY_SLOT_BOX_CLASS_IDS, "2DButtonComponent", "2DPostProcessingPanelComponent"]);
/** Whether a 2D class has an Opacity: a visual (`supportsOverlayVisualStyle`) or a container of visuals. It multiplies its descendants'. */
export function supportsOverlayOpacity(classId: string): boolean { return supportsOverlayVisualStyle(classId) || containerOpacityClasses.has(classId); }

/** An Opacity value as it draws: a finite number clamped to 0–1, else 1. */
export function overlayOpacityValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

export function parseOverlayVisualStyle(value: unknown): OverlayVisualStyle {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const finite = (v: unknown, fallback: number) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const raw = source.tint as Record<string, unknown> | unknown[] | undefined;
  const tint = Array.isArray(raw) ? raw : raw ? [raw.x ?? raw.r, raw.y ?? raw.g, raw.z ?? raw.b, raw.w ?? raw.a] : [];
  return {
    opacity: Math.max(0, Math.min(1, finite(source.opacity, 1))),
    tint: [Math.max(0, finite(tint[0], 1)), Math.max(0, finite(tint[1], 1)), Math.max(0, finite(tint[2], 1)), Math.max(0, Math.min(1, finite(tint[3], 1)))],
  };
}
