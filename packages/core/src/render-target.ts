import { UNITS_PER_METRE } from "./world-units";
import { numberInRange, type ValueRange } from "./value-range";
import { CAMERA_FIELD_OF_VIEW_RANGE, DEFAULT_CAMERA_FAR_CLIP, DEFAULT_CAMERA_NEAR_CLIP } from "./project";
import { parseMapDefaultEntries } from "./map-default";
import type { GraphClassMember, SerializedGraph } from "./project";
import { normalizeUpdateRate, type UpdateRate } from "./update-rate";

/** Babylon-free render capture contracts shared by authoring and exported games. */
export const ENGINE_RENDER_TARGET_MODE_ENUM_ID = "engine:RenderTargetMode";
export const RENDER_TARGET_MODES = ["SceneColor", "DepthPass", "WorldNormal"] as const;
export type RenderTargetMode = (typeof RENDER_TARGET_MODES)[number];
export const RENDER_TARGET_MODE_LABELS: Record<RenderTargetMode, string> = {
  SceneColor: "Scene Color",
  DepthPass: "Depth Pass",
  WorldNormal: "World Normal",
};

export type RenderTargetPayload = {
  mode: RenderTargetMode;
  width: number;
  height: number;
};

/** A material sampler asset referencing the live output of a Render Target. */
export type RenderTargetTexturePayload = { renderTargetGuid: string | null };

/**
 * How a capture renders a Scene Color target: `fast` is the lightweight capture
 * pass; `highQuality` and `fullQuality` render like a camera at the capture with
 * its own view (water refraction and screen-space reflections, camera-fitted
 * shadows, ambient occlusion, volumetrics, outlines). `fullQuality` also applies
 * the scene's screen effects (tone mapping, exposure, contrast, white balance,
 * vignette, colour grading, bloom and the authored post-process stack), as a
 * camera's own image does; `highQuality` leaves them to the view that shows the
 * image, so a monitor in the world matches the scene around it. Depth Pass and
 * World Normal targets always record data with the fast pass.
 */
export const RENDER_TARGET_CAPTURE_QUALITIES = ["fast", "highQuality", "fullQuality"] as const;
export type RenderTargetCaptureQuality = (typeof RENDER_TARGET_CAPTURE_QUALITIES)[number];
export const RENDER_TARGET_CAPTURE_QUALITY_LABELS: Record<RenderTargetCaptureQuality, string> = {
  fast: "Fast",
  highQuality: "High Quality",
  fullQuality: "Full Quality",
};

export type RenderTargetCaptureProperties = {
  renderTargetGuid: string | null;
  enabled: boolean;
  captureEveryFrame: boolean;
  captureOnlyActors: boolean;
  /** Serialized actor ids; graph APIs expose live Actor references. */
  actorIds: string[];
  fieldOfView: number;
  nearClip: number;
  farClip: number;
  /** Optional in saved data; absent or unknown values load as `fast`. */
  quality: RenderTargetCaptureQuality;
  /** How often an every-frame capture redraws in Play; the editor viewport draws it every frame. */
  updateRate: UpdateRate;
};
export type RenderTargetCaptureProperty = keyof RenderTargetCaptureProperties;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function nullableGuid(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback;
}

export function createDefaultRenderTargetPayload(): RenderTargetPayload {
  return { mode: "SceneColor", width: 512, height: 512 };
}
export function normalizeRenderTargetPayload(value: unknown): RenderTargetPayload {
  const source = record(value);
  return {
    mode: (RENDER_TARGET_MODES as readonly unknown[]).includes(source.mode)
      ? source.mode as RenderTargetMode : "SceneColor",
    width: Math.round(finite(source.width, 512, 1, 4096)),
    height: Math.round(finite(source.height, 512, 1, 4096)),
  };
}
export function createDefaultRenderTargetTexturePayload(): RenderTargetTexturePayload {
  return { renderTargetGuid: null };
}
export function normalizeRenderTargetTexturePayload(value: unknown): RenderTargetTexturePayload {
  return { renderTargetGuid: nullableGuid(record(value).renderTargetGuid) };
}
export function createDefaultRenderTargetCaptureProperties(): RenderTargetCaptureProperties {
  return {
    renderTargetGuid: null,
    enabled: true,
    captureEveryFrame: true,
    captureOnlyActors: false,
    actorIds: [],
    fieldOfView: 60,
    nearClip: DEFAULT_CAMERA_NEAR_CLIP,
    farClip: DEFAULT_CAMERA_FAR_CLIP,
    quality: "fast",
    updateRate: "everyFrame",
  };
}
function normalizeRenderTargetCaptureQuality(value: unknown): RenderTargetCaptureQuality {
  return (RENDER_TARGET_CAPTURE_QUALITIES as readonly unknown[]).includes(value)
    ? value as RenderTargetCaptureQuality : "fast";
}
/** What a Render Target Capture's numbers are held to by the Inspector and by a write while the game runs.; Far Clip also stays behind Near Clip. */
export const RENDER_TARGET_CAPTURE_RANGES = {
  fieldOfView: CAMERA_FIELD_OF_VIEW_RANGE,
  nearClip: { min: 0.001 * UNITS_PER_METRE, max: 999999 * UNITS_PER_METRE },
  farClip: { min: 0.002 * UNITS_PER_METRE, max: 1000000 * UNITS_PER_METRE },
} as const satisfies Record<string, ValueRange>;

export function normalizeRenderTargetCaptureProperties(value: unknown): RenderTargetCaptureProperties {
  const source = record(value);
  const nearClip = numberInRange(source.nearClip, DEFAULT_CAMERA_NEAR_CLIP, RENDER_TARGET_CAPTURE_RANGES.nearClip);
  return {
    renderTargetGuid: nullableGuid(source.renderTargetGuid),
    enabled: source.enabled !== false,
    captureEveryFrame: source.captureEveryFrame !== false,
    captureOnlyActors: source.captureOnlyActors === true,
    actorIds: [...new Set((Array.isArray(source.actorIds) ? source.actorIds : [])
      .flatMap((entry) => { const id = nullableGuid(entry); return id ? [id] : []; }))],
    fieldOfView: numberInRange(source.fieldOfView, 60, RENDER_TARGET_CAPTURE_RANGES.fieldOfView),
    nearClip,
    farClip: Math.max(nearClip + 0.001 * UNITS_PER_METRE, numberInRange(source.farClip, DEFAULT_CAMERA_FAR_CLIP, RENDER_TARGET_CAPTURE_RANGES.farClip)),
    quality: normalizeRenderTargetCaptureQuality(source.quality),
    updateRate: normalizeUpdateRate(source.updateRate),
  };
}

/** Both authored image textures and live render output satisfy material 2D samplers. */
export function isMaterialTextureAssetType(type: string): boolean {
  return type === "Texture" || type === "RenderTargetTexture";
}

/** Asset references stored in graph defaults are part of the export dependency closure. */
export function renderTargetAssetGuidsFromGraph(graph: SerializedGraph): string[] {
  const guids = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string" && value.trim()) guids.add(value.trim());
  };
  const isTarget = (type?: string): boolean => type === "RenderTarget" || type === "RenderTargetTexture";
  const collectDefault = (row: Partial<GraphClassMember>, value: unknown, includeTexture = false): void => {
    const accepts = (type?: string): boolean => isTarget(type) || (includeTexture && type === "Texture");
    const valueRef = row.typeId === "asset" && accepts(row.typeClassId);
    if (row.container === "map") {
      for (const entry of parseMapDefaultEntries(value)) {
        if (row.keyTypeId === "asset" && accepts(row.keyTypeClassId)) add(entry.key);
        if (valueRef) add(entry.value);
      }
    } else if (valueRef && row.container === "array") {
      if (Array.isArray(value)) value.forEach(add);
    } else if (valueRef) add(value);
  };
  for (const row of graph.members ?? []) {
    if (row.kind === "variable") collectDefault(row, row.defaultValue);
  }
  for (const slice of [graph, ...Object.values(graph.functionGraphs ?? {})]) {
    for (const node of slice.nodes ?? []) {
      const pinId = node.type === "render-target.getMode" ? "target"
        : node.type === "render-target.getTextureTarget" ? "texture"
          : node.type === "variables.set" ? "value" : null;
      if (!pinId) continue;
      // The pin's authored literal, where the compiler reads it.
      const data = node.data ?? {};
      const value = data[`default:${pinId}`];
      if (node.type === "variables.set") {
        // Texture pins can carry a RenderTargetTexture, including container entries.
        collectDefault(data as Partial<GraphClassMember>, value, true);
      } else add(value);
    }
  }
  return [...guids];
}
