import { normalizeRenderTransform, renderTransformOf, type RenderTransform2D, type TweenValueType } from "@haptic/core";
import { Actor, ActorComponent } from "@haptic/object-model";
import type { ScriptHostServices } from "./script-host-services";

/** What Set Render Translation / Rotation / Scale / Shear / Pivot and their tweens write, and the value type each takes. */
export const RENDER_TRANSFORM_CHANNEL_TYPES = {
  translation: "vec2", rotation: "float", scale: "vec2", shear: "vec2", pivot: "vec2",
} as const satisfies Record<keyof RenderTransform2D, TweenValueType>;
export type RenderTransformChannel = keyof typeof RENDER_TRANSFORM_CHANNEL_TYPES;

/** The script form of a render transform: vectors as `{ x, y }`, rotation and shear in degrees. */
export interface ScriptRenderTransform {
  translation: { x: number; y: number };
  rotation: number;
  scale: { x: number; y: number };
  shear: { x: number; y: number };
  pivot: { x: number; y: number };
}

/** A live Scene Layer actor, or a live component of one: what a render transform can be set on. */
export function renderTransformTarget(target: unknown): Actor | ActorComponent | null {
  if (target instanceof Actor) return !target.destroyed && target.sceneLayerId ? target : null;
  if (target instanceof ActorComponent) {
    const owner = target.owner;
    return !target.destroyed && owner && !owner.destroyed && owner.sceneLayerId ? target : null;
  }
  return null;
}

const vector = ([x, y]: readonly [number, number]) => ({ x, y });

/** The target's render transform in script form (defaults for a target that has none). */
export function scriptRenderTransform(target: unknown): ScriptRenderTransform {
  const object = renderTransformTarget(target);
  const transform = renderTransformOf(object?.getVariable("renderTransform"));
  return {
    translation: vector(transform.translation), rotation: transform.rotation, scale: vector(transform.scale),
    shear: vector(transform.shear), pivot: vector(transform.pivot),
  };
}

const pair = (value: unknown): [unknown, unknown] | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const source = value as { x?: unknown; y?: unknown };
  return [source.x, source.y];
};

/**
 * Write some of a target's render transform values (vectors as `{ x, y }`, values that are not finite keep the
 * current ones). The variable holds the normalized block, or is cleared at defaults; an unchanged value writes
 * nothing. The renderer hears it from the next publish (`SceneLayerRenderTransforms`): no layout, no rebuild.
 */
export function writeRenderTransform(target: unknown, patch: Partial<Record<RenderTransformChannel, unknown>>, services: Pick<ScriptHostServices, "noteRenderTransform">): boolean {
  const object = renderTransformTarget(target);
  if (!object) return false;
  const stored = object.getVariable("renderTransform");
  const current = renderTransformOf(stored);
  const next: Record<string, unknown> = { ...current };
  for (const [channel, value] of Object.entries(patch) as Array<[RenderTransformChannel, unknown]>) {
    if (value === undefined) continue;
    if (channel === "rotation") {
      if (typeof value === "number" && Number.isFinite(value)) next.rotation = value;
      continue;
    }
    const values = pair(value);
    if (!values) continue;
    const previous = current[channel];
    next[channel] = values.map((entry, index) => typeof entry === "number" && Number.isFinite(entry) ? entry : previous[index]);
  }
  const normalized = normalizeRenderTransform(next);
  if (JSON.stringify(normalized) === JSON.stringify(normalizeRenderTransform(stored))) return false;
  object.setVariable("renderTransform", normalized);
  services.noteRenderTransform?.(object);
  return true;
}
