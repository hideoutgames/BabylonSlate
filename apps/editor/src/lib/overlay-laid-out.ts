import { useMemo } from "react";
import {
  overlayLayoutKey, resolveOverlayLayout, SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS, type OverlayEffectiveClipping, type OverlayLayoutOptions, type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { useOptionalSceneEditing } from "../context/scene-editing-context";
import { previewSceneFor } from "./prefab-preview";
import { usePrefabNestedPreview } from "./use-scene-layer-nested-preview";

const OVERLAY_CLASS_IDS: ReadonlySet<string> = new Set(SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS);

/**
 * What layout makes of a document's 2D elements, read by the Inspector where layout decides a size (Fill, Size To
 * Content): the same pure resolver and inputs the viewport lays the document out with, run on the current document.
 */
export interface OverlayLaidOut {
  /** An element's drawn width and height in layer units (`resolveOverlayLayout`'s `sizes`). */
  size(actorId: string, componentId?: string): readonly [number, number] | undefined;
  /** An element's laid-out local X and Y scale: what a Size To Content element's Scale draws. */
  scale(actorId: string, componentId?: string): readonly [number, number] | undefined;
  /**
   * What a slot container's Clipping resolves to (an Inherit one takes the container holding it): the layout's
   * `clipping`. Allow Overflow for an element that holds nothing laid out, as a container without slotted children is.
   */
  clipping(actorId: string, componentId?: string): OverlayEffectiveClipping;
  /** Layer units to pixels, for rows that store pixels (2D Text Wrap Width and Wrap Height). */
  pixelsPerUnit: number;
}

/** Lay `actors` out with `options` once and answer sizes and scales from that result. */
export function overlayLaidOut(actors: readonly SerializedActor[], options: OverlayLayoutOptions): OverlayLaidOut {
  const result = resolveOverlayLayout(actors, options);
  const laidOutById = new Map<string, SerializedActor>();
  for (const actor of result.actors) if (!laidOutById.has(actor.id)) laidOutById.set(actor.id, actor);
  const ppu = typeof options.pixelsPerUnit === "number" && options.pixelsPerUnit > 0 ? options.pixelsPerUnit : 100;
  return {
    size: (actorId, componentId) => result.sizes.get(overlayLayoutKey(actorId, componentId)),
    scale: (actorId, componentId) => {
      const actor = laidOutById.get(actorId);
      const transform = componentId ? actor?.components.find((component) => component.id === componentId)?.transform : actor?.transform;
      return transform ? [transform.scale[0], transform.scale[1]] : undefined;
    },
    clipping: (actorId, componentId) => result.entries.get(overlayLayoutKey(actorId, componentId))?.clipping ?? "overflow",
    pixelsPerUnit: ppu,
  };
}

/**
 * The laid-out sizes of `actors` (a Scene Layer's actors, or a SceneLayerActor Prefab's stand-ins), or null until the
 * viewport has registered the fonts it measures text with (an estimate is never shown). Recomputed only when the
 * actors array (the document revision) or the viewport's layout inputs change, so an Inspector render for anything
 * else lays nothing out, and an edit is reflected in the render that shows it.
 */
export function useOverlayLaidOut(actors: readonly SerializedActor[] | null | undefined): OverlayLaidOut | null {
  const options = useOptionalSceneEditing()?.overlayLayoutOptions ?? null;
  return useMemo(() => actors && options ? overlayLaidOut(actors, options) : null, [actors, options]);
}

/**
 * The laid-out sizes of a Prefab's components, keyed by component id (the stand-in actor ids `previewSceneFor` gives
 * them, which carry the components' layout blocks), as the Prefab preview lays them out, its nested preview content
 * included; null without 2D components or until the preview has registered its fonts.
 */
export function usePrefabOverlayLaidOut(components: readonly SerializedComponent[], target: { documentId: string; classId: string }): OverlayLaidOut | null {
  const options = useOptionalSceneEditing()?.overlayLayoutOptions ?? null;
  const overlay = components.some((component) => OVERLAY_CLASS_IDS.has(component.classId));
  const standIns = useMemo(() => overlay ? previewSceneFor([...components]).actors : null, [components, overlay]);
  const preview = usePrefabNestedPreview(standIns, components, { ...target, layoutOptions: options });
  return useMemo(() => options && preview ? overlayLaidOut(preview.actors, options) : null, [preview, options]);
}
