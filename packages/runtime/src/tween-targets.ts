import {
  humanizePropertyLabel, isOverlayLayoutClass, isOverlayScrollClass, parseOverlayLayoutProperties, supportsOverlayOpacity, supportsOverlayVisualStyle,
  type TweenValueType,
} from "@haptic/core";
import { Actor, ActorComponent, EngineObject, LayerCamera, engineScriptApiFor } from "@haptic/object-model";
import { RENDER_TRANSFORM_CHANNEL_TYPES, renderTransformTarget, writeRenderTransform, type RenderTransformChannel } from "./render-transform-writes";
import { unchangedComponentWrite } from "./runtime-property-writes";
import type { ScriptHostServices } from "./script-host";
import type { TweenReference } from "./tween-runtime";
import { applyTweenTransform, tweenWorldTransformDepth, type TweenTransformChannel } from "./tween-transforms";

const textClasses = new Set(["2DTextComponent", "2DRichTextComponent"]);
const transformChannels = ["position", "rotation", "scale", "transform"] as const;
const propertyTypes: Record<string, TweenValueType> = {
  "overlay.opacity": "float", "overlay.tint": "color",
  "scroll.offset": "vec2", "layout.size": "vec2", "text.fontSize": "float",
  "text.color": "color", "text.outline": "float", "text.outlineColor": "color", "text.wrapSize": "vec2",
};

const layerCameraTypes: Record<string, TweenValueType> = {
  "layerCamera.location": "vec2", "layerCamera.rotation": "float", "layerCamera.zoom": "float",
};

/** Preserve native array storage while user variables retain their authored value shape. */
export function tweenStorageValue(target: EngineObject, key: string, value: unknown): unknown {
  if (key === "opacity" && supportsOverlayOpacity(target.classId) && typeof value === "number") {
    return Math.min(1, Math.max(0, value));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const v = value as Record<string, unknown>;
  const native = engineScriptApiFor(target.classId)?.variables?.find((entry) => entry.propertyKey === key);
  const previous = target.getVariable(key);
  if (native?.typeId === "color" || Array.isArray(previous)) {
    const count = Array.isArray(previous) ? previous.length :
      key === "color" || key === "outlineColor" ? 3 : 4;
    if (["x", "y", "z", "w"].slice(0, count).every((axis) => typeof v[axis] === "number")) {
      return [v.x, v.y, v.z, v.w].slice(0, count);
    }
  }
  return value;
}

/** What a property tween acts on, as its node's Target says: by property, else by its kind (`text` for `text.fontSize`). */
const TWEEN_TARGETS: Readonly<Record<string, string>> = {
  actor: "an actor",
  component: "a component with a transform (Movement components have none)",
  "overlay.opacity": "a 2D component with opacity",
  "overlay.tint": "a 2D component with a tint",
  scroll: "a 2D Scroll Box, 2D Virtualized List or 2D Virtualized Grid component",
  layout: "a 2D layout component with a Fixed width or height",
  text: "a 2D Text or 2D Rich Text component",
  renderTransform: "a Scene Layer actor or one of its components",
  layerCamera: "a Layer Camera",
};

/**
 * The warning for a property tween given a live object it cannot tween (`propertyTweenReference` is null): the tween
 * is cancelled, as its node's Target says, so its node never runs Completed and code awaiting it stops there.
 */
export function unsupportedTweenTargetMessage(target: EngineObject, property: string): string {
  const actor = target instanceof ActorComponent ? target.owner : target instanceof Actor ? target : null;
  const name = actor?.getVariable("name");
  const actorLabel = actor ? `"${typeof name === "string" && name.trim() ? name : actor.classId}"` : "";
  const label = target instanceof ActorComponent
    ? `the ${humanizePropertyLabel(target.classId.replace(/Component$/, ""))} component${actor ? ` of ${actorLabel}` : ""}`
    : actorLabel || `a ${humanizePropertyLabel(target.classId)}`;
  const takes = TWEEN_TARGETS[property] ?? TWEEN_TARGETS[property.split(".")[0]!] ?? "an object it can tween";
  return `Tween cancelled: ${label} is not ${takes}.`;
}

export function isReadOnlyTweenProperty(target: EngineObject, key: string): boolean {
  return engineScriptApiFor(target.classId)?.variables?.some((entry) => entry.propertyKey === key && entry.getOnly) === true;
}

/** Bind a named operation once, while reading its live parent/layout on each write. */
export function propertyTweenReference(
  target: unknown, property: string, type: TweenValueType, space: unknown, services: ScriptHostServices,
): TweenReference | null {
  const [kind, channel] = property.split(".");
  if ((kind === "actor" || kind === "component") && transformChannels.includes(channel as TweenTransformChannel)) {
    if (kind === "actor" ? !(target instanceof Actor) : !(target instanceof ActorComponent)) return null;
    const object = target as Actor | ActorComponent;
    if (object instanceof ActorComponent && object.classId === "MovementComponent") return null;
    const expected = channel === "rotation" ? "rotator" : channel === "transform" ? "transform" : "vec3";
    if (type !== expected) return null;
    const world = space === "world" || space === 1;
    const findActor = (id: string) => services.findActor?.(id);
    return {
      identity: object, property, owner: object,
      channels: (channel === "transform" ? ["position", "rotation", "scale"] : [channel!]).map((name) => `transform:${name}`),
      ...(world ? { worldTransformDepth: () => tweenWorldTransformDepth(object, findActor) ?? Number.POSITIVE_INFINITY } : {}),
      set(value) {
        if (!applyTweenTransform(object, channel as TweenTransformChannel, value,
          world ? "world" : "local", findActor)) return false;
        if (object instanceof Actor) services.teleportActor?.(object);
        else services.refreshComponent?.(object, "transform");
      },
    };
  }
  if (kind === "layerCamera") {
    if (!(target instanceof LayerCamera) || layerCameraTypes[property] !== type) return null;
    // The same channel as a Tween on its Get Camera Location / Rotation / Zoom, so the newer one wins.
    return {
      identity: target, property, owner: target, channels: [`variable:${channel}`],
      set(value) {
        const vector = value as { x: number; y: number };
        services.setLayerCamera?.(target, channel === "location" ? { x: vector.x, y: vector.y } : { [channel!]: value });
      },
    };
  }
  if (kind === "renderTransform") {
    const object = renderTransformTarget(target);
    const expected = RENDER_TRANSFORM_CHANNEL_TYPES[channel as RenderTransformChannel];
    if (!object || !expected || expected !== type) return null;
    return {
      identity: object, property, owner: object, channels: [`variable:renderTransform.${channel}`],
      set(value) { writeRenderTransform(object, { [channel!]: value }, services); },
    };
  }
  // A 2D Scroll Box Actor (its Target accepts the default actors) tweens its scroll box.
  if (property === "scroll.offset" && target instanceof Actor) {
    const scrollBox = target.components.find((component) => isOverlayScrollClass(component.classId) && !component.destroyed);
    return scrollBox ? propertyTweenReference(scrollBox, property, type, space, services) : null;
  }
  if (!(target instanceof ActorComponent) || propertyTypes[property] !== type) return null;
  let keys: string[];
  switch (property) {
    case "overlay.opacity":
      if (!supportsOverlayOpacity(target.classId)) return null;
      keys = ["opacity"];
      break;
    case "overlay.tint":
      if (!supportsOverlayVisualStyle(target.classId)) return null;
      keys = ["tint"];
      break;
    case "scroll.offset":
      if (!isOverlayScrollClass(target.classId)) return null;
      keys = ["scrollX", "scrollY"];
      break;
    case "layout.size":
      if (!isOverlayLayoutClass(target.classId)) return null;
      {
        const layout = parseOverlayLayoutProperties(Object.fromEntries(target.variables), target.classId);
        if (layout.widthMode !== "fixed" && layout.heightMode !== "fixed") return null;
      }
      keys = ["width", "height"];
      break;
    default:
      if (!textClasses.has(target.classId)) return null;
      keys = property === "text.wrapSize" ? ["wrapWidth", "wrapHeight"] :
        [property === "text.fontSize" ? "size" : property.slice(5)];
  }
  return {
    identity: target, property, owner: target, channels: keys.map((key) => `variable:${key}`),
    set(value) {
      // A step that leaves every key as it is (a held end value) sends nothing.
      let changed = false;
      const store = (key: string, stored: unknown) => {
        // Over a size layout gave it (a text's wraps), a step writes the authored value.
        const sized = target.releaseLayoutSize(key);
        if (!sized && unchangedComponentWrite(target, key, target.getVariable(key), stored)) return;
        target.setVariable(key, stored);
        changed = true;
      };
      if (keys.length === 2) {
        const vector = value as { x: number; y: number };
        const dimensions = [vector.x, vector.y];
        const layout = property === "layout.size" ? parseOverlayLayoutProperties(Object.fromEntries(target.variables), target.classId) : null;
        if (layout && layout.widthMode !== "fixed" && layout.heightMode !== "fixed") return false;
        for (let index = 0; index < 2; index++) {
          if (layout && (index === 0 ? layout.widthMode : layout.heightMode) !== "fixed") continue;
          store(keys[index]!, Math.max(0, dimensions[index]!));
        }
      } else {
        const key = keys[0]!;
        const normalized = key === "opacity" ? Math.min(1, Math.max(0, value as number)) :
          key === "size" ? Math.max(Number.EPSILON, value as number) :
          key === "outline" ? Math.max(0, value as number) : value;
        store(key, tweenStorageValue(target, key, normalized));
      }
      if (changed) services.refreshComponent?.(target, keys.length === 1 ? keys[0] : property);
    },
  };
}
