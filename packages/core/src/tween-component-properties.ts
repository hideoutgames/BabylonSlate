import { isOverlayScrollClass } from "./overlay-containers";
import { isOverlayLayoutClass } from "./overlay-layout";
import { supportsOverlayOpacity, supportsOverlayVisualStyle } from "./overlay-visual-style";
import type { TweenValueType } from "./tween";

const TEXT_CLASSES: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);
const isTextClass = (classId: string): boolean => TEXT_CLASSES.has(classId);

/**
 * The 2D component properties the Tween nodes animate, each with its value type and the component classes that have
 * it. The nodes' Targets and the runtime both read it, so a Target offers what the runtime can tween.
 */
export const COMPONENT_TWEEN_PROPERTIES: Readonly<Record<string, { type: TweenValueType; takes: (componentClassId: string) => boolean }>> = {
  "overlay.opacity": { type: "float", takes: supportsOverlayOpacity },
  "overlay.tint": { type: "color", takes: supportsOverlayVisualStyle },
  "scroll.offset": { type: "vec2", takes: isOverlayScrollClass },
  "layout.size": { type: "vec2", takes: isOverlayLayoutClass },
  "text.fontSize": { type: "float", takes: isTextClass },
  "text.color": { type: "color", takes: isTextClass },
  "text.outline": { type: "float", takes: isTextClass },
  "text.outlineColor": { type: "color", takes: isTextClass },
  "text.wrapSize": { type: "vec2", takes: isTextClass },
};
