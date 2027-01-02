import type { Scene } from "@babylonjs/core/scene";
import type { RenderSettings } from "@haptic/core";

/** What a view's graph can draw without, in the names the editor shows. */
const FEATURE_NAMES = {
  multisampling: "MSAA",
  postProcessPasses: "Post-Process Passes",
  reflections: "Real-Time Reflections",
  screenShadows: "Screen-Space Shadows",
  volumetricLighting: "Volumetric Fog",
  ambientOcclusion: "Ambient Occlusion",
  outlines: "Outlines",
  waterSceneCopy: "Water Refraction and Screen-Space Water Reflections",
  sceneColor: "Scene Color in Surface Materials",
  sceneDepth: "Scene Depth and Depth Fade in Surface Materials",
  pixelArt: "Pixel Art",
} as const;
export type ShortfallFeature = keyof typeof FEATURE_NAMES;

/** One reservation the Engine's ledger refused, and what the view draws without for it. */
export interface RenderTargetShortfall {
  features: readonly ShortfallFeature[];
  /** What the refused targets asked for, and the room the ledger had then. */
  bytes: number;
  free: number;
}

const shortfalls = new WeakMap<Scene, readonly RenderTargetShortfall[]>();
const NONE: readonly RenderTargetShortfall[] = [];

/** What the Scene's own view (never an auxiliary one) leaves out as its graph is built; the same array until it is built again. */
export function sceneRenderTargetShortfalls(scene: Scene): readonly RenderTargetShortfall[] {
  return shortfalls.get(scene) ?? NONE;
}

const MIB = 1024 ** 2;

/** `where`: the one picture that leaves them out, where it is not the view. */
export function describeShortfalls(list: readonly RenderTargetShortfall[], where?: string): string {
  return `Left out for lack of render memory: ${list.map(({ features, bytes, free }) =>
    `${features.map((feature) => FEATURE_NAMES[feature]).join(", ")}${where ? ` in "${where}"` : ""} (needs ${Math.ceil(bytes / MIB)} MiB, ${Math.floor(free / MIB)} MiB free)`).join("; ")}.`;
}

/** Records what the graph just built leaves out, for the Scene's readers. */
export function recordShortfalls(scene: Scene, list: readonly RenderTargetShortfall[]): void {
  if (list.length) shortfalls.set(scene, list);
  else shortfalls.delete(scene);
}

/** Warns once for each set of features a view starts to leave out: a resize asks for other bytes each time. */
export function warnShortfalls(list: readonly RenderTargetShortfall[], previous: readonly RenderTargetShortfall[]): void {
  const key = (from: readonly RenderTargetShortfall[]) => from.flatMap(({ features }) => features).join();
  if (list.length && key(list) !== key(previous)) console.warn(`[render] ${describeShortfalls(list)}`);
}

/** `render` as the view draws it: every setting of a feature left out reads off. */
export function withoutShortfalls(render: RenderSettings, list: readonly RenderTargetShortfall[]): RenderSettings {
  if (!list.length) return render;
  const out = new Set(list.flatMap(({ features }) => features));
  const { effects, shadows, cel, antiAliasing, quality, pixelArt } = render;
  const off = <T extends { enabled: boolean }>(feature: ShortfallFeature, block: T): T => out.has(feature) ? { ...block, enabled: false } : block;
  return {
    ...render,
    ...(effects ? { effects: {
      ...effects,
      ambientOcclusion: off("ambientOcclusion", effects.ambientOcclusion),
      reflections: off("reflections", effects.reflections),
      volumetricLighting: off("volumetricLighting", effects.volumetricLighting),
    } } : {}),
    ...(shadows && out.has("screenShadows") ? { shadows: { ...shadows, screenShadows: "off" as const } } : {}),
    ...(cel && out.has("outlines") ? { cel: { ...cel, outlinesEnabled: false } } : {}),
    ...(pixelArt && out.has("pixelArt") ? { pixelArt: { ...pixelArt, enabled: false } } : {}),
    ...(pixelArt && out.has("outlines") && !out.has("pixelArt") ? { pixelArt: { ...pixelArt, outlinesEnabled: false } } : {}),
    ...(antiAliasing && out.has("multisampling") ? { antiAliasing: { ...antiAliasing, method: "off" as const } } : {}),
    ...(quality && out.has("waterSceneCopy") ? { quality: { ...quality, water: {
      ...quality.water, refraction: false, reflections: quality.water.reflections === "screenSpace" ? "sky" as const : quality.water.reflections,
    } } } : {}),
  };
}
