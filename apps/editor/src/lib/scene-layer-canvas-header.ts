import { normalizeSceneLayerFrameDesign } from "@haptic/core";

/**
 * The key a Scene Layer's Custom canvas size is stored under in its asset header, so a Layer Component's Source picker
 * offers a closed layer's size without loading it. Absent for any other canvas.
 */
export const SCENE_LAYER_CANVAS_HEADER_META = "canvas";

/** A frame or canvas design's Custom size in whole design pixels; null for any other size mode. */
export function customFrameSize(design: unknown): readonly [number, number] | null {
  const frame = normalizeSceneLayerFrameDesign(design);
  return frame.sizeMode === "custom" ? [Math.round(frame.customSizePx.width), Math.round(frame.customSizePx.height)] : null;
}

/** The canvas design of a Scene Layer document, as storage holds it or as its open tab does (an editor Scene). */
export function sceneLayerDocumentCanvas(content: unknown): unknown {
  const settings = (content as { settings?: { canvas?: unknown; layerCanvas?: unknown } } | null | undefined)?.settings;
  return settings?.layerCanvas ?? settings?.canvas;
}

/** A Scene Layer's `SCENE_LAYER_CANVAS_HEADER_META` value; undefined for a canvas that is not Custom. */
export function sceneLayerCanvasHeaderMeta(content: unknown): Record<string, unknown> | undefined {
  const size = customFrameSize(sceneLayerDocumentCanvas(content));
  return size ? { sizeMode: "custom", customSizePx: { width: size[0], height: size[1] } } : undefined;
}
