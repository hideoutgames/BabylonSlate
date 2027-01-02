import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreatePlane, CreatePlaneVertexData } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Observer } from "@babylonjs/core/Misc/observable";
import { Scene } from "@babylonjs/core/scene";
import type { Nullable } from "@babylonjs/core/types";
import {
  parseSceneLayerHitTest,
  parseText2DLetterPoses,
  parseText2DProperties,
  resolveText2DRenderer,
  text2DCharacterReveal,
  text2DCharacterStarted,
  text2DLetterPoseAt,
  text2DRevealTimelineFrom,
  type RichTextStyle,
  type SceneLayerHitTest,
  type Text2DProperties,
  type Text2DRenderer,
  type Text2DRevealTimeline,
  text2DEffectiveFontGuid,
  text2DGlyphMetrics,
  text2DPixelScaleOf,
  type Text2DMsdfAtlas,
} from "@haptic/core";
import { applyAlbedoTexture, type MeshAssetContext } from "./mesh-assets";
import {
  BitmapAllocationLimitError,
  bitmapGlyphKey,
  canvasText2DFontSource,
  DEFAULT_BITMAP_WORKING_BYTES,
  bitmapGlyphRasterScale,
  measureBitmapGlyph,
  planBitmapGlyphAtlas,
  measurePixelGlyph,
  pixelGlyphKey,
  rasterizeBitmapGlyph,
  rasterizePixelGlyph,
  resolveText2DFont,
  type BitmapAllocationLimits,
  type BitmapCanvasScratch,
  type BitmapGlyphCell,
  type BitmapGlyphMeasurement,
} from "./text2d-bitmap";
import { VisualBundle } from "./visual-bundle";
import { materialRestore, setUnlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";
import { bindTextMaterialGlyph } from "./text-material-block";
import { glyphBatchPenBox, glyphBatchVertexData, glyphPlanePositions, writeGlyphBatchPositions, writeGlyphBatchUvs, type GlyphBatchQuad } from "./text2d-glyph-batch";
import { parsedText2DMsdfAtlas, text2DMsdfPairJson } from "./text2d-layout-fonts";
import { sceneGlyphAtlas, type AtlasGlyph, type GlyphAtlasPage } from "./text2d-glyph-atlas";
import { overlayHardCutouts } from "./overlay-paint-order";
import { applyOverlayVisualStyle, setOverlayLetterTint } from "./overlay-visual-style";
import {
  combineText2DEffects,
  layoutText2DFromProperties,
  text2DRevealedBlockShift,
  text2DRevealedLineShift,
  type GlyphMetricsProvider,
  type Text2DEffectContext,
  type Text2DLayoutItem,
  type Text2DLayout,
} from "./text2d-layout";
import { ObjectTable } from "./object-table";

export type Text2DMeshOptions = {
  rich?: boolean;
  metrics?: GlyphMetricsProvider;
  isPaused?: () => boolean;
  bitmapLimits?: Partial<BitmapAllocationLimits>;
  /** What the text is a part of (a control's label): its style takes the Opacity this inherits (`applyOverlayVisualStyle`). */
  parent?: Mesh;
  /** The live text this one replaces: its letter effects go on from where that one's stand, instead of starting over. */
  replaces?: Mesh;
};

export type Text2DAssetContext = MeshAssetContext & {
  fontMsdfJson?: ReadonlyMap<string, Uint8Array>;
  fontMsdfPng?: ReadonlyMap<string, Uint8Array | Blob>;
  paused?: boolean;
};

const textMaterialVisuals = new ObjectTable<Mesh, { guid: string | null; glyphs: Array<{ mesh: Mesh; restore: () => void }> }>();
const appearVisuals = new WeakMap<Mesh, (progress: number) => void>();
const letterPoseVisuals = new WeakMap<Mesh, (poses: ArrayLike<number>) => void>();
/** Seconds each text's letter effects ([wave], [shake] …) have run. */
const effectSeconds = new WeakMap<Mesh, number>();
const textLayouts = new ObjectTable<Mesh, Text2DLayout>();

/**
 * One batch mesh of a text: the glyphs that share `key` (`glyphBatchKey`), as the quads it last drew, and the vertices
 * its buffers were last given, written over while it has as many glyphs.
 */
type GlyphBatch = { key: string; mesh: Mesh; quads: GlyphBatchQuad[]; positions: Float32Array; uvs: Float32Array };

const NO_VERTICES = new Float32Array(0);

/**
 * What a built text owns and was built for, by its root: what `updateText2DMesh` must find unchanged to redraw the
 * text with the meshes, materials and atlas texture it has.
 */
type Text2DBuild = {
  name: string;
  rich: boolean;
  materialGuid: string | null;
  renderer: Text2DRenderer;
  fontGuid: string | null;
  atlasGuid: string | null;
  fontStack: string;
  /** The font's Pixel Size while it draws as a pixel font, else 0. */
  pixelSize: number;
  hitTest: SceneLayerHitTest;
  /** `release` lets go of the atlas glyphs the text holds now. */
  held: { release: () => void };
  /** In creation order, which is the order of each batch's first glyph. */
  batches: GlyphBatch[];
  /** Glyphs, images and underlines drawn as a plane each. */
  planes: number;
  wrapW: number;
  wrapH: number;
};
const text2DBuilds = new ObjectTable<Mesh, Text2DBuild>();

/** Measured glyph layout retained for native SceneLayer text editing feedback. */
export function text2DMeshLayout(mesh: Mesh): Text2DLayout | undefined { return textLayouts.get(mesh); }

/** Apply a simulation-owned reveal sample without rebuilding glyphs or atlases. */
export function updateText2DAppear(mesh: Mesh, progress: number): void {
  if (!mesh.isDisposed() && Number.isFinite(progress)) {
    appearVisuals.get(mesh)?.(Math.min(1, Math.max(0, progress)));
  }
}

/** Apply the simulation's scripted letter poses (`TEXT2D_LETTER_POSE_STRIDE` numbers per character) without rebuilding. */
export function updateText2DLetterPoses(mesh: Mesh, poses: ArrayLike<number>): void {
  if (!mesh.isDisposed()) letterPoseVisuals.get(mesh)?.(poses);
}

/** Rebind hot-reloaded Text graphs without replacing the atlas or layout. */
export function refreshText2DMaterials(root: Mesh, assets?: MeshAssetContext): void {
  for (const visual of [root, ...root.getChildMeshes()]) {
    if (!(visual instanceof Mesh)) continue;
    const entry = textMaterialVisuals.get(visual);
    if (!entry) continue;
    const material = entry.guid ? assets?.resolveMaterial?.(entry.guid, { scene: visual.getScene(), unlit: true }) : null;
    const accepted = material?.metadata?.materialDomain === "text" ? material : null;
    for (const glyph of entry.glyphs) {
      if (accepted) glyph.mesh.material = accepted;
      else glyph.restore();
    }
  }
}

/** CPU restoration data plus native bitmap storage kept during replacement. */
export function text2DBitmapBytes(root: Mesh | undefined): number {
  if (!root) return 0;
  return [root, ...root.getChildMeshes()].reduce((total, mesh) => {
    const bytes = (mesh.metadata as { text2dBitmapBytes?: number } | null)?.text2dBitmapBytes ?? 0;
    return total + bytes;
  }, 0);
}

export type MsdfAtlas = Text2DMsdfAtlas;

/** Italic MSDF glyphs lean by a quarter of their height about their baseline, as a canvas obliques a face it lacks the italic of. */
export const MSDF_ITALIC_SHEAR = 0.25;
/**
 * How far bold MSDF glyphs grow past their edge on every side, in em: the field's edge moves out by this much, as a
 * canvas emboldens a face it lacks the bold of. Stems thicken and advances stay the atlas's.
 */
export const MSDF_BOLD_EM = 0.02;
const loggedMsdfFallback = new Set<string>();
const loggedMsdfOutlineLimit = new Set<string>();

/** What an MSDF glyph's binding draws its field with: distance range in atlas texels, and outline and weight in field units. */
export type MsdfField = { distanceRange: number; stroke: number; weight: number };

/**
 * An MSDF style's outline and bold weight in the atlas's field units, from text pixels: the field holds the distance to
 * the edge over `distanceRange` atlas texels (half on either side), so a pixel at the size Bitmap draws is
 * 1 / (range x pixels per texel) of it, and an outline `outline` pixels wide matches Bitmap's, which strokes that far
 * past the glyph at every size and scale. The field reaches only half its range past the edge: weight and outline
 * together are held half a pixel inside that (`text2DMsdfOutlineLimit`), and a wider outline draws at the limit with a
 * one-time warning per Font.
 */
export function msdfFieldOf(atlas: MsdfAtlas, style: Pick<RichTextStyle, "size" | "outline" | "bold">, fontGuid?: string | null): MsdfField {
  const size = Math.max(1, Math.round(style.size)), texel = size / atlas.size;
  const perPixel = 1 / (atlas.distanceRange * texel);
  const reach = text2DMsdfOutlineLimit(atlas, size);
  const weightPx = style.bold ? Math.min(MSDF_BOLD_EM * size, reach) : 0;
  const wanted = Math.max(0, style.outline);
  const outlinePx = Math.min(wanted, Math.max(0, reach - weightPx));
  if (wanted > outlinePx + 1e-6) warnMsdfOutlineLimit(fontGuid ?? null, wanted, outlinePx, size);
  return { distanceRange: atlas.distanceRange, stroke: outlinePx * perPixel, weight: weightPx * perPixel };
}

/** The widest outline and bold together, in text pixels, an MSDF atlas draws at `size` px: half its distance range less half a pixel for the antialiased edge. */
export function text2DMsdfOutlineLimit(atlas: Pick<MsdfAtlas, "distanceRange" | "size">, size: number): number {
  return Math.max(0, atlas.distanceRange * (Math.max(1, Math.round(size)) / atlas.size) / 2 - 0.5);
}

function warnMsdfOutlineLimit(fontGuid: string | null, wanted: number, drawn: number, size: number): void {
  const key = fontGuid ?? "";
  if (loggedMsdfOutlineLimit.has(key)) return;
  loggedMsdfOutlineLimit.add(key);
  console.warn(`[render] 2D text MSDF outline ${wanted}px is wider than the Font's atlas can draw at ${size}px; drawn at ${Math.round(drawn * 100) / 100}px. Use Bitmap, or an atlas with a larger distance range.`);
}

/**
 * Glyph metrics as layout computes them (`text2DGlyphMetrics`, the same numbers the editor's and Play's layout read),
 * with each bitmap glyph's ink bounds from its rasterized cell once it has one; ink places inline images and never
 * changes a size.
 */
function inkedMetrics(base: GlyphMetricsProvider, ink: (ch: string, style: RichTextStyle) => { top: number; bottom: number } | undefined): GlyphMetricsProvider {
  return {
    measureGlyph(ch, style) {
      const metrics = base.measureGlyph(ch, style);
      if (metrics.source !== "bitmap" || !ch.trim()) return metrics;
      const bounds = ink(ch, style);
      return bounds ? { ...metrics, inkBounds: bounds } : metrics;
    },
    measureImage: base.measureImage.bind(base),
  };
}

/**
 * Moves every quad so its edges fall on whole design pixels (layer units); a line's quads share their offset, so
 * spacing is kept.
 */
function snapLayoutToPixels(layout: Text2DLayout): Text2DLayout {
  const snap = (edge: number) => Math.round(edge);
  return {
    ...layout,
    items: layout.items.map((item) => {
      const x = snap(item.x - item.width / 2) + item.width / 2;
      return { ...item, x, penX: item.kind === "underline" ? 0 : item.penX + x - item.x, y: snap(item.y - item.height / 2) + item.height / 2 };
    }),
  };
}

/** Text glyphs draw from both sides, fogged with the world. */
const TEXT_GLYPH: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: true, role: "world" };
const TEXT_SOLID: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: true, role: "world" };
/**
 * MSDF glyphs keep the look of the shader they replaced: exact display colours (a tilemap atlas's image processing,
 * still decoded for a Scene Linear stage), no fog, blended by their coverage.
 */
const TEXT_MSDF: UnlitMaterialKey = { textured: true, msdf: true, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" };

/** An MSDF glyph style: its fill and outline over the atlas's distance field; coverage below 0.01 is discarded. */
function msdfGlyphBinding(atlas: BaseTexture, style: RichTextStyle, field: MsdfField): UnlitBinding {
  return {
    texture: atlas, color: [style.color[0], style.color[1], style.color[2]], alpha: 1, cutoff: 0.01, blend: true, textureAlpha: false, msdf: {
      strokeColor: [style.outlineColor[0], style.outlineColor[1], style.outlineColor[2]], strokeWidth: field.stroke,
      distanceRange: field.distanceRange, weight: field.weight,
    },
  };
}

/** A bitmap glyph: its atlas's colour and coverage, cut out at 0.4 unless the text fades in. */
function bitmapGlyphBinding(atlas: Texture, fade: boolean): UnlitBinding {
  atlas.hasAlpha = true;
  return { texture: atlas, color: [1, 1, 1], alpha: 1, cutoff: fade ? 0 : 0.4, blend: fade, textureAlpha: true };
}

/** A solid glyph, underline or image placeholder: its colour (display space), blended while the text fades in. */
function solidGlyphBinding(color: readonly [number, number, number], fade: boolean): UnlitBinding {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    texture: null, color: [clamp(color[0]), clamp(color[1]), clamp(color[2])], alpha: 1, cutoff: 0, blend: fade, textureAlpha: false,
  };
}

function msdfAtlasTexture(
  scene: Scene,
  fontGuid: string,
  png: Uint8Array | Blob,
  assets?: Text2DAssetContext,
): import("./resource-cache").ResourceLease<BaseTexture> | null {
  if (!assets?.resourceCache) return null;
  return assets.resourceCache.acquireTexture(
    `font-msdf-png:${fontGuid}`,
    scene.getEngine(),
    png,
    {
      noMipmap: true,
      samplingMode: Texture.BILINEAR_SAMPLINGMODE,
      // Glyph UVs count V up from the page's bottom row (`text2DGlyphMetrics`), the image's first row at V 1, as an
      // msdf-bmfont page's glyph rows (Y down from its top) need. Unflipped, every glyph sampled the mirrored rows.
      invertY: true,
    },
  );
}

function applyGlyphUvs(
  mesh: Mesh,
  uvs: { u0: number; v0: number; u1: number; v1: number } | undefined,
): void {
  if (!uvs) return;
  mesh.setVerticesData(VertexBuffer.UVKind, [
    uvs.u0,
    uvs.v0,
    uvs.u1,
    uvs.v0,
    uvs.u1,
    uvs.v1,
    uvs.u0,
    uvs.v1,
  ]);
}

function warnMsdfFallback(fontGuid: string | null): void {
  const key = fontGuid ?? "";
  if (loggedMsdfFallback.has(key)) return;
  loggedMsdfFallback.add(key);
  console.warn("[render] 2D text MSDF atlas missing; using Bitmap");
}

/** A glyph a tag animates: built-in effects sample in the renderer, `[fx]` Classes pose it from the simulation. */
function hasLetterEffects(item: Text2DLayoutItem): boolean {
  return hasBuiltInEffects(item) || Boolean(item.effects.custom?.length);
}

function hasBuiltInEffects(item: Text2DLayoutItem): boolean {
  const fx = item.effects;
  return (
    fx.shake !== 0 ||
    fx.waveSpeed !== 0 ||
    fx.waveIntensity !== 0 ||
    fx.hover !== 0 ||
    fx.rotate !== 0
  );
}

/**
 * Size to Revealed: where each line of a revealing text moves so the text lies as if only the letters that have started
 * appearing were typed (`text2DRevealedLineShift`, `text2DRevealedBlockShift`). A letter counts from the moment it
 * starts, so a fading letter never makes the text jitter. Whitespace draws nothing, so only visible letters and images
 * count: a line's revealed width ends at its last started visible one, and a line is present once one has started (the
 * block moves as that letter appears, never before it). The full layout aligns a line by all its advances, trailing
 * spaces included, so a line whose last visible letter has started takes its whole width: every offset is 0 by then,
 * and at full reveal. `snapToPixels` rounds the offsets to whole design pixels for a pixel font.
 */
function typedLines(layout: Text2DLayout, snapToPixels: boolean) {
  const unitLine = new Int32Array(layout.revealCount);
  const unitEnd = new Float64Array(layout.revealCount).fill(Number.NaN);
  /** The reveal index of each line's last visible letter or image; -1 when it has none. */
  const lastVisible = new Int32Array(layout.lines.length).fill(-1);
  for (const item of layout.items) {
    if (item.kind === "underline" || item.index >= layout.revealCount) continue;
    unitLine[item.index] = item.line;
    if (item.kind === "glyph" && !item.ch?.trim()) continue;
    unitEnd[item.index] = item.advanceEnd;
    lastVisible[item.line] = Math.max(lastVisible[item.line]!, item.index);
  }
  const revealed = new Float64Array(layout.lines.length);
  const snap = (value: number) => snapToPixels ? Math.round(value) : value;
  const typed = {
    /** By line. */
    shiftX: new Float64Array(layout.lines.length),
    shiftY: 0,
    place(progress: number, timeline: Text2DRevealTimeline) {
      typed.shiftX.fill(0);
      typed.shiftY = 0;
      if (progress >= 1) return;
      revealed.fill(0);
      let present = 0;
      // Starts never decrease along the text, so the started letters are the first ones.
      for (let index = 0; index < layout.revealCount && text2DCharacterStarted(progress, index, timeline); index++) {
        const line = unitLine[index]!;
        if (Number.isNaN(unitEnd[index]!)) continue;
        revealed[line] = index === lastVisible[line] ? layout.lines[line]!.width : unitEnd[index]!;
        present = line + 1;
      }
      // An unwrapped text's lines align in the revealed block, the box layout sizes from them (`text2DRevealedExtent`).
      let block = 0;
      for (let line = 0; line < layout.lines.length; line++) block = Math.max(block, revealed[line]!);
      for (let line = 0; line < layout.lines.length; line++) {
        typed.shiftX[line] = snap(text2DRevealedLineShift(layout, line, revealed[line]!, block));
      }
      typed.shiftY = snap(text2DRevealedBlockShift(layout, present));
    },
  };
  return typed;
}

function attachEffects(
  scene: Scene,
  parent: Mesh,
  glyphs: Array<{ mesh: Mesh; item: Text2DLayoutItem; restRotation: number }>,
  batches: readonly Mesh[],
  bundle: VisualBundle,
  properties: Text2DProperties,
  layout: Text2DLayout,
  pixel: boolean,
  isPaused?: () => boolean,
  replaces?: Mesh,
): void {
  let progress: number | undefined;
  const modes = properties.appearModes;
  const fade = modes.includes("fade");
  const scale = modes.includes("scale");
  const slide = modes.includes("slide");
  const timeline = text2DRevealTimelineFrom(layout.revealCount, layout.pauses, properties);
  const entries = glyphs.map((entry) => ({
    ...entry,
    restScale: entry.mesh.scaling.clone(),
    sample: { x: 0, y: 0, rotation: 0 },
    sampled: false,
    slideOffset: 0,
    revealVisibility: 1,
    revealScale: 1,
    typedX: 0,
    typedY: 0,
    tintR: 1,
    tintG: 1,
    tintB: 1,
  }));
  const typed = properties.appearSizeToRevealed && modes.length > 0 ? typedLines(layout, pixel) : null;
  const effectEntries = entries.filter((entry) => hasBuiltInEffects(entry.item));
  let poses: ArrayLike<number> = parseText2DLetterPoses(properties.letterPoses);
  const applyPose = (entry: (typeof entries)[number]) => {
    const { mesh, item, restRotation, restScale, sample, slideOffset } = entry;
    const pose = text2DLetterPoseAt(poses, item.index);
    const x = item.x + entry.typedX + sample.x + pose.offsetX;
    const y = item.y + entry.typedY + sample.y - slideOffset + pose.offsetY;
    const rotation = restRotation + sample.rotation + pose.rotation * Math.PI / 180;
    const scaleX = restScale.x * entry.revealScale * pose.scaleX;
    const scaleY = restScale.y * entry.revealScale * pose.scaleY;
    const visibility = entry.revealVisibility * pose.opacity;
    // Babylon marks transforms dirty even when a setter receives the same value.
    if (mesh.position.x !== x) mesh.position.x = x;
    if (mesh.position.y !== y) mesh.position.y = y;
    if (mesh.rotation.z !== rotation) mesh.rotation.z = rotation;
    if (mesh.scaling.x !== scaleX) mesh.scaling.x = scaleX;
    if (mesh.scaling.y !== scaleY) mesh.scaling.y = scaleY;
    if (mesh.visibility !== visibility) mesh.visibility = visibility;
    if (entry.tintR !== pose.tintR || entry.tintG !== pose.tintG || entry.tintB !== pose.tintB) {
      entry.tintR = pose.tintR;
      entry.tintG = pose.tintG;
      entry.tintB = pose.tintB;
      setOverlayLetterTint(mesh, pose.tintR, pose.tintG, pose.tintB);
    }
  };
  const applyReveal = (value: number) => {
    if (progress === value) return;
    progress = value;
    typed?.place(value, timeline);
    for (const entry of entries) {
      const { item } = entry;
      const reveal = text2DCharacterReveal(value, item.index, timeline, properties.appearTransition);
      entry.revealVisibility = fade ? Math.max(0, Math.min(1, reveal)) : reveal !== 0 ? 1 : 0;
      entry.revealScale = scale ? Math.max(0, reveal) : 1;
      entry.slideOffset = slide ? (1 - reveal) * item.style.size : 0;
      if (typed) {
        entry.typedX = typed.shiftX[item.line] ?? 0;
        entry.typedY = typed.shiftY;
      }
      applyPose(entry);
    }
    // Batches exist only while no reveal mode is set, and then every character
    // is hidden until the whole timeline completes, so they share one sample.
    if (batches.length > 0) {
      const visibility = text2DCharacterReveal(value, 0, timeline) !== 0 ? 1 : 0;
      for (const batch of batches) if (batch.visibility !== visibility) batch.visibility = visibility;
    }
  };
  // Continuous effects visit only tagged glyphs and reuse their last reveal pose.
  const context: Text2DEffectContext = { time: 0, index: 0, fontSize: 0, hoverPhase: 0, rotatePhase: 0 };
  const tickEffects = (time: number) => {
    const paused = isPaused?.() === true;
    context.time = time;
    for (let at = 0; at < effectEntries.length; at += 1) {
      const entry = effectEntries[at]!, { item, sample } = entry;
      // A paused glyph holds its last sample once it has one.
      if (!paused || !entry.sampled) {
        context.index = item.index;
        // The glyph's line box, the same in both renderers (an MSDF quad is its atlas cell).
        context.fontSize = item.lineHeight;
        context.hoverPhase = item.hoverPhase;
        context.rotatePhase = item.rotatePhase;
        combineText2DEffects(item.effects, context, sample);
        entry.sampled = true;
      }
      applyPose(entry);
    }
  };
  let elapsed = replaces ? effectSeconds.get(replaces) ?? 0 : 0;
  // Now, not with the first frame: this text may be replaced before one is drawn.
  effectSeconds.set(parent, elapsed);
  appearVisuals.set(parent, applyReveal);
  letterPoseVisuals.set(parent, (next) => {
    poses = parseText2DLetterPoses(next);
    for (const entry of entries) applyPose(entry);
  });
  tickEffects(elapsed);
  applyReveal(properties.appearProgress ?? (properties.appearStart === "revealed" ? 1 : 0));
  const observer: Nullable<Observer<Scene>> = effectEntries.length > 0 ? scene.onBeforeRenderObservable.add(() => {
    if (isPaused?.()) return;
    elapsed += scene.getEngine().getDeltaTime() / 1000;
    effectSeconds.set(parent, elapsed);
    tickEffects(elapsed);
  }) : null;
  bundle.cancelWith(() => {
    appearVisuals.delete(parent);
    letterPoseVisuals.delete(parent);
    if (observer) scene.onBeforeRenderObservable.remove(observer);
  });
  parent.metadata = {
    ...(parent.metadata ?? {}),
    tickText2DEffects: (time: number) => { elapsed = time; effectSeconds.set(parent, time); tickEffects(time); },
  };
}

/** What a text is drawn with and how its glyphs lie: known once it is measured, before any glyph is rasterized. */
type Text2DSetup = {
  parsed: Text2DProperties;
  rich: boolean;
  fade: boolean;
  hitTest: SceneLayerHitTest;
  fontGuid: string | null;
  /** The Font whose MSDF atlas it draws: its own, else the Default Font (`text2DEffectiveFontGuid`). */
  atlasGuid: string | null;
  png: Uint8Array | Blob | undefined;
  /** The parsed atlas while it draws MSDF. */
  msdf: MsdfAtlas | null;
  fontStack: string;
  /** Whether the font draws its own bitmap glyphs at `pixelSize`. */
  pixel: boolean;
  pixelSize: number;
  renderer: Text2DRenderer;
  /** A glyph's atlas key: a pixel font's native cell, else the canvas cell at its size. */
  glyphKey: (ch: string, style: RichTextStyle) => string;
  layout: Text2DLayout;
  /** Whether any of its glyphs draws from a bitmap cell. */
  bitmap: boolean;
};

/** A measured text. `finish` rasterizes its bitmap glyphs, the costly part, which a caller that turns the draft down skips. */
type Text2DDraft = Text2DSetup & { finish(): Text2DPlan };

/**
 * What a text build measures and rasterizes before it creates or changes anything in the Scene. It holds its bitmap
 * glyphs in the Scene's atlas (`glyphs`, by `glyphKey`) until `release`: whoever takes a plan draws with it and
 * releases it when the text goes, or releases it at once.
 */
type Text2DPlan = Text2DSetup & {
  glyphs: ReadonlyMap<string, TextLetter>;
  /** The texels its glyphs hold, as bytes on the CPU and the GPU. */
  bitmapBytes: number;
  release: () => void;
  wrapW: number;
  wrapH: number;
};

/** A letter a text draws from a bitmap cell, once for every look it has in the text. */
type TextLetter = {
  ch: string;
  style: RichTextStyle;
  measured: BitmapGlyphMeasurement;
  /** A pixel font's own cell measured it (the canvas's otherwise). */
  native: boolean;
  /** Rasterized, and placed in the Scene's atlas, once the text is finished. */
  cell: BitmapGlyphCell | null;
  glyph: AtlasGlyph | null;
};

/**
 * Measures the text, lays it out and checks its bitmap glyphs against the allocation limits, as an atlas of its own
 * would need them; `finish` then rasterizes them and takes their places in the Scene's atlas.
 */
function draftText2D(
  scene: Scene,
  properties: unknown,
  assets: Text2DAssetContext | undefined,
  options: Text2DMeshOptions,
): Text2DDraft {
  const rich = options.rich === true;
  const parsed = parseText2DProperties(properties, { rich });
  const fade = rich && parsed.appearModes.includes("fade");
  const hitTest = parseSceneLayerHitTest(parsed.hitTest, "ignore");
  const fontGuid = parsed.fontAssetGuid;
  // A text without a Font draws the Default Font: its stack (`resolveText2DFont`) and, as MSDF, its atlas.
  const atlasGuid = text2DEffectiveFontGuid(fontGuid, assets?.fontDefaultGuid);
  const json = text2DMsdfPairJson(assets, atlasGuid);
  const png = json && atlasGuid ? assets?.fontMsdfPng?.get(atlasGuid) : undefined;
  const hasPair = Boolean(json && png);
  if (parsed.renderer === "msdf" && !hasPair) warnMsdfFallback(atlasGuid);
  const { stack: fontStack, pixelSize } = resolveText2DFont(fontGuid, assets);
  // A pixel font draws its own bitmap glyphs: a distance field would round them.
  const pixel = pixelSize > 0 && !options.metrics;
  const renderer = pixel ? "bitmap" : resolveText2DRenderer(parsed.renderer, hasPair);
  const glyphKey = (ch: string, style: RichTextStyle) =>
    pixel ? pixelGlyphKey(ch, style, fontStack, pixelSize) : bitmapGlyphKey(ch, style, fontStack);
  const letters = new Map<string, TextLetter>();
  // One canvas serves every unique glyph of this build (Play redraws on text edits).
  const canvasScratch: BitmapCanvasScratch = {};
  // Every bitmap glyph of a build has one texel density: measured for the limits as it is drawn. A Scene Layer's Scene
  // may ask for more than the device pixel ratio (`setSceneGlyphRasterScale`); never less. A pixel font (and its
  // fallback glyphs) keeps the device scale.
  const deviceRasterScale = bitmapGlyphRasterScale();
  let rasterScale = pixel ? deviceRasterScale : bitmapGlyphRasterScale(scene);
  /** Note a bitmap glyph for the atlas (its cell measured for the limits) and answer its rasterized ink bounds, once it has them. */
  const measure = (ch: string, style: RichTextStyle) => {
    const key = glyphKey(ch, style);
    let letter = letters.get(key);
    if (!letter) {
      const native = pixel ? measurePixelGlyph(ch, style, fontStack, pixelSize, canvasScratch) : null;
      letter = { ch, style, measured: native ?? measureBitmapGlyph(ch, style, fontStack, canvasScratch, rasterScale), native: native !== null, cell: null, glyph: null };
      letters.set(key, letter);
    }
    const bounds = letter.cell?.inkBounds;
    if (!bounds) return undefined;
    const unit = letter.native ? text2DPixelScaleOf(style, pixelSize) : 1;
    return { top: bounds.top * unit, bottom: bounds.bottom * unit };
  };
  const atlas = renderer === "msdf" && json ? parsedText2DMsdfAtlas(json) : null;
  const metrics = options.metrics ?? inkedMetrics(text2DGlyphMetrics({ stack: fontStack, pixelSize: pixel ? pixelSize : 0, msdf: atlas }, canvasText2DFontSource), measure);
  const layoutOptions = { rich, metrics };
  // A pixel font's base size is its Pixel Size times the text's whole-number Scale.
  const layoutProperties = pixel ? { ...parsed, size: pixelSize * parsed.pixelScale } : properties;
  const layOut = () => {
    const result = layoutText2DFromProperties(layoutProperties, layoutOptions).layout;
    return pixel ? snapLayoutToPixels(result) : result;
  };
  let layout = layOut();
  // A custom metrics provider may not have requested bitmap measurements.
  let images = false;
  for (let index = 0; index < layout.items.length; index += 1) {
    const item = layout.items[index]!;
    if (item.kind === "image") images = true;
    if (item.kind === "glyph" && item.source !== "msdf" && item.ch?.trim()) measure(item.ch, item.style);
  }
  const limits: BitmapAllocationLimits = {
    maxTextureSize: Math.min(options.bitmapLimits?.maxTextureSize ?? Infinity, scene.getEngine().getCaps().maxTextureSize),
    maxWorkingBytes: options.bitmapLimits?.maxWorkingBytes ?? DEFAULT_BITMAP_WORKING_BYTES,
    retainedBytes: options.bitmapLimits?.retainedBytes ?? 0,
  };
  if (rasterScale > deviceRasterScale) {
    rasterScale = fitLayerRasterScale(rasterScale, deviceRasterScale, cellsOf(letters), (scale) => {
      for (const letter of letters.values()) letter.measured = measureBitmapGlyph(letter.ch, letter.style, fontStack, canvasScratch, scale);
      return cellsOf(letters);
    }, limits);
  }
  // The text's glyphs share the Scene's atlas, but the limits stay those of a text that packed its own: what they
  // refused, they refuse.
  const hasBitmapGlyphs = planBitmapGlyphAtlas(cellsOf(letters), limits) !== null;
  const setup: Text2DSetup = {
    parsed, rich, fade, hitTest, fontGuid, atlasGuid, png, msdf: atlas, fontStack, pixel, pixelSize, renderer, glyphKey, layout,
    bitmap: hasBitmapGlyphs,
  };
  const finish = (): Text2DPlan => {
    const weight = overlayHardCutouts(scene) ? "platform" : "outline";
    letters.forEach((letter) => {
      const native = letter.native ? rasterizePixelGlyph(letter.ch, letter.style, fontStack, pixelSize, limits, canvasScratch) : null;
      letter.cell = native ?? rasterizeBitmapGlyph(letter.ch, letter.style, fontStack, limits, letter.measured, canvasScratch, rasterScale, weight);
    });
    // The rasterized cells' ink bounds place inline images, and nothing else: sizes are the measured ones.
    if (images && !options.metrics) layout = layOut();
    const atlas = sceneGlyphAtlas(scene, pixel);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      letters.forEach((letter) => { if (letter.glyph) atlas.release(letter.cell!); });
    };
    let bitmapBytes = 0;
    letters.forEach((letter) => {
      const cell = letter.cell!;
      letter.glyph = atlas.acquire(cell);
      bitmapBytes += cell.width * cell.height * 8;
    });
    const wrapW = parsed.wrapWidth > 0 ? parsed.wrapWidth : Math.max(layout.width, 0.01);
    const wrapH = parsed.wrapHeight > 0 ? parsed.wrapHeight : Math.max(layout.height, 0.01);
    return { ...setup, layout, glyphs: letters, bitmapBytes, release, wrapW, wrapH };
  };
  return { ...setup, finish };
}

/** The cells the letters may need, for the limits. */
function cellsOf(letters: ReadonlyMap<string, TextLetter>): BitmapGlyphMeasurement[] {
  const cells: BitmapGlyphMeasurement[] = [];
  letters.forEach((letter) => { cells.push(letter.measured); });
  return cells;
}

/** The tallest bitmap glyph cell, in texels, a raised raster scale may draw (`fitLayerRasterScale`). */
const LAYER_GLYPH_TEXEL_BUDGET = 256;

/**
 * The raster scale a build with a raised (layer) scale draws at: lowered, never below the device scale, until its
 * tallest cell is at most `LAYER_GLYPH_TEXEL_BUDGET` texels and its cells pass the allocation preflight, so raising the
 * scale never refuses a text the device scale builds. `measuredCells` are the build's cells at `scale`; `measureAt`
 * measures them again at a lower scale (and keeps them).
 */
function fitLayerRasterScale(
  scale: number,
  deviceScale: number,
  measuredCells: Parameters<typeof planBitmapGlyphAtlas>[0],
  measureAt: (scale: number) => Parameters<typeof planBitmapGlyphAtlas>[0],
  limits: BitmapAllocationLimits,
): number {
  let cells = measuredCells;
  while (scale > deviceScale) {
    const tallest = cells.reduce((most, cell) => Math.max(most, cell.height), 0);
    if (tallest <= LAYER_GLYPH_TEXEL_BUDGET) {
      try {
        planBitmapGlyphAtlas(cells, limits);
        return scale;
      } catch (error) {
        if (!(error instanceof BitmapAllocationLimitError)) throw error;
      }
    }
    scale--;
    cells = measureAt(scale);
  }
  return scale;
}

/** The metadata a text's root carries about its laid-out size and atlas. */
function text2DSizeMetadata(plan: Text2DPlan) {
  const { parsed, layout, wrapW, wrapH } = plan;
  return {
    /** Laid-out width in pixels (layer units) from the glyph cells actually drawn. */
    text2dLayoutWidth: layout.width,
    text2dBitmapBytes: plan.bitmapBytes,
    text2dWrapWidth: parsed.wrapWidth > 0 ? parsed.wrapWidth : wrapW,
    text2dWrapHeight: parsed.wrapHeight > 0 ? parsed.wrapHeight : wrapH,
  };
}

/** Whitespace advances the pen and draws nothing. */
const drawsLayoutItem = (item: Text2DLayoutItem): boolean => item.kind !== "glyph" || Boolean((item.ch ?? "").trim());

const drawsMsdf = (text: Text2DSetup, item: Text2DLayoutItem): boolean => item.source === "msdf" && text.renderer === "msdf";

/** An MSDF glyph's field values (`msdfFieldOf`), or null while its text draws no atlas. */
const msdfFieldFor = (text: Text2DSetup, item: Text2DLayoutItem): MsdfField | null =>
  text.msdf ? msdfFieldOf(text.msdf, item.style, text.atlasGuid) : null;

/**
 * An MSDF glyph's binding depends only on its colours and its field values (outline and bold weight, from its size);
 * italic is a shear of its quad, so glyphs of one style share a binding (and a batch).
 */
const msdfStyleKey = (text: Text2DSetup, item: Text2DLayoutItem): string => {
  const field = msdfFieldFor(text, item);
  return `${item.style.color.join()}|${item.style.outlineColor.join()}|${field ? `${field.stroke}|${field.weight}` : ""}`;
};

/** The atlas glyph a bitmap item draws, once the text's glyphs are placed. */
const bitmapGlyphOf = (plan: Text2DPlan, item: Text2DLayoutItem): AtlasGlyph | undefined =>
  (item.ch && plan.glyphs.get(plan.glyphKey(item.ch, item.style))?.glyph) || undefined;

/**
 * The batch `item` draws in, by the material its glyphs share (its MSDF style, or the atlas page of its bitmap
 * glyph), or null when it draws as a plane of its own. Static glyphs that share a material draw as one mesh per
 * material. A Text Material binds each glyph's own state and a reveal mode animates glyphs individually, so those
 * texts keep one plane per glyph, as do letter effects, images, underlines and glyphs with a private fallback
 * material.
 */
function glyphBatchKey(text: Text2DPlan, item: Text2DLayoutItem): string | null {
  if (!drawsInBatch(text, item)) return null;
  if (drawsMsdf(text, item)) return `msdf:${msdfStyleKey(text, item)}`;
  const glyph = bitmapGlyphOf(text, item);
  return glyph ? glyph.page.batchKey : null;
}

/** Whether `item` draws in a batch rather than as a plane of its own, as far as a measured text knows it. */
function drawsInBatch(text: Text2DSetup, item: Text2DLayoutItem): boolean {
  const { parsed, rich } = text;
  if (parsed.materialGuid || (rich && parsed.appearModes.length > 0)) return false;
  if (item.kind !== "glyph" || hasLetterEffects(item)) return false;
  return drawsMsdf(text, item) || (Boolean(item.ch) && text.bitmap);
}

/** Whether all that a measured text draws does so in batches. */
function drawsInBatches(text: Text2DSetup): boolean {
  const { items } = text.layout;
  for (let index = 0; index < items.length; index += 1) if (drawsLayoutItem(items[index]!) && !drawsInBatch(text, items[index]!)) return false;
  return true;
}

/** A batch a text would draw: `page` is the atlas page of a bitmap batch whose glyphs are placed. */
type PlannedBatch = { key: string; index: number; quads: GlyphBatchQuad[]; page: GlyphAtlasPage | null };

/**
 * The batches a text's glyphs draw in, keyed as `glyphBatchKey` and in the order of each batch's first glyph (at
 * `index` in the layout), which is the order `createText2DMesh` creates them in; null when anything draws as a
 * plane of its own. Each holds its glyphs' quads.
 */
function glyphBatches(text: Text2DPlan): PlannedBatch[] | null {
  const batches = new Map<string, PlannedBatch>();
  for (let index = 0; index < text.layout.items.length; index++) {
    const item = text.layout.items[index]!;
    if (!drawsLayoutItem(item)) continue;
    const key = glyphBatchKey(text, item);
    if (!key) return null;
    let batch = batches.get(key);
    if (!batch) {
      const page = drawsMsdf(text, item) ? null : bitmapGlyphOf(text, item)?.page ?? null;
      batches.set(key, batch = { key, index, quads: [], page });
    }
    batch.quads.push(glyphBatchQuad(text, item));
  }
  return [...batches.values()];
}

function glyphBatchQuad(plan: Text2DPlan, item: Text2DLayoutItem): GlyphBatchQuad {
  const msdf = drawsMsdf(plan, item);
  return {
    x: item.x,
    y: item.y,
    width: Math.max(item.width, 0.001),
    height: Math.max(item.height, 0.001),
    shear: item.style.italic && msdf ? MSDF_ITALIC_SHEAR : 0,
    shearPivot: item.baseline ?? 0,
    scaleX: 1,
    scaleY: 1,
    uvs: msdf ? item.uvs : bitmapGlyphOf(plan, item)?.uvs,
    pen: [item.penX, item.penX + item.advance],
  };
}

/** A batch is named for its first glyph, at `index` in the layout. */
const glyphBatchName = (name: string, index: number): string => `${name}:glyphs:${index}`;

/**
 * Replaces the vertices of a mesh that already draws. Babylon does not recompute a frozen world matrix, which is
 * what moves new bounds to the mesh's place in the world, so those are refreshed here.
 */
function replaceVertexData(mesh: Mesh, data: VertexData, updatable: boolean): void {
  data.applyToMesh(mesh, updatable);
  if (mesh.isWorldMatrixFrozen) mesh.refreshBoundingInfo();
}

/**
 * Has `batch`'s mesh draw its quads. As many as it drew before go into the buffers it has: the mesh keeps its geometry and
 * submesh then, so what draws it (a layer's lists and batches) keeps it in its place and reads its vertices alone.
 */
function drawGlyphs(batch: GlyphBatch): void {
  const { mesh, quads } = batch;
  if (batch.positions.length === quads.length * 12 && mesh.isVertexBufferUpdatable(VertexBuffer.PositionKind) && mesh.isVertexBufferUpdatable(VertexBuffer.UVKind)) {
    writeGlyphBatchPositions(quads, batch.positions);
    writeGlyphBatchUvs(quads, batch.uvs);
    mesh.updateVerticesData(VertexBuffer.UVKind, batch.uvs);
    mesh.updateVerticesData(VertexBuffer.PositionKind, batch.positions, true);
    // Babylon leaves the new bounds at the world's origin until the mesh's world matrix is computed again.
    if (mesh.isWorldMatrixFrozen) mesh.refreshBoundingInfo();
    else mesh.computeWorldMatrix(true);
    return;
  }
  const data = glyphBatchVertexData(quads);
  batch.positions = data.positions;
  batch.uvs = data.uvs;
  replaceVertexData(mesh, data, true);
}

/**
 * Overlay 2D text: an AABB pick plane plus the glyph quads. Static glyphs that
 * share a material are one batch mesh per material; letter-effect, revealed,
 * Text Material, image, underline and fallback glyphs are one plane each.
 */
export function createText2DMesh(
  scene: Scene,
  name: string,
  properties: unknown,
  assets?: Text2DAssetContext,
  options: Text2DMeshOptions = {},
): Mesh {
  const plan = draftText2D(scene, properties, assets, options).finish();
  const { parsed, rich, fade, hitTest, fontGuid, atlasGuid, png, fontStack, pixel, pixelSize, renderer, layout, wrapW, wrapH } = plan;
  const bundle = new VisualBundle();
  // The text holds its atlas glyphs until it is redrawn or disposed.
  const held = { release: plan.release };
  bundle.releaseWith(() => held.release());
  try {
    const parent = bundle.ownRenderUser(CreatePlane(name, { width: wrapW, height: wrapH }, scene));
    parent.onDisposeObservable.addOnce(() => bundle.dispose());
    // Drawn at zero visibility: a pick target only.
    setUnlitMaterial(parent, TEXT_SOLID, solidGlyphBinding([0, 0, 0], false));
    parent.visibility = 0;
    parent.isPickable = hitTest !== "ignore";
    parent.metadata = {
      ...(parent.metadata ?? {}),
      text2d: true,
      text2dRenderer: renderer,
      text2dRich: rich,
      text2dFontStack: fontStack,
      text2dPixelSize: pixel ? pixelSize : 0,
      ...text2DSizeMetadata(plan),
      visualBundle: bundle,
    };

    const atlasLease =
      renderer === "msdf" && atlasGuid && png
        ? msdfAtlasTexture(scene, atlasGuid, png, assets)
        : null;
    const atlasTexture = atlasLease?.resource ?? null;
    bundle.releaseWith(() => atlasLease?.release());
    // Glyphs on one atlas page share a binding: texts that bind the same values can share a draw.
    const bitmapBindings = new Map<GlyphAtlasPage, UnlitBinding>();
    const bitmapBindingFor = (page: GlyphAtlasPage): UnlitBinding => {
      let binding = bitmapBindings.get(page);
      if (!binding) bitmapBindings.set(page, binding = bitmapGlyphBinding(page.texture, fade));
      return binding;
    };

    const glyphMeshes: Array<{ mesh: Mesh; item: Text2DLayoutItem; restRotation: number }> =
      [];
    // Glyphs of one MSDF style share a binding. Without its atlas a glyph draws its solid colour.
    const msdfBindings = new Map<string, { key: UnlitMaterialKey; binding: UnlitBinding }>();
    const msdfBindingFor = (item: Text2DLayoutItem): { key: UnlitMaterialKey; binding: UnlitBinding } => {
      const styleKey = msdfStyleKey(plan, item);
      let style = msdfBindings.get(styleKey);
      if (!style) {
        const field = msdfFieldFor(plan, item);
        style = atlasTexture && field
          ? { key: TEXT_MSDF, binding: msdfGlyphBinding(atlasTexture, item.style, field) }
          : { key: TEXT_SOLID, binding: solidGlyphBinding(item.style.color, fade) };
        msdfBindings.set(styleKey, style);
      }
      return style;
    };
    const materialGlyphs: Array<{ mesh: Mesh; restore: () => void }> = [];
    const batches = new Map<string, GlyphBatch>();
    layout.items.forEach((item, index) => {
      if (!drawsLayoutItem(item)) return;
      const msdf = drawsMsdf(plan, item);
      const restRotation = 0;
      const batchKey = glyphBatchKey(plan, item);
      if (batchKey) {
        let batch = batches.get(batchKey);
        if (!batch) {
          // Created at its first glyph so draw and child order follow glyph order.
          const mesh = new Mesh(glyphBatchName(name, index), scene);
          mesh.parent = parent;
          mesh.isPickable = false;
          const style = msdf ? msdfBindingFor(item) : null;
          if (style) setUnlitMaterial(mesh, style.key, style.binding);
          else setUnlitMaterial(mesh, TEXT_GLYPH, bitmapBindingFor(bitmapGlyphOf(plan, item)!.page));
          mesh.metadata = { text2dGlyph: true, text2dSource: item.source, text2dBatch: true };
          batch = { key: batchKey, mesh, quads: [], positions: NO_VERTICES, uvs: NO_VERTICES };
          batches.set(batchKey, batch);
        }
        batch.quads.push(glyphBatchQuad(plan, item));
        return;
      }
      const child = CreatePlane(
        `${name}:${item.kind}:${index}`,
        { width: Math.max(item.width, 0.001), height: Math.max(item.height, 0.001) },
        scene,
      );
      child.parent = parent;
      child.position.x = item.x;
      child.position.y = item.y;
      child.isPickable = false;
      if (item.style.italic && msdf) {
        child.setVerticesData(VertexBuffer.PositionKind, glyphPlanePositions(Math.max(item.width, 0.001), Math.max(item.height, 0.001), MSDF_ITALIC_SHEAR, item.baseline ?? 0));
      }
      const bitmapGlyph = !msdf && item.kind === "glyph" ? bitmapGlyphOf(plan, item) : undefined;
      if (msdf) {
        const style = msdfBindingFor(item);
        setUnlitMaterial(child, style.key, style.binding);
        applyGlyphUvs(child, item.uvs);
      } else if (item.kind === "image") {
        setUnlitMaterial(child, TEXT_SOLID, solidGlyphBinding(item.style.color, fade));
        if (item.guid) applyAlbedoTexture(child, scene, item.guid, assets, { alwaysBlend: fade });
      } else if (item.kind === "underline") {
        setUnlitMaterial(child, TEXT_SOLID, solidGlyphBinding(item.style.color, fade));
      } else if (bitmapGlyph) {
        setUnlitMaterial(child, TEXT_GLYPH, bitmapBindingFor(bitmapGlyph.page));
        applyGlyphUvs(child, bitmapGlyph.uvs);
      } else {
        setUnlitMaterial(child, TEXT_SOLID, solidGlyphBinding(item.style.color, fade));
      }
      child.metadata = {
        ...(child.metadata ?? {}),
        text2dGlyph: true,
        text2dSource: item.kind === "image" ? "image" : item.source,
        // Along its line a glyph measures from its pen to its advance, not its padded quad (`renderLayoutWorldBounds`).
        ...(item.kind === "glyph" ? { text2dPenBox: [item.penX - item.x, item.penX + item.advance - item.x] } : {}),
      };
      if (item.kind !== "image") {
        const atlasUv = msdf ? item.uvs : item.ch ? bitmapGlyphOf(plan, item)?.uvs : undefined;
        const glyphAtlas = msdf ? atlasTexture : bitmapGlyph?.page.texture ?? null;
        const field = msdf ? msdfFieldFor(plan, item) : null;
        bindTextMaterialGlyph(child, {
          atlas: glyphAtlas,
          mode: msdf && atlasTexture ? "msdf" : glyphAtlas ? "bitmap" : "solid",
          color: item.style.color,
          outlineColor: item.style.outlineColor,
          stroke: field?.stroke ?? 0,
          distanceRange: field?.distanceRange ?? 0,
          weight: field?.weight ?? 0,
          atlasRect: atlasUv ? [atlasUv.u0, atlasUv.v0, Math.max(1e-8, atlasUv.u1 - atlasUv.u0), Math.max(1e-8, atlasUv.v1 - atlasUv.v0)] : [0, 0, 1, 1],
          materialRect: parsed.materialUv === "glyph" ? [0, 0, 1, 1] : [
            (item.x - item.width / 2) / wrapW + 0.5,
            (item.y - item.height / 2) / wrapH + 0.5,
            item.width / wrapW, item.height / wrapH,
          ],
        });
        materialGlyphs.push({ mesh: child, restore: materialRestore(child) });
      }
      glyphMeshes.push({ mesh: child, item, restRotation });
    });

    for (const batch of batches.values()) {
      const { mesh } = batch;
      drawGlyphs(batch);
      // An overlay-box resize counter-scales plane glyphs so letters keep their
      // size while the box scales; a batch re-poses the quads it draws to match.
      mesh.metadata = {
        ...mesh.metadata,
        text2dPenBox: glyphBatchPenBox(batch.quads),
        text2dCounterScale: (counterX: number, counterY: number) => {
          writeGlyphBatchPositions(batch.quads, batch.positions, counterX, counterY);
          mesh.updateVerticesData(VertexBuffer.PositionKind, batch.positions, true);
        },
      };
    }

    textMaterialVisuals.set(parent, { guid: parsed.materialGuid, glyphs: materialGlyphs });
    refreshText2DMaterials(parent, assets);

    if (rich) {
      attachEffects(
        scene,
        parent,
        glyphMeshes,
        [...batches.values()].map((batch) => batch.mesh),
        bundle,
        parsed,
        layout,
        pixel,
        options.isPaused ?? (() => assets?.paused === true),
        options.replaces,
      );
    }
    // A style is bound under the names of its ancestors, so the text has them by then.
    if (options.parent) parent.parent = options.parent;
    applyOverlayVisualStyle(parent, properties);
    textLayouts.set(parent, layout);
    text2DBuilds.set(parent, {
      name, rich, materialGuid: parsed.materialGuid, renderer, fontGuid, atlasGuid, fontStack, pixelSize: pixel ? pixelSize : 0, hitTest,
      held, batches: [...batches.values()], planes: glyphMeshes.length, wrapW, wrapH,
    });
    parent.onDisposeObservable.addOnce(() => {
      textLayouts.delete(parent);
      text2DBuilds.delete(parent);
    });
    return parent;
  } catch (error) {
    bundle.dispose();
    throw error;
  }
}

/** A planned redraw of a text. One of the two must be called: the plan holds glyphs in the Scene's atlas. */
export type Text2DRedraw = {
  /** Redraws the text. */
  apply(): void;
  /** Gives the plan up, leaving the text as it is. */
  discard(): void;
};

/** Whether a batch draws MSDF glyphs (the rest draw bitmap glyphs from an atlas page). */
const isMsdfBatch = (key: string): boolean => key.startsWith("msdf:");

/**
 * Plans redrawing a text `createText2DMesh` built, for new properties, with the meshes and materials it already
 * owns, or returns null when the text cannot draw them that way. It can when the new text needs only what the text
 * has: plain text (not rich) without a Text Material, in the same font and renderer, whose glyphs all draw in
 * batches like the ones the text has (no underline, no new MSDF style, bitmap glyphs on as many atlas pages).
 * Applying the redraw makes the text draw the pixels `createText2DMesh` would: the same quads, each sampling the
 * same texels, with the same layout and size metadata. Nothing joins or leaves the Scene: a text a script rewrites
 * (a score, a timer) costs no Scene readiness probe and keeps drawing every frame. A text that cannot redraw for
 * what it is (Rich Text, a Text Material, an underline, another font) is turned down once it is measured, before
 * its glyphs are rasterized.
 *
 * `options` are those of a build; `bitmapLimits.retainedBytes` counts what stays alive while the text redraws. A text
 * the limits refuse throws here as it does in a build. The overlay style the text draws with is kept.
 */
export function text2DRedraw(
  root: Mesh,
  properties: unknown,
  assets?: Text2DAssetContext,
  options: Text2DMeshOptions = {},
): Text2DRedraw | null {
  const built = text2DBuilds.get(root);
  if (!built || root.isDisposed() || built.rich || options.rich === true || built.materialGuid || built.planes > 0) return null;
  const draft = draftText2D(root.getScene(), properties, assets, options);
  if (draft.parsed.materialGuid || draft.renderer !== built.renderer || draft.fontGuid !== built.fontGuid || draft.atlasGuid !== built.atlasGuid ||
    draft.fontStack !== built.fontStack || (draft.pixel ? draft.pixelSize : 0) !== built.pixelSize || draft.hitTest !== built.hitTest ||
    !drawsInBatches(draft)) return null;
  const plan = draft.finish();
  const next = glyphBatches(plan);
  // The same batches in the same order: MSDF batches of the same style, and bitmap batches, whose page may differ.
  if (!next || next.length !== built.batches.length || !next.every((batch, order) => {
    const key = built.batches[order]!.key;
    return isMsdfBatch(batch.key) ? batch.key === key : !isMsdfBatch(key);
  })) {
    plan.release();
    return null;
  }
  const { layout, wrapW, wrapH } = plan;

  return {
    discard: plan.release,
    apply() {
      next.forEach(({ key, index, quads, page }, order) => {
        const batch = built.batches[order]!;
        // Its glyphs now sit on another atlas page: the batch samples that one.
        if (batch.key !== key && page) setUnlitMaterial(batch.mesh, TEXT_GLYPH, bitmapGlyphBinding(page.texture, false));
        batch.key = key;
        batch.quads = quads;
        drawGlyphs(batch);
        batch.mesh.name = batch.mesh.id = glyphBatchName(built.name, index);
        batch.mesh.metadata = { ...batch.mesh.metadata, text2dPenBox: glyphBatchPenBox(quads) };
      });
      if (wrapW !== built.wrapW || wrapH !== built.wrapH) {
        // Not written over: a rewritable buffer keeps 32 bits of each corner, and pointers find the text by its whole size.
        replaceVertexData(root, CreatePlaneVertexData({ width: wrapW, height: wrapH }), false);
        built.wrapW = wrapW;
        built.wrapH = wrapH;
      }
      root.metadata = { ...(root.metadata ?? {}), ...text2DSizeMetadata(plan) };
      textLayouts.set(root, layout);
      // The glyphs drawn until now go only after the new ones are held, so a glyph both texts draw never leaves.
      built.held.release();
      built.held.release = plan.release;
    },
  };
}
