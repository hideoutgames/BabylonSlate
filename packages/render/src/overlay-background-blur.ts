import "@babylonjs/core/Engines/AbstractEngine/abstractEngine.states";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import { EffectRenderer, EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { backgroundBlurSigma, OVERLAY_SURFACE_SIZE, parseBackgroundBlurProperties } from "@haptic/core";
import { createEngineDrawingState, restoreEngineDrawingState, saveEngineDrawingState } from "./engine-drawing-state";
import { registerEngineSharedTextures } from "./engine-shared-textures";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import { overlayVisualStyle } from "./overlay-visual-style";
import { noteRenderChange } from "./render-change-journal";
import { renderTargetAllocationBytes } from "./render-target-resource-cost";

/**
 * The 2D Background Blur (`2DBackgroundBlurComponent`): a quad that shows, blurred, what its target already holds
 * inside its rectangle, then lets everything drawn after it (its children included) draw sharp over it.
 *
 * - **Grab at the draw.** The quad's own draw does the work: just before it (`onBeforeRenderObservable`), the target
 *   being drawn into (the backbuffer, the Scene Layer stack's shared target, a Post-Processing Panel's target or an
 *   editor view) holds exactly what draws beneath it in paint order: the world, lower layers and the layer's earlier
 *   visuals. Its rectangle, widened by the blur's reach, is copied out, halved by linear blits down to the level whose
 *   texels make the blur at most `LEVEL_SIGMA` texels wide, blurred there by a separable Gaussian, and the quad draws
 *   that picture over the same pixels. Nothing else in the frame changes: no layer redraws and no extra pass runs for a
 *   frame, layer or Scene without a Background Blur.
 * - **Blend.** The quad mixes the blurred picture (times Tint's colour) with what is there by a constant factor
 *   (`ALPHA_INTERPOLATE`, its effective Opacity (its own times what its containers pass down, `overlayVisualStyle`) ×
 *   Tint's alpha × visibility), so it is exact over opaque and premultiplied targets
 *   alike. Without a blur to draw (Blur Strength 0, WebGL1, no storage) it multiplies what is there by the Tint
 *   instead: tinted, unblurred.
 * - **Shared storage.** One set of targets per Engine, shared by every blur and every frame, made on the first blur's
 *   draw, grown only when a larger target is blurred and released with the last Background Blur.
 * - **Batching.** The batcher draws it on its own and keeps every draw that touches what it may read on its side of it
 *   (`backgroundBlurReach`, `overlay-draw-batcher.ts`): what draws beneath it before it, what draws over it after.
 */

/** The blur's standard deviation, in texels of the level it runs at, at most. */
const LEVEL_SIGMA = 3;
/** The coarsest level: 1/64 of the target's resolution. */
export const BACKGROUND_BLUR_MAX_LEVEL = 6;
/** How far a Gaussian reaches, in standard deviations. */
const REACH = 3;

const PASS_SHADER = "hapticBackgroundBlurPass";
const QUAD_SHADER = "hapticBackgroundBlurQuad";
{
  const store = ShaderStore.GetShadersStore(0);
  store[`${PASS_SHADER}VertexShader`] = "attribute vec2 position;\nvoid main(void) {\ngl_Position = vec4(position, 0.0, 1.0);\n}";
  // blurRegion: the first and last texel of the blurred rectangle; blurStep: the direction and the deviation in texels.
  store[`${PASS_SHADER}PixelShader`] = `uniform sampler2D blurSource;
uniform vec4 blurRegion;
uniform vec3 blurStep;
void main(void) {
ivec2 p = ivec2(floor(gl_FragCoord.xy));
ivec2 lo = ivec2(blurRegion.xy);
ivec2 hi = ivec2(blurRegion.zw);
ivec2 dir = ivec2(blurStep.xy);
float k = -0.5 / (blurStep.z * blurStep.z);
float reach = ${REACH.toFixed(1)} * blurStep.z + 0.5;
vec4 sum = texelFetch(blurSource, clamp(p, lo, hi), 0);
float total = 1.0;
for (int i = 1; i <= 12; i++) {
float f = float(i);
if (f > reach) break;
float w = exp(f * f * k);
sum += w * (texelFetch(blurSource, clamp(p + dir * i, lo, hi), 0) + texelFetch(blurSource, clamp(p - dir * i, lo, hi), 0));
total += 2.0 * w;
}
gl_FragColor = sum / total;
}`;
  store[`${QUAD_SHADER}VertexShader`] = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
void main(void) {
vUV = uv;
gl_Position = worldViewProjection * vec4(position, 1.0);
}`;
  // blurMap: target pixel to blurred texture UV; blurClamp: the UVs it may read; blurTint: Tint, and in alpha 1 to draw
  // the blurred picture or 0 to multiply by the Tint; blurShape: half size and corner radius in layer units, and the
  // blend factor.
  store[`${QUAD_SHADER}PixelShader`] = `precision highp float;
varying vec2 vUV;
uniform sampler2D blurTexture;
uniform vec4 blurMap;
uniform vec4 blurClamp;
uniform vec4 blurTint;
uniform vec4 blurShape;
void main(void) {
if (blurShape.z > 0.0) {
vec2 q = abs(vUV - 0.5) * 2.0 * blurShape.xy - blurShape.xy + blurShape.z;
if (length(max(q, 0.0)) > blurShape.z) discard;
}
if (blurTint.a > 0.5) {
vec4 c = texture2D(blurTexture, clamp(gl_FragCoord.xy * blurMap.xy, blurClamp.xy, blurClamp.zw));
gl_FragColor = vec4(c.rgb * blurTint.rgb, c.a);
} else {
gl_FragColor = vec4(mix(vec3(1.0), blurTint.rgb, blurShape.w), 0.0);
}
}`;
}

/** A Background Blur's own settings, in layer units (design pixels). */
export type BackgroundBlurSettings = {
  /** The Gaussian's standard deviation; 0 blurs nothing. */
  sigma: number;
  cornerRadius: number;
};

/** The settings a component's Blur Strength and Corner Radius give. */
export function backgroundBlurSettingsOf(properties: unknown): BackgroundBlurSettings {
  const parsed = parseBackgroundBlurProperties(properties);
  return { sigma: backgroundBlurSigma(parsed), cornerRadius: parsed.cornerRadius };
}

/** What a blur's draw binds: worked out by its grab, just before the draw. */
type BlurMode = "multiply" | "blurred";

type BlurMeshState = {
  settings: BackgroundBlurSettings;
  mode: BlurMode;
  texture: ThinTexture | null;
  /** Target pixel → UV scale, and the UVs the draw may read (min x, min y, max x, max y). */
  mapX: number;
  mapY: number;
  clamp: [number, number, number, number];
};

const states = new WeakMap<AbstractMesh, BlurMeshState>();
const materials = new WeakMap<Scene, ShaderMaterial>();

/** Whether `mesh` is a Background Blur's quad. */
export function isBackgroundBlurMesh(mesh: AbstractMesh): boolean {
  return states.has(mesh);
}

/** A Background Blur's quad: the `OVERLAY_SURFACE_SIZE` square its actor's scale sizes, as a 2D Material's. */
export function createBackgroundBlurMesh(scene: Scene, name: string, settings: BackgroundBlurSettings): Mesh {
  const mesh = CreatePlane(name, { size: OVERLAY_SURFACE_SIZE }, scene);
  mesh.isPickable = false;
  mesh.material = blurMaterial(scene);
  states.set(mesh, { settings: { ...settings }, mode: "multiply", texture: null, mapX: 0, mapY: 0, clamp: [0, 0, 0, 0] });
  const engine = scene.getEngine();
  acquireTargets(engine);
  const grab = mesh.onBeforeRenderObservable.add(() => grabBackground(mesh));
  mesh.onDisposeObservable.addOnce(() => {
    mesh.onBeforeRenderObservable.remove(grab);
    states.delete(mesh);
    releaseTargets(engine);
  });
  return mesh;
}

/** New Blur Strength or Corner Radius: the next draw uses them. */
export function setBackgroundBlurSettings(mesh: AbstractMesh, settings: BackgroundBlurSettings): void {
  const state = states.get(mesh);
  if (!state) return;
  state.settings = { ...settings };
  // How far it reads is what the batcher orders its layer's other draws around.
  noteRenderChange(mesh);
}

export function backgroundBlurSettings(mesh: AbstractMesh): BackgroundBlurSettings | null {
  const state = states.get(mesh);
  return state ? { ...state.settings } : null;
}

/** The level a blur of `sigmaPixels` target pixels runs at: the first, from 1, where it spans at most `LEVEL_SIGMA` texels. */
export function backgroundBlurLevel(sigmaPixels: number): number {
  let level = 1;
  while (level < BACKGROUND_BLUR_MAX_LEVEL && sigmaPixels / 2 ** level > LEVEL_SIGMA) level += 1;
  return level;
}

export type BlurRegion = { x0: number; y0: number; x1: number; y1: number };

/**
 * The target pixels a blur reads (bottom-left origin, end exclusive): the bounds of its projected corners widened by
 * the Gaussian's reach, outward to whole texels of its level, within the target. Null when nothing of it is on the
 * target.
 */
export function backgroundBlurRegion(
  xs: readonly number[], ys: readonly number[], reach: number, level: number, width: number, height: number,
  out: BlurRegion = { x0: 0, y0: 0, x1: 0, y1: 0 },
): BlurRegion | null {
  const step = 2 ** level;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let index = 0; index < xs.length; index += 1) {
    minX = Math.min(minX, xs[index]!); maxX = Math.max(maxX, xs[index]!);
    minY = Math.min(minY, ys[index]!); maxY = Math.max(maxY, ys[index]!);
  }
  if (!Number.isFinite(minX + minY + maxX + maxY)) return null;
  const x0 = Math.max(0, Math.floor((minX - reach) / step) * step);
  const y0 = Math.max(0, Math.floor((minY - reach) / step) * step);
  const x1 = Math.min(width, Math.ceil((maxX + reach) / step) * step);
  const y1 = Math.min(height, Math.ceil((maxY + reach) / step) * step);
  if (!(x1 > x0 && y1 > y0)) return null;
  out.x0 = x0; out.y0 = y0; out.x1 = x1; out.y1 = y1;
  return out;
}

/** The Scene's blur Material: one per Scene, each quad binding its own values (`bindBlur`). */
function blurMaterial(scene: Scene): ShaderMaterial {
  let material = materials.get(scene);
  if (material) return material;
  material = new ShaderMaterial("haptic-background-blur", scene, { vertex: QUAD_SHADER, fragment: QUAD_SHADER }, {
    shaderLanguage: ShaderLanguage.GLSL,
    attributes: ["position", "uv"],
    uniforms: ["worldViewProjection", "blurMap", "blurClamp", "blurTint", "blurShape"],
    samplers: ["blurTexture"],
    needAlphaBlending: true,
  });
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.onBindObservable.add((mesh) => bindBlur(material!, mesh));
  materials.set(scene, material);
  material.onDisposeObservable.addOnce(() => { if (materials.get(scene) === material) materials.delete(scene); });
  return material;
}

/** Binds a quad's values and its blend, over the mode its Material set (the Engine applies both at the draw). */
function bindBlur(material: ShaderMaterial, mesh: AbstractMesh): void {
  const effect = material.getEffect();
  const state = states.get(mesh);
  if (!effect || !state) return;
  const engine = mesh.getScene().getEngine();
  const { opacity, tint } = overlayVisualStyle(mesh);
  const factor = Math.max(0, Math.min(1, opacity * tint[3] * mesh.visibility));
  const world = mesh.getWorldMatrix().asArray();
  const halfX = Math.hypot(world[0]!, world[1]!, world[2]!) * OVERLAY_SURFACE_SIZE / 2;
  const halfY = Math.hypot(world[4]!, world[5]!, world[6]!) * OVERLAY_SURFACE_SIZE / 2;
  effect.setFloat4("blurShape", halfX, halfY, Math.min(state.settings.cornerRadius, halfX, halfY), factor);
  if (state.mode === "blurred" && state.texture) {
    effect.setTexture("blurTexture", state.texture);
    effect.setFloat4("blurMap", state.mapX, state.mapY, 0, 0);
    effect.setFloat4("blurClamp", state.clamp[0], state.clamp[1], state.clamp[2], state.clamp[3]);
    effect.setFloat4("blurTint", tint[0], tint[1], tint[2], 1);
    engine.setAlphaMode(Constants.ALPHA_INTERPOLATE);
    engine.setAlphaConstants(factor, factor, factor, factor);
  } else {
    effect.setTexture("blurTexture", null);
    effect.setFloat4("blurTint", tint[0], tint[1], tint[2], 0);
    engine.setAlphaMode(Constants.ALPHA_MULTIPLY);
  }
}

type BlurTarget = { target: RenderTargetWrapper; texture: ThinTexture; width: number; height: number; lease: ManagedRenderLease };

/**
 * An Engine's blur storage: per level the halved picture and a second target the Gaussian's first direction writes;
 * at level 0 a copy that resolves a multisampled target. Every blur of every frame shares them.
 */
class BlurTargets {
  users = 0;
  /** `levels[l]` holds the picture at 1/2^l; `temps[l]`, the horizontal pass's output. */
  readonly levels: Array<BlurTarget | undefined> = [];
  readonly temps: Array<BlurTarget | undefined> = [];
  /** Level 0, of the multisampled target's own format, keyed by that format. */
  resolve: (BlurTarget & { format: number; type: number }) | undefined;
  renderer: EffectRenderer | null = null;
  effect: EffectWrapper | null = null;
  readonly drawing = createEngineDrawingState();
  /** Blurs drawn and passes run since the Engine was made: what tests and diagnostics read. */
  readonly work = { blurs: 0, passes: 0, targets: 0 };
  /** Set when the ledger refused storage: blurs draw tinted, unblurred, until a smaller size fits. */
  refused = false;

  private readonly engine: AbstractEngine;

  constructor(engine: AbstractEngine) { this.engine = engine; }

  /** The pass's renderer and program, made on first use; `this.renderer` and `this.effect` hold them after. */
  program(): EffectWrapper {
    this.renderer ??= new EffectRenderer(this.engine);
    this.effect ??= new EffectWrapper({
      engine: this.engine, name: PASS_SHADER, vertexShader: PASS_SHADER, fragmentShader: PASS_SHADER, useShaderStore: true, shaderLanguage: 0,
      uniformNames: ["blurRegion", "blurStep"], samplerNames: ["blurSource"],
    });
    return this.effect;
  }

  /** The target in `list` at `level` for a `width` × `height` source, made or grown as needed; null when refused. */
  target(list: Array<BlurTarget | undefined>, level: number, width: number, height: number): BlurTarget | null {
    const needW = Math.ceil(width / 2 ** level), needH = Math.ceil(height / 2 ** level);
    const held = list[level];
    if (held && held.width >= needW && held.height >= needH) return held;
    const made = this.make(Math.max(needW, held?.width ?? 0), Math.max(needH, held?.height ?? 0), Constants.TEXTURETYPE_UNSIGNED_BYTE, Constants.TEXTUREFORMAT_RGBA);
    if (!made) return null;
    if (held) this.free(held);
    list[level] = made;
    return made;
  }

  /** Level 0 of a multisampled source's format and size. */
  resolveTarget(width: number, height: number, type: number, format: number): BlurTarget | null {
    const held = this.resolve;
    if (held && held.width >= width && held.height >= height && held.type === type && held.format === format) return held;
    const made = this.make(Math.max(width, held?.type === type && held.format === format ? held.width : 0),
      Math.max(height, held?.type === type && held.format === format ? held.height : 0), type, format);
    if (!made) return null;
    if (held) this.free(held);
    this.resolve = { ...made, type, format };
    return made;
  }

  private make(width: number, height: number, type: number, format: number): BlurTarget | null {
    const bytes = renderTargetAllocationBytes({ width, height, format, type });
    const lease = beginManagedRenderAllocation(this.engine, bytes);
    if (!lease) { this.refused = true; return null; }
    let target: RenderTargetWrapper | undefined;
    try {
      target = this.engine.createRenderTargetTexture({ width, height }, {
        type, format, samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE, generateMipMaps: false,
        generateDepthBuffer: false, generateStencilBuffer: false, label: "Background Blur",
      });
      lease.commit([{ handle: target.texture!, bytes, category: "postprocess" }]);
    } catch {
      target?.dispose();
      void releaseManagedRenderLeaseAfterDisposal(this.engine, lease);
      this.refused = true;
      return null;
    }
    const texture = new ThinTexture(target.texture!);
    texture.wrapU = texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    this.work.targets += 1;
    return { target, texture, width, height, lease };
  }

  /** Every texture the set holds now. */
  textures(): ThinTexture[] {
    return [...this.levels, ...this.temps, this.resolve].flatMap((held) => (held ? [held.texture] : []));
  }

  private free(held: BlurTarget): void {
    held.target.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.engine, held.lease);
  }

  dispose(): void {
    for (const list of [this.levels, this.temps]) {
      for (const held of list) if (held) this.free(held);
      list.length = 0;
    }
    if (this.resolve) this.free(this.resolve);
    this.resolve = undefined;
    this.renderer?.dispose();
    this.effect?.dispose();
    this.renderer = null;
    this.effect = null;
  }
}

const enginesTargets = new WeakMap<AbstractEngine, BlurTargets>();
/** Engines whose storage is named as shared by their Scenes (`registerEngineSharedTextures`). */
const sharedStorage = new WeakSet<AbstractEngine>();

function acquireTargets(engine: AbstractEngine): BlurTargets {
  let targets = enginesTargets.get(engine);
  if (!targets) {
    targets = new BlurTargets(engine);
    if (!sharedStorage.has(engine)) {
      // Play may be the first to draw or grow the set that an open Scene Layer tab's blurs hold after it.
      sharedStorage.add(engine);
      registerEngineSharedTextures(engine, () => enginesTargets.get(engine)?.textures() ?? []);
    }
    enginesTargets.set(engine, targets);
    const owned = targets;
    engine.onDisposeObservable.addOnce(() => { owned.dispose(); enginesTargets.delete(engine); });
  }
  targets.users += 1;
  return targets;
}

/** The last Background Blur gone: its storage goes too, so an Engine without one holds nothing for it. */
function releaseTargets(engine: AbstractEngine): void {
  const targets = enginesTargets.get(engine);
  if (!targets) return;
  targets.users -= 1;
  if (targets.users > 0) return;
  targets.dispose();
  enginesTargets.delete(engine);
}

/** Test and diagnostics view: the Engine's blur work so far, or null while it has no Background Blur. */
export function backgroundBlurWork(engine: AbstractEngine): { blurs: number; passes: number; targets: number; users: number } | null {
  const targets = enginesTargets.get(engine);
  return targets ? { ...targets.work, users: targets.users } : null;
}

type GlEngine = ThinEngine & {
  _gl: WebGL2RenderingContext;
  _currentFramebuffer: WebGLFramebuffer | null;
  _viewportCached: { x: number; y: number; z: number; w: number };
  _pendingAttachments?: unknown;
  _flushAttachments?: () => void;
  _drawBuffersHeld?: unknown;
};
type GlTarget = RenderTargetWrapper & { _framebuffer: WebGLFramebuffer | null; _MSAAFramebuffer?: WebGLFramebuffer | null };

/** A blur's standard deviation in target pixels, for a view `width` × `height` pixels large whose quad's centre projects at `w`. */
function sigmaInPixels(settings: BackgroundBlurSettings, scene: Scene, width: number, height: number, w: number): number {
  // Target pixels per layer unit: a unit step along the camera's Y, wherever the quad's centre projects.
  const view = scene.getTransformMatrix().asArray();
  return settings.sigma * Math.hypot(view[4]! * width / 2, view[5]! * height / 2) / Math.max(1e-6, Math.abs(w));
}

/**
 * How far (target pixels) past its projected bounds `mesh`'s draw may read what is there when it draws, in a view
 * `width` × `height` pixels large: the blur's reach, out to whole texels of its level. Null for anything but a Background Blur.
 */
export function backgroundBlurReach(mesh: AbstractMesh, width: number, height: number): number | null {
  const state = states.get(mesh);
  if (!state) return null;
  const transform = mesh.getWorldMatrix().multiplyToRef(mesh.getScene().getTransformMatrix(), scratchMatrix).asArray();
  const sigma = sigmaInPixels(state.settings, mesh.getScene(), width, height, transform[15]!);
  return Math.ceil(REACH * sigma) + 2 * 2 ** backgroundBlurLevel(sigma);
}

const scratchMatrix = new Matrix();
const scratchXs = [0, 0, 0, 0];
const scratchYs = [0, 0, 0, 0];
const HALF_SURFACE = OVERLAY_SURFACE_SIZE / 2;
const CORNERS = [[-HALF_SURFACE, -HALF_SURFACE], [HALF_SURFACE, -HALF_SURFACE], [-HALF_SURFACE, HALF_SURFACE], [HALF_SURFACE, HALF_SURFACE]] as const;
const scratchRegion: BlurRegion = { x0: 0, y0: 0, x1: 0, y1: 0 };
const scratchChain: BlurTarget[] = [];
/** The copy chain's read framebuffer and rectangle, which each blit moves on to its own output. */
const copy = { from: null as WebGLFramebuffer | null, x0: 0, y0: 0, x1: 0, y1: 0 };

/** Copies `copy`'s rectangle of `copy.from` into `to` at the given rectangle, and makes `to` the next read. */
function blitInto(engine: GlEngine, to: BlurTarget, x0: number, y0: number, x1: number, y1: number, filter: number): void {
  const gl = engine._gl;
  const framebuffer = (to.target as GlTarget)._framebuffer;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, copy.from);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
  engine._drawBuffersHeld = undefined;
  gl.blitFramebuffer(copy.x0, copy.y0, copy.x1, copy.y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, filter);
  // Both bindings on the target written, as Babylon's cache will say.
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  engine._currentFramebuffer = framebuffer;
  copy.from = framebuffer;
  copy.x0 = x0; copy.y0 = y0; copy.x1 = x1; copy.y1 = y1;
}

/** One direction of the Gaussian over texels `x0..x1` × `y0..y1` (end exclusive) of `input`, into `output`. */
function gaussianPass(
  engine: GlEngine, renderer: EffectRenderer, effect: EffectWrapper, input: BlurTarget, output: BlurTarget,
  x0: number, y0: number, x1: number, y1: number, dx: number, dy: number, sigma: number,
): void {
  engine.bindFramebuffer(output.target, 0, undefined, undefined, true);
  engine._currentRenderTarget = null;
  engine._viewport(x0, y0, x1 - x0, y1 - y0);
  renderer.applyEffectWrapper(effect);
  effect.effect.setTexture("blurSource", input.texture);
  effect.effect.setFloat4("blurRegion", x0, y0, x1 - 1, y1 - 1);
  effect.effect.setFloat3("blurStep", dx, dy, sigma);
  renderer.draw();
}

/**
 * Just before a quad draws: blurs what its target holds under it into the shared storage and points the quad's draw
 * at it, or leaves the quad multiplying by its Tint when there is nothing to blur. Restores the target, viewport and
 * render state it found, so the draw and every later one go on as before.
 */
function grabBackground(mesh: AbstractMesh): void {
  const state = states.get(mesh);
  if (!state) return;
  state.mode = "multiply";
  state.texture = null;
  const scene = mesh.getScene();
  const engine = scene.getEngine() as GlEngine;
  const targets = enginesTargets.get(engine);
  const { opacity, tint } = overlayVisualStyle(mesh);
  if (!targets || state.settings.sigma <= 0 || opacity * tint[3] * mesh.visibility <= 0 || engine.webGLVersion < 2 || !engine._gl) return;
  const width = engine.getRenderWidth(), height = engine.getRenderHeight();
  // The viewport the draw uses, in target pixels (a restore leaves Babylon's cache empty, never the context's).
  const cached = engine._viewportCached;
  const normalized = engine.currentViewport;
  const vx = cached.z > 0 ? cached.x : (normalized?.x ?? 0) * width;
  const vy = cached.z > 0 ? cached.y : (normalized?.y ?? 0) * height;
  const vw = cached.z > 0 ? cached.z : (normalized?.width ?? 1) * width;
  const vh = cached.w > 0 ? cached.w : (normalized?.height ?? 1) * height;
  // Row vectors: clip = [x y 0 1] · world · viewProjection.
  const transform = mesh.getWorldMatrix().multiplyToRef(scene.getTransformMatrix(), scratchMatrix).asArray();
  for (let index = 0; index < 4; index += 1) {
    const corner = CORNERS[index]!, x = corner[0], y = corner[1];
    const cw = x * transform[3]! + y * transform[7]! + transform[15]!;
    if (!(cw > 0)) return;
    scratchXs[index] = vx + ((x * transform[0]! + y * transform[4]! + transform[12]!) / cw * 0.5 + 0.5) * vw;
    scratchYs[index] = vy + ((x * transform[1]! + y * transform[5]! + transform[13]!) / cw * 0.5 + 0.5) * vh;
  }
  const sigmaPixels = sigmaInPixels(state.settings, scene, vw, vh, transform[15]!);
  if (!(sigmaPixels >= 0.25)) return;
  const level = backgroundBlurLevel(sigmaPixels);
  const step = 2 ** level;
  const region = backgroundBlurRegion(scratchXs, scratchYs, Math.ceil(REACH * sigmaPixels) + step, level, width, height, scratchRegion);
  if (!region) return;
  // What the blur may read at its level: the region within the viewport, whose texels hold this view's picture.
  const validX0 = Math.max(region.x0, vx), validY0 = Math.max(region.y0, vy);
  const validX1 = Math.min(region.x1, vx + vw), validY1 = Math.min(region.y1, vy + vh);
  if (validX1 <= validX0 || validY1 <= validY0) return;
  const current = engine._currentRenderTarget as GlTarget | null;
  const multisampled = !!current && current.samples > 1 && !!current._MSAAFramebuffer && engine._currentFramebuffer === current._MSAAFramebuffer;
  const source = multisampled
    ? targets.resolveTarget(width, height, current!.texture?.type ?? Constants.TEXTURETYPE_UNSIGNED_BYTE, current!.texture?.format ?? Constants.TEXTUREFORMAT_RGBA)
    : null;
  if (multisampled && !source) return;
  const chain = scratchChain;
  chain.length = 0;
  for (let l = 1; l <= level; l += 1) {
    const target = targets.target(targets.levels, l, width, height);
    if (!target) return;
    chain.push(target);
  }
  const temp = targets.target(targets.temps, level, width, height);
  if (!temp) return;
  const effect = targets.program();
  const renderer = targets.renderer!;
  if (!effect.isReady()) return;
  const drawing = targets.drawing;
  saveEngineDrawingState(engine, drawing);
  try {
    if (engine._pendingAttachments) engine._flushAttachments?.();
    // Blits honour the scissor; none of these is clipped.
    engine.disableScissor();
    copy.from = engine._currentFramebuffer;
    copy.x0 = region.x0; copy.y0 = region.y0; copy.x1 = region.x1; copy.y1 = region.y1;
    // A multisampled target resolves first: same size, same format, no filtering.
    if (source) blitInto(engine, source, copy.x0, copy.y0, copy.x1, copy.y1, engine._gl.NEAREST);
    for (const target of chain) blitInto(engine, target, Math.floor(copy.x0 / 2), Math.floor(copy.y0 / 2), Math.ceil(copy.x1 / 2), Math.ceil(copy.y1 / 2), engine._gl.LINEAR);
    copy.from = null;
    targets.work.passes += chain.length + (source ? 1 : 0);
    // The Gaussian over the readable part of the region, at the level: across into `temp`, then up and down back.
    const picture = chain[chain.length - 1]!;
    const rx0 = Math.floor(validX0 / step), ry0 = Math.floor(validY0 / step);
    const rx1 = Math.max(rx0 + 1, Math.ceil(validX1 / step)), ry1 = Math.max(ry0 + 1, Math.ceil(validY1 / step));
    const sigma = sigmaPixels / step;
    engine._currentRenderTarget = null;
    engine.setAlphaMode(Constants.ALPHA_DISABLE);
    engine.setColorWrite(true);
    gaussianPass(engine, renderer, effect, picture, temp, rx0, ry0, rx1, ry1, 1, 0, sigma);
    gaussianPass(engine, renderer, effect, temp, picture, rx0, ry0, rx1, ry1, 0, 1, sigma);
    targets.work.passes += 2;
    targets.work.blurs += 1;
    state.mode = "blurred";
    state.texture = picture.texture;
    state.mapX = 1 / (step * picture.width);
    state.mapY = 1 / (step * picture.height);
    state.clamp[0] = (rx0 + 0.5) / picture.width;
    state.clamp[1] = (ry0 + 0.5) / picture.height;
    state.clamp[2] = (rx1 - 0.5) / picture.width;
    state.clamp[3] = (ry1 - 0.5) / picture.height;
  } finally {
    restoreEngineDrawingState(engine, drawing);
  }
}
