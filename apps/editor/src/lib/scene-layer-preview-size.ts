import {
  normalizeSceneLayerCanvasDesign,
  overlayCanvasLine,
  pixelatedExtend,
  playFramebufferSize,
  resolveOverlayCanvasSlot,
  sceneLayerDesignResolution,
  sceneLayerFitToAspect,
  sceneLayerLayoutCanvas,
  sceneLayerOutputDesignSize,
  sceneLayerPlayCanvas,
  type OverlayLayoutCanvas,
  type PlayOutputSettings,
  type SceneLayerRect,
  type SerializedActor,
  type SerializedScene,
} from "@haptic/core";
import type { SceneLayerPreviewPreset, SceneLayerPreviewSize } from "./editor-session-state";

/** The Preview Size choices in menu order, with their aspect ratios (width over height); Canvas and Custom have none. */
export const SCENE_LAYER_PREVIEW_PRESETS: ReadonlyArray<{ id: SceneLayerPreviewPreset; label: string; aspect?: number }> = [
  { id: "canvas", label: "Canvas" },
  { id: "16:9", label: "16:9", aspect: 16 / 9 },
  { id: "16:10", label: "16:10", aspect: 16 / 10 },
  { id: "4:3", label: "4:3", aspect: 4 / 3 },
  { id: "21:9", label: "21:9", aspect: 21 / 9 },
  { id: "3:2", label: "3:2", aspect: 3 / 2 },
  { id: "9:16", label: "9:16", aspect: 9 / 16 },
  { id: "custom", label: "Custom" },
];

/**
 * What Play shows on a Preview Size's screen, in design pixels (`sceneLayerOutputDesignSize` of `playFramebufferSize`,
 * so Black Bars and Pixelated upscaling count as `render` has them): Custom is a window of that many device pixels, an
 * aspect preset the design resolution widened or heightened to its shape. Canvas is no screen (null).
 */
export function sceneLayerPreviewScreenPx(size: SceneLayerPreviewSize, render: PlayOutputSettings | null | undefined): { width: number; height: number } | null {
  const resolution = sceneLayerDesignResolution(render);
  const aspect = SCENE_LAYER_PREVIEW_PRESETS.find((entry) => entry.id === size.preset)?.aspect;
  const screen = size.preset === "custom"
    ? { width: Math.max(1, size.custom.width), height: Math.max(1, size.custom.height) }
    : aspect ? sceneLayerFitToAspect(resolution, aspect) : null;
  if (!screen) return null;
  return sceneLayerOutputDesignSize(resolution, playFramebufferSize(render, null, screen) ?? screen, pixelatedExtend(render));
}

/**
 * What a Scene Layer tab lays its layer out for at a Preview Size (`resolveOverlayLayout`'s `canvas`), or null for the
 * canvas itself: the view Play shows on that screen with the project's `render` settings (`sceneLayerLayoutCanvas`). A
 * Desired canvas measures its content, so it previews only itself.
 */
export function sceneLayerPreviewCanvas(scene: Pick<SerializedScene, "settings">, render: PlayOutputSettings | null | undefined, size: SceneLayerPreviewSize): OverlayLayoutCanvas | null {
  const design = normalizeSceneLayerCanvasDesign(scene.settings.layerCanvas);
  if (design.sizeMode === "desired") return null;
  const screen = sceneLayerPreviewScreenPx(size, render);
  if (!screen) return null;
  return sceneLayerLayoutCanvas(sceneLayerPlayCanvas(design, { resolution: sceneLayerDesignResolution(render) }, null), design, screen);
}

/**
 * The anchor points of the selected top-level actors on `rect` (the view a Preview Size shows, else the canvas), each
 * distinct corner of each element's anchors once (one for a point anchor, two for a stretch on one axis, four for
 * both). The viewport marks each with a cross of a fixed on-screen size.
 */
export function sceneLayerAnchorPoints(actors: readonly SerializedActor[], rootAnchor: Parameters<typeof resolveOverlayCanvasSlot>[1],
  rect: SceneLayerRect): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const actor of actors) {
    const slot = resolveOverlayCanvasSlot(actor.canvasSlot, rootAnchor);
    for (const fx of new Set([slot.anchorMin[0], slot.anchorMax[0]])) {
      for (const fy of new Set([slot.anchorMin[1], slot.anchorMax[1]])) {
        const x = overlayCanvasLine(rect, 0, fx), y = overlayCanvasLine(rect, 1, fy), key = `${x},${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        points.push([x, y]);
      }
    }
  }
  return points;
}
