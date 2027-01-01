import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RectAreaLight } from "@babylonjs/core/Lights/rectAreaLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Matrix, TmpVectors, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { rectLightEmission, syncAreaEmissionLayers } from "./area-emission-array";
import { retainAreaLightLookup } from "./area-light-resources";
import { areaLightTable } from "./area-light-table";
import { isIlluminatingLight, sortLightsByAdmission, type ForwardLightSelection } from "./light-policy";
import { CLUSTER_BLOCK_WORDS, CLUSTER_COUNT, CLUSTER_HEADER_FLOATS, buildLightClusters, spotClusterSphere, type ClusterLight } from "./light-clusters";
import { isReflectionCamera } from "./reflection-camera";
import { AtlasCascadedShadowGenerator, AtlasShadowGenerator, shadowAtlasTexture, watchShadowDraws } from "./shadow-atlas";
import { shadowCascadeSoftening, shadowViewTexelRatios } from "./shadow-filter";
import { sceneRenderingSettings } from "./render-settings";
import { sunTint } from "./sun-tint";

/**
 * Lighting plan: lit graph Materials (`HapticLightingBlock`) read every light from one per-Scene uniform block
 * (`HapticLights`) and loop over it, instead of Babylon's per-light defines, so no light change compiles a shader.
 * Behind an Engine switch while the plan's phases land; unshadowed.
 */

/**
 * Records per light type the block holds, and the most of each type it draws at once on every device: every lit
 * pixel loops over the lights in use. Lights past it are ranked out as the Local Light Budget ranks them.
 */
export const HAPTIC_LIGHT_MAXIMUM = { directional: 4, point: 32, spot: 16, rect: 4 } as const;
/** Distinct rect area light emission textures the block holds at once (5.3 MiB each). */
const AREA_EMISSION_LAYERS = 4;
/**
 * Shadow views the block holds: first one per cascade of the shadowed sun, then 48 for local lights' tiles (a spot
 * light's one, a point light's six). A light whose views do not fit draws unshadowed.
 */
const HAPTIC_SHADOW_VIEWS = 4 + 48;
/** The views the sun's cascades take, whichever camera's map they are; local lights' follow. */
const SUN_SHADOW_VIEWS = 4;
/**
 * A shadow view's record: its light's view-projection (four columns), its atlas tile (u, v, size, texel), (darkness,
 * filter: PCF's quality 0 low, 1 medium, 2 high, Contact Hardening's 3, 4, 5, 1 for a cascade, whose depth clamps, 1
 * for receiver-plane bias) and Contact Hardening's terms: a perspective view's (near, far, 0, light size), a cascade's
 * (width correction, height correction, depth correction, light size), the light size a share of the tile, and the filter's
 * texel ratio (`shadowViewTexelRatios`), its atlas page, and for a cascade the width its filter widens to by its far end
 * and the view depth it starts to widen at, negative where the next one is read for every pixel (`shadowCascadeSoftening`).
 */
export const HAPTIC_SHADOW_VIEW_VEC4S = 8;

/** The block's GLSL declaration; its layout matches `hapticLightBuffer`. */
export const HAPTIC_LIGHTS_GLSL = `layout(std140) uniform HapticLights {
vec4 hapticCounts;
vec4 hapticFillDirection;
vec4 hapticFillSky;
vec4 hapticFillGround;
vec4 hapticDirectional[${HAPTIC_LIGHT_MAXIMUM.directional * 2}];
vec4 hapticPoint[${HAPTIC_LIGHT_MAXIMUM.point * 3}];
vec4 hapticSpot[${HAPTIC_LIGHT_MAXIMUM.spot * 4}];
vec4 hapticRect[${HAPTIC_LIGHT_MAXIMUM.rect * 4}];
vec4 hapticShadowViews[${HAPTIC_SHADOW_VIEWS * HAPTIC_SHADOW_VIEW_VEC4S}];
vec4 hapticSunShadow[4];
};
`;
/**
 * The light clusters' block (`light-clusters.ts`): the header, then two mask words per cluster. Its own block, as the
 * light block has no room for it, and one buffer, so a view always reads masks with the header they were built for.
 */
export const HAPTIC_CLUSTERS_GLSL = `layout(std140) uniform HapticClusters {
vec4 hapticClusterHeader[${CLUSTER_HEADER_FLOATS / 4}];
uvec4 hapticClusterMasks[${CLUSTER_COUNT / 2}];
};
`;

/** A shadowed local light's map this frame and its first shadow view. */
type ShadowedLight = { shadow: AtlasShadowGenerator; first: number };
/**
 * One drawing camera's light clusters: the block as written (`HAPTIC_CLUSTERS_GLSL`), its GPU buffer, and what it was
 * built from. Each camera keeps its own, so views that take turns in a frame (the scene view, its Mirrors' and
 * captures' cameras) each build only when their own view or the local lights change.
 */
type ClusterSlot = {
  words: Float32Array; masks: Uint32Array; header: Float32Array; buffer: DataBuffer | null;
  /** The light revision (`SceneLights.clusterRevision`) the block was last built from. */
  built: number;
  /** The view the block was last built for (`recordClusterView`). */
  view: Float64Array;
  /** The render id the slot was last checked at: a pass's draws draw one view, so its later binds check nothing. */
  frame: number;
};
type SceneLights = {
  buffer: UniformBuffer; rects: RectAreaLight[]; layers: number[]; limits: string[];
  /** The shadowed sun this frame and the map of it last written, the rendering camera's (`sunShadowMap`). */
  shadowed: ShadowedLight[]; sun: DirectionalLight | null;
  /** The floating origin (zero without one) the block's positions and shadow views were last written relative to. */
  origin: Vector3; sunWritten: AtlasCascadedShadowGenerator | null;
  shadowViews: Float32Array; sunShadow: Float32Array;
  /** The local lights the clusters are built from. */
  clusterLights: ClusterLight[];
  /** Bumped when `clusterLights` change (`writeHapticLights`) or culling is switched (`setHapticLightCulling`). */
  clusterRevision: number;
  /** Each drawing camera's clusters (`null`: draws with no active camera), kept until the camera is disposed. */
  clusterSlots: Map<Camera | null, ClusterSlot>;
  /** The camera whose slot was built or checked last: what the one shared block of the old path held (`forceClusterRebuilds`). */
  clusterLastCamera: Camera | null;
  /** Builds, and while verifying (`verifyLightClusterSlots`) slots kept for another camera's turn that were checked and disagreed. */
  clusterBuilds: number; clusterChecks: number; clusterMismatches: number;
  /** Whether any active shadowed light last observed had `useContactHardeningShadow` enabled. */
  anyContactHardening: boolean;
  /** Last uploaded UBO values so static/unchanged frames skip redundant `bufferSubData` uploads. */
  uboInitialized: boolean;
  prevCountsFill: Float32Array;
  prevDirectional: Float32Array;
  prevPoint: Float32Array;
  prevSpot: Float32Array;
  prevRect: Float32Array;
  prevShadowViews: Float32Array;
  prevSunShadow: Float32Array;
};
const scenes = new WeakMap<Scene, SceneLights>();
/** The view inputs a build reads: the view and projection matrices, the depth range, the floating origin and whether it culls. */
const CLUSTER_VIEW_INPUTS = 16 + 16 + 2 + 3 + 1;
const directional = new Float32Array(HAPTIC_LIGHT_MAXIMUM.directional * 8);
const point = new Float32Array(HAPTIC_LIGHT_MAXIMUM.point * 12);
const spot = new Float32Array(HAPTIC_LIGHT_MAXIMUM.spot * 16);
const shadowTransform = new Matrix();
const rect = new Float32Array(HAPTIC_LIGHT_MAXIMUM.rect * 16);

/**
 * Copies `src[0..length-1]` into `dst` and returns true if any value changed (or `force`). Upload `dst`, never `src`:
 * the scratch arrays above are shared by every Scene, so past this Scene's own lights they hold another's, and `dst`
 * must stay what the block holds for a light that comes back unchanged to be uploaded or not.
 */
function copyArrayIfChanged(src: Float32Array, dst: Float32Array, length: number, force: boolean): boolean {
  let changed = force;
  for (let index = 0; index < length; index += 1) {
    const value = src[index]!;
    if (dst[index] !== value) {
      dst[index] = value;
      changed = true;
    }
  }
  return changed;
}

// The making is apart, since a function with callbacks over its scene allocates their shared scope at every call.
function sceneLights(scene: Scene): SceneLights {
  return scenes.get(scene) ?? createSceneLights(scene);
}

function createSceneLights(scene: Scene): SceneLights {
  // Not dynamic: a static uniform buffer, which a view drawing with its own sun map writes again between draws.
  const buffer = new UniformBuffer(scene.getEngine(), undefined, false, "HapticLights");
  buffer.addUniform("hapticCounts", 4);
  buffer.addUniform("hapticFillDirection", 4);
  buffer.addUniform("hapticFillSky", 4);
  buffer.addUniform("hapticFillGround", 4);
  buffer.addUniform("hapticDirectional", 4, HAPTIC_LIGHT_MAXIMUM.directional * 2);
  buffer.addUniform("hapticPoint", 4, HAPTIC_LIGHT_MAXIMUM.point * 3);
  buffer.addUniform("hapticSpot", 4, HAPTIC_LIGHT_MAXIMUM.spot * 4);
  buffer.addUniform("hapticRect", 4, HAPTIC_LIGHT_MAXIMUM.rect * 4);
  buffer.addUniform("hapticShadowViews", 4, HAPTIC_SHADOW_VIEWS * HAPTIC_SHADOW_VIEW_VEC4S);
  buffer.addUniform("hapticSunShadow", 4, 4);
  buffer.create();
  // Rect area lights read Babylon's LTC tables, always bound, so a rect light arriving compiles nothing.
  const releaseLookup = retainAreaLightLookup(scene);
  const lights: SceneLights = {
    buffer, rects: [], layers: [], limits: [], shadowed: [], sun: null, origin: new Vector3(), sunWritten: null,
    shadowViews: new Float32Array(HAPTIC_SHADOW_VIEWS * HAPTIC_SHADOW_VIEW_VEC4S * 4), sunShadow: new Float32Array(16),
    clusterLights: [], clusterRevision: 0, clusterSlots: new Map(), clusterLastCamera: null,
    clusterBuilds: 0, clusterChecks: 0, clusterMismatches: 0, anyContactHardening: false,
    uboInitialized: false,
    prevCountsFill: new Float32Array(16),
    prevDirectional: new Float32Array(HAPTIC_LIGHT_MAXIMUM.directional * 8),
    prevPoint: new Float32Array(HAPTIC_LIGHT_MAXIMUM.point * 12),
    prevSpot: new Float32Array(HAPTIC_LIGHT_MAXIMUM.spot * 16),
    prevRect: new Float32Array(HAPTIC_LIGHT_MAXIMUM.rect * 16),
    prevShadowViews: new Float32Array(HAPTIC_SHADOW_VIEWS * HAPTIC_SHADOW_VIEW_VEC4S * 4),
    prevSunShadow: new Float32Array(16),
  };
  scenes.set(scene, lights);
  // A map draws after the block's write, with the views it is then sampled by.
  const state = lights;
  watchShadowDraws(scene, () => {
    if (writeShadowViews(scene, state)) state.buffer.update();
  });
  // A view with its own sun map (a High or Full Quality capture's, a reflection's) draws with it, a reflection without
  // one with none, and the scene view with its own after.
  const cameraChanged = scene.onActiveCameraChanged.add(() => followActiveCameraSun(scene));
  const engine = scene.getEngine();
  const restored = engine.onContextRestoredObservable.add(() => {
    state.uboInitialized = false;
    for (const slot of state.clusterSlots.values()) slot.buffer = engine.createUniformBuffer(slot.words, "HapticClusters");
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onActiveCameraChanged.remove(cameraChanged);
    engine.onContextRestoredObservable.remove(restored);
    buffer.dispose();
    for (const slot of state.clusterSlots.values()) releaseClusterSlot(engine, slot);
    state.clusterSlots.clear();
    releaseLookup();
  });
  return lights;
}

/**
 * Has the block hold the sun's cascades the active camera samples. A readiness probe of another view puts its camera in
 * place and the scene's back unannounced, and its maps report a draw meanwhile: whoever asked for it calls this after.
 */
export function followActiveCameraSun(scene: Scene): void {
  const state = scenes.get(scene);
  if (!state?.sun || sunShadowMap(scene, state.sun) === state.sunWritten) return;
  if (writeShadowViews(scene, state)) state.buffer.update();
}

/** Scenes whose loops visit every admitted light (`setHapticLightCulling`). */
const unculledScenes = new WeakSet<Scene>();

/** Test builds: whether `scene`'s light loops visit only their cluster's lights (the default) or every admitted one. */
export function setHapticLightCulling(scene: Scene, enabled: boolean): void {
  if (enabled) unculledScenes.delete(scene);
  else unculledScenes.add(scene);
  sceneLights(scene).clusterRevision++;
}

/** Stores `value` at `index` of `inputs`; true when it differs from the one there (bit for bit: -0 is not 0). */
function storeClusterInput(inputs: Float64Array, index: number, value: number): boolean {
  if (Object.is(inputs[index], value)) return false;
  inputs[index] = value;
  return true;
}

/**
 * Records the view the Scene is drawing into `inputs`, as a build reads it (`writeClusters`); true when it differs from
 * the one recorded last, so a build from it would differ from the last.
 */
function recordClusterView(scene: Scene, inputs: Float64Array): boolean {
  const camera = scene.activeCamera;
  let changed = storeClusterInput(inputs, CLUSTER_VIEW_INPUTS - 1, camera && !unculledScenes.has(scene) ? 1 : 0);
  if (!inputs[CLUSTER_VIEW_INPUTS - 1] || !camera) return changed;
  const view = scene.getViewMatrix().m;
  const projection = scene.getProjectionMatrix().m;
  for (let index = 0; index < 16; index++) {
    if (storeClusterInput(inputs, index, view[index]!)) changed = true;
    if (storeClusterInput(inputs, 16 + index, projection[index]!)) changed = true;
  }
  const offset = scene.floatingOriginOffset;
  if (storeClusterInput(inputs, 32, camera.minZ)) changed = true;
  if (storeClusterInput(inputs, 33, camera.maxZ)) changed = true;
  if (storeClusterInput(inputs, 34, offset.x)) changed = true;
  if (storeClusterInput(inputs, 35, offset.y)) changed = true;
  if (storeClusterInput(inputs, 36, offset.z)) changed = true;
  return changed;
}

/** A camera's cluster block, its buffer, and nothing built yet. */
function createClusterSlot(scene: Scene): ClusterSlot {
  // Uploaded as raw words through a Float32Array view, so no mask passes through a JavaScript number.
  const words = new Float32Array(CLUSTER_BLOCK_WORDS);
  return {
    words, masks: new Uint32Array(words.buffer, CLUSTER_HEADER_FLOATS * 4), header: words.subarray(0, CLUSTER_HEADER_FLOATS),
    buffer: scene.getEngine().createUniformBuffer(words, "HapticClusters"), built: -1, view: new Float64Array(CLUSTER_VIEW_INPUTS), frame: -1,
  };
}

function releaseClusterSlot(engine: AbstractEngine, slot: ClusterSlot): void {
  if (slot.buffer) engine._releaseBuffer(slot.buffer);
  slot.buffer = null;
}

/** `camera`'s cluster slot, made at its first draw and released with the camera. */
function clusterSlot(scene: Scene, state: SceneLights, camera: Camera | null): ClusterSlot {
  return state.clusterSlots.get(camera) ?? keepClusterSlot(scene, state, camera);
}

/** Apart from `clusterSlot`, which every lit draw asks: what a closure here captures is allocated at every call. */
function keepClusterSlot(scene: Scene, state: SceneLights, camera: Camera | null): ClusterSlot {
  const made = createClusterSlot(scene);
  state.clusterSlots.set(camera, made);
  camera?.onDisposeObservable.addOnce(() => {
    if (state.clusterSlots.get(camera) !== made) return;
    state.clusterSlots.delete(camera);
    if (state.clusterLastCamera === camera) state.clusterLastCamera = null;
    releaseClusterSlot(scene.getEngine(), made);
  });
  return made;
}

/** Scratch block for the slot verifier (`verifyLightClusterSlots`). */
let verifyWords: Float32Array | null = null;

/**
 * Builds the clusters for the view the Scene is drawing (its current view and projection, the active camera's depth
 * range) from `state`'s local lights as last written, into `masks` and `header`. Read, not computed: a camera's matrices
 * update only where its view sets them. No view (or no culling): a header that sends every position to every light.
 */
function buildClusters(scene: Scene, state: SceneLights, masks: Uint32Array, header: Float32Array): void {
  const camera = scene.activeCamera;
  const view = camera && !unculledScenes.has(scene)
    ? { view: scene.getViewMatrix(), projection: scene.getProjectionMatrix(), near: camera.minZ, far: camera.maxZ }
    : null;
  buildLightClusters(masks, header, state.clusterLights, view, scene.floatingOriginOffset);
}

/** Builds `slot`'s clusters for the view the Scene is drawing and uploads them. */
function writeClusters(scene: Scene, state: SceneLights, slot: ClusterSlot): void {
  slot.built = state.clusterRevision;
  state.clusterBuilds++;
  buildClusters(scene, state, slot.masks, slot.header);
  if (slot.buffer) scene.getEngine().updateUniformBuffer(slot.buffer, slot.words);
}

/**
 * The verifier: builds the clusters `slot` keeps afresh into scratch and counts a disagreement, bit for bit
 * (`clusterMismatches`).
 */
function checkClusterSlot(scene: Scene, state: SceneLights, slot: ClusterSlot): void {
  verifyWords ??= new Float32Array(CLUSTER_BLOCK_WORDS);
  buildClusters(scene, state, new Uint32Array(verifyWords.buffer, CLUSTER_HEADER_FLOATS * 4), verifyWords.subarray(0, CLUSTER_HEADER_FLOATS));
  state.clusterChecks++;
  const fresh = new Uint32Array(verifyWords.buffer), kept = new Uint32Array(slot.words.buffer);
  for (let index = 0; index < fresh.length; index++) {
    if (fresh[index] !== kept[index]) {
      state.clusterMismatches++;
      return;
    }
  }
}

let verifyingClusterSlots = false;
let forcingClusterRebuilds = false;

/**
 * Debugging aid: each time a camera's clusters are kept although another camera's were built or bound since (where one
 * shared block would have been built again), they are also built afresh and compared bit for bit
 * (`RenderDiagnostics.rendererWork.lightClusters.mismatches`, which must stay 0).
 */
export function verifyLightClusterSlots(enabled: boolean): void {
  verifyingClusterSlots = enabled;
}

/**
 * Test and proof hook: builds a camera's clusters again whenever another camera drew since, as one shared block did,
 * so a measurement or a picture comparison can run that path.
 */
export function forceClusterRebuilds(enabled: boolean): void {
  forcingClusterRebuilds = enabled;
}

/** The Scene's cluster builds, and the verifier's checks and mismatches (`verifyLightClusterSlots`); null before any block. */
export function lightClusterDiagnostics(scene: Scene): { slots: number; builds: number; checks: number; mismatches: number } | null {
  const state = scenes.get(scene);
  return state ? { slots: state.clusterSlots.size, builds: state.clusterBuilds, checks: state.clusterChecks, mismatches: state.clusterMismatches } : null;
}

/**
 * Writes the block again when the drawing view's eye is not the one it was written for. With Large World Rendering the
 * shader's positions are relative to the eye that draws, and a capture, a Mirror, a water reflection or a probe's face
 * draws from an eye of its own between the scene view's passes. Asked at each bind, since not every such pass changes
 * the active camera.
 */
function followOrigin(scene: Scene, state: SceneLights): void {
  if (scene.floatingOriginMode && !state.origin.equals(scene.floatingOriginOffset)) writeHapticLights(scene);
}

/** Bind the clusters' block for a draw with `effect`, which reads it. */
export function bindHapticClusters(scene: Scene, effect: Effect): void {
  const state = sceneLights(scene);
  followOrigin(scene, state);
  // The clusters follow the drawing view (a capture's, a Mirror's): each camera keeps its own block, checked at each
  // pass's first draw and built only when its view or the local lights differ from its last build's. The block already
  // holds what a build from the same inputs writes, so the passes of one view, and frames of a still one, build once,
  // also while other views draw between them.
  const renderId = scene.getRenderId();
  const camera = scene.activeCamera;
  const slot = clusterSlot(scene, state, camera);
  const turned = state.clusterLastCamera !== camera;
  state.clusterLastCamera = camera;
  if (slot.frame !== renderId || slot.built !== state.clusterRevision || turned) {
    slot.frame = renderId;
    const viewChanged = recordClusterView(scene, slot.view);
    if (viewChanged || slot.built !== state.clusterRevision || (turned && forcingClusterRebuilds)) writeClusters(scene, state, slot);
    else if (turned && verifyingClusterSlots) checkClusterSlot(scene, state, slot);
  }
  const buffer = slot.buffer;
  if (buffer) effect.bindUniformBuffer(buffer, "HapticClusters");
}

/** The sun casting the block's sun shadow as last written (`writeHapticLights`), or null. */
export function hapticShadowedSun(scene: Scene): DirectionalLight | null {
  return scenes.get(scene)?.sun ?? null;
}

/** `scene`'s light block, as the shaders read it. Test seam: production binds it through `bindHapticLights`. */
export function hapticLightBuffer(scene: Scene): UniformBuffer {
  return sceneLights(scene).buffer;
}

/** Bind the block for a draw with `effect`, which reads it. */
export function bindHapticLights(scene: Scene, effect: Effect): void {
  // Bound directly, never through bindToEffect: a UniformBuffer rebinds to its recorded Effect on every update, and
  // the block updates between draws.
  const state = sceneLights(scene);
  followOrigin(scene, state);
  const buffer = state.buffer.getBuffer();
  if (buffer) effect.bindUniformBuffer(buffer, "HapticLights");
}

type LightKind = "fill" | keyof typeof HAPTIC_LIGHT_MAXIMUM;

/** How the block draws `light`: its records' type, the fill, or not at all (null). */
function lightKind(light: Light): LightKind | null {
  if (light instanceof HemisphericLight) return "fill";
  if (light instanceof DirectionalLight) return "directional";
  if (light instanceof SpotLight) return "spot";
  if (light instanceof RectAreaLight) return "rect";
  if (light instanceof PointLight) return "point";
  return null;
}

const admitted: Light[] = [];
const admittedCounts = { directional: 0, point: 0, spot: 0, rect: 0 };

/**
 * The block's admission, as Forward's selection (`syncForwardLightPolicy`): the lights ranked as Forward ranks them
 * (priority, camera distance, the incumbent bonus), then admitted while their type is under its maximum
 * (`HAPTIC_LIGHT_MAXIMUM`) and, for point, spot and rect lights, within the Local Light Budget. The first fill
 * is admitted beside them. The block has no shader slots or samplers to run out of; the rest are limited.
 */
export const selectHapticLights: ForwardLightSelection = (scene, candidates, previous, capacity, limited) => {
  sortLightsByAdmission(scene, candidates, previous);
  admitted.length = 0;
  admittedCounts.directional = admittedCounts.point = admittedCounts.spot = admittedCounts.rect = 0;
  let fill = false;
  let locals = 0;
  for (const light of candidates) {
    const kind = lightKind(light);
    if (kind === "fill") {
      if (fill) { limited.push(light); continue; }
      fill = true;
    } else {
      const local = kind !== "directional";
      if (!kind || admittedCounts[kind] >= HAPTIC_LIGHT_MAXIMUM[kind] || (local && locals >= capacity.locals)) { limited.push(light); continue; }
      admittedCounts[kind]++;
      if (local) locals++;
    }
    admitted.push(light);
  }
  return admitted;
};

/** Whether `light` casts shadows this frame. */
function castsShadows(scene: Scene, light: Light): boolean {
  return scene.shadowsEnabled && light.shadowEnabled;
}

/**
 * A spot or point light's map when it casts shadows into the atlas and the block has room for its views (from `views`
 * on), as its first view, or null.
 */
function shadowedLight(scene: Scene, light: SpotLight | PointLight, views: number): ShadowedLight | null {
  const shadow = light.getShadowGenerator();
  if (!(shadow instanceof AtlasShadowGenerator) || !castsShadows(scene, light) || views + shadow.tiles.length > HAPTIC_SHADOW_VIEWS)
    return null;
  return { shadow, first: views };
}

/**
 * The sun's cascades the rendering camera samples: its own map when it has one in the atlas (a High or Full Quality capture's,
 * or a planar reflection's with Reflection Shadows, `SceneShadowController.attachView`), else the scene view's, or null when
 * neither is in the atlas. A planar reflection without a map of its own samples none (its surfaces take the sun
 * unshadowed): the scene view's cascades cover the scene camera's view, chosen by its view depth, not what the
 * reflection shows.
 */
function sunShadowMap(scene: Scene, light: DirectionalLight): AtlasCascadedShadowGenerator | null {
  const camera = scene.activeCamera;
  const own = camera && light.getShadowGenerator(camera);
  if (own instanceof AtlasCascadedShadowGenerator) return own;
  if (isReflectionCamera(camera)) return null;
  const shadow = light.getShadowGenerator();
  return shadow instanceof AtlasCascadedShadowGenerator ? shadow : null;
}

const viewRatios: number[] = [], viewSoftening: number[] = [];
/** Writes `shadow`'s views from `first` on (`writeShadowViews`), its tiles in pages of `edge` texels. */
function writeViews(state: SceneLights, shadow: AtlasShadowGenerator | AtlasCascadedShadowGenerator, first: number, edge: number): void {
  const offset = state.origin;
  const quality = shadow.filteringQuality === ShadowGenerator.QUALITY_LOW ? 0 : shadow.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? 1 : 2;
  const filter = quality + (shadow.useContactHardeningShadow ? 3 : 0);
  const size = shadow.contactHardeningLightSizeUVRatio;
  const cascaded = shadow instanceof AtlasCascadedShadowGenerator;
  const ratios = shadowViewTexelRatios(shadow, viewRatios);
  const softening = cascaded ? shadowCascadeSoftening(shadow, ratios, viewSoftening) : null;
  const views = state.shadowViews;
  const tiles = shadow.tiles;
  const drawn = shadow.drawnViews;
  for (let index = 0; index < tiles.length; index++) {
    const tile = tiles[index]!;
    const base = (first + index) * HAPTIC_SHADOW_VIEW_VEC4S * 4;
    Matrix.TranslationToRef(offset.x, offset.y, offset.z, shadowTransform);
    shadowTransform.multiplyToRef(drawn[index]!, shadowTransform);
    views.set(shadowTransform.m, base);
    views[base + 16] = tile.x / edge;
    views[base + 17] = tile.y / edge;
    views[base + 18] = tile.size / edge;
    views[base + 19] = 1 / edge;
    views[base + 20] = shadow.getDarkness();
    views[base + 21] = filter;
    views[base + 22] = Number(cascaded);
    views[base + 23] = Number(shadow.autoBias);
    if (cascaded) {
      const correction = shadow.cascadeCorrections[index]!;
      views[base + 24] = correction.x;
      views[base + 25] = correction.y;
      views[base + 26] = correction.z;
    } else {
      const range = shadow.drawnDepthRange;
      views[base + 24] = range.x;
      views[base + 25] = range.y;
      views[base + 26] = 0;
    }
    views[base + 27] = size;
    views[base + 28] = ratios[index]!;
    views[base + 29] = tile.layer;
    views[base + 30] = softening ? softening[index * 2]! : 0;
    views[base + 31] = softening ? softening[index * 2 + 1]! : 0;
  }
}

/**
 * Writes the shadowed lights' views: per tile, the view-projection it was last drawn with, relative to the floating
 * origin (the block's positions are), the tile in its atlas page's texture coordinates and that page (the texture layer), the darkness, which stays neutral until
 * the map has drawn, the filter and its quality, and Contact Hardening's terms; the sun's first, from the map the rendering camera samples
 * (`sunShadowMap`), with its cascade choice (`hapticSunShadow`: its cascade count, blend factor, distance fade and
 * first view, always 0; the camera's view depth plane; its cascades' far ends and lengths in it), as last drawn.
 * Updates them in the buffer, which the caller updates.
 */
function writeShadowViews(scene: Scene, state: SceneLights, forceUpload = false): boolean {
  const offset = state.origin;
  // The atlas's pages are its texture's layers.
  const edge = shadowAtlasTexture(scene).getRenderSize();
  state.sunShadow.fill(0);
  let anyContactHardening = false;
  let maxView = 0;
  for (const { shadow, first } of state.shadowed) {
    if (shadow.useContactHardeningShadow) anyContactHardening = true;
    writeViews(state, shadow, first, edge);
    const end = first + shadow.tiles.length;
    if (end > maxView) maxView = end;
  }
  const shadow = state.sunWritten = state.sun && sunShadowMap(scene, state.sun);
  // The sun's own map, as `sceneUsesContactHardeningShadows` reads it, not the one this camera samples: a change marks
  // every Material, and a mirror's reflection, which samples none, draws each frame.
  const sunMap = state.sun?.getShadowGenerator();
  if (sunMap instanceof AtlasCascadedShadowGenerator && sunMap.useContactHardeningShadow) anyContactHardening = true;
  if (shadow) {
    writeViews(state, shadow, 0, edge);
    if (shadow.tiles.length > maxView) maxView = shadow.tiles.length;
    const plane = shadow.cascadeDepth;
    // The camera's view depth of a block position, which is relative to the floating origin.
    const sign = scene.useRightHandedSystem ? -1 : 1;
    const sun = state.sunShadow;
    sun[0] = shadow.numCascades;
    sun[1] = shadow.cascadeBlendPercentage === 0 ? 10000 : 1 / shadow.cascadeBlendPercentage;
    sun[2] = shadow.fadeFraction;
    sun[3] = 0;
    sun[4] = sign * plane.x;
    sun[5] = sign * plane.y;
    sun[6] = sign * plane.z;
    sun[7] = sign * (plane.w + plane.x * offset.x + plane.y * offset.y + plane.z * offset.z);
    // At most four cascades; the rest stay 0.
    const ends = shadow.cascadeEnds;
    const lengths = shadow.cascadeLengths;
    for (let index = 0; index < Math.min(4, ends.length); index++) sun[8 + index] = ends[index]!;
    for (let index = 0; index < Math.min(4, lengths.length); index++) sun[12 + index] = lengths[index]!;
  }
  const force = forceUpload || !state.uboInitialized;
  const viewFloats = maxView * HAPTIC_SHADOW_VIEW_VEC4S * 4;
  let dirty = false;
  if (copyArrayIfChanged(state.shadowViews, state.prevShadowViews, force ? state.shadowViews.length : viewFloats, force)) {
    state.buffer.updateFloatArray("hapticShadowViews", state.shadowViews);
    dirty = true;
  }
  if (copyArrayIfChanged(state.sunShadow, state.prevSunShadow, 16, force)) {
    state.buffer.updateFloatArray("hapticSunShadow", state.sunShadow);
    dirty = true;
  }
  if (anyContactHardening !== state.anyContactHardening) {
    state.anyContactHardening = anyContactHardening;
    const settings = sceneRenderingSettings(scene);
    for (const listener of settings.listeners) listener(settings.mode);
  }
  return dirty;
}

/**
 * A local light's cluster record at `count`, the one written there last time when there is one (records are reused);
 * true when it differs from that one. A point or spot light's has its range, a rect light's its emitting side's normal.
 */
function clusterRecord(clusters: ClusterLight[], count: number, kind: ClusterLight["kind"], index: number,
  x: number, y: number, z: number, radius: number, nx = 0, ny = 0, nz = 0): boolean {
  const record = clusters[count];
  if (!record) {
    clusters.push({ kind, index, x, y, z, radius, nx, ny, nz });
    return true;
  }
  if (record.kind === kind && record.index === index && Object.is(record.x, x) && Object.is(record.y, y) &&
    Object.is(record.z, z) && Object.is(record.radius, radius) && Object.is(record.nx, nx) && Object.is(record.ny, ny) &&
    Object.is(record.nz, nz)) return false;
  record.kind = kind;
  record.index = index;
  record.x = x;
  record.y = y;
  record.z = z;
  record.radius = radius;
  record.nx = nx;
  record.ny = ny;
  record.nz = nz;
  return true;
}

const spotDirection = new Vector3();
const spotSphere = { x: 0, y: 0, z: 0, radius: 0 };
const fillDirection = new Vector3();

/**
 * Write the block from the lights the admission left on (`selectHapticLights`), after it, at each scene-lighting sync;
 * the frame draws with the write of its `onBeforeRender` sync (`scene-lighting.ts`). The fill is the admitted
 * hemispheric light. A spot light's record holds its cone's half-angle cosines, the outer beside its
 * direction and the inner beside its shadow's first view (glTF's cone: full inside the inner, none past the outer). A
 * rect area light's record holds its centre and its half width and half height vectors, as Babylon's does, and the
 * layer of its emission in the texture array (`area-emission-array.ts`), -1 for its flat colour. A Scene with its lights disabled (the Unlit viewport) writes none, as Babylon's materials then light
 * with none.
 */
export function writeHapticLights(scene: Scene): void {
  const state = sceneLights(scene);
  const offset = state.origin.copyFrom(scene.floatingOriginOffset);
  let fill: HemisphericLight | null = null;
  let directionals = 0;
  let points = 0;
  let spots = 0;
  let rects = 0;
  let views = SUN_SHADOW_VIEWS;
  state.rects.length = 0;
  state.shadowed.length = 0;
  state.sun = null;
  const clusters = state.clusterLights;
  let clustered = 0;
  let clustersChanged = false;
  // The admission keeps within the block's records; the checks below hold them whatever it admitted.
  if (scene.lightsEnabled) for (const light of scene.lights) {
    if (!light.isEnabled() || !isIlluminatingLight(light)) continue;
    if (light instanceof HemisphericLight) {
      fill ??= light;
    } else if (light instanceof DirectionalLight) {
      if (directionals === HAPTIC_LIGHT_MAXIMUM.directional) continue;
      const direction = light.computeTransformedInformation() ? light.transformedDirection : light.direction;
      const intensity = light.getScaledIntensity();
      // The first shadowed sun's shadow is the block's sun shadow; w marks the light that casts it.
      const shadowed = !state.sun && castsShadows(scene, light) && light.getShadowGenerator() instanceof AtlasCascadedShadowGenerator;
      if (shadowed) state.sun = light;
      const at = directionals * 8;
      directional[at] = direction.x;
      directional[at + 1] = direction.y;
      directional[at + 2] = direction.z;
      directional[at + 3] = light.radius;
      const tint = sunTint(light);
      directional[at + 4] = light.diffuse.r * intensity * tint[0];
      directional[at + 5] = light.diffuse.g * intensity * tint[1];
      directional[at + 6] = light.diffuse.b * intensity * tint[2];
      directional[at + 7] = shadowed ? 1 : 0;
      directionals++;
    } else if (light instanceof SpotLight) {
      if (spots === HAPTIC_LIGHT_MAXIMUM.spot) continue;
      const transformed = light.computeTransformedInformation();
      const position = transformed ? light.transformedPosition : light.position;
      const direction = (transformed ? light.transformedDirection : light.direction).normalizeToRef(spotDirection);
      const intensity = light.getScaledIntensity();
      const shadowed = shadowedLight(scene, light, views);
      if (shadowed) {
        state.shadowed.push(shadowed);
        views += shadowed.shadow.tiles.length;
      }
      const x = position.x - offset.x, y = position.y - offset.y, z = position.z - offset.z;
      const at = spots * 16;
      spot[at] = x;
      spot[at + 1] = y;
      spot[at + 2] = z;
      spot[at + 3] = light.radius;
      spot[at + 4] = direction.x;
      spot[at + 5] = direction.y;
      spot[at + 6] = direction.z;
      spot[at + 7] = Math.cos(light.angle * 0.5);
      spot[at + 8] = light.diffuse.r * intensity;
      spot[at + 9] = light.diffuse.g * intensity;
      spot[at + 10] = light.diffuse.b * intensity;
      spot[at + 11] = light.range;
      spot[at + 12] = shadowed ? shadowed.first : -1;
      spot[at + 13] = Math.cos(light.innerAngle * 0.5);
      spot[at + 14] = 0;
      spot[at + 15] = 0;
      // The clusters hold the cone's bounding sphere, not the range's about the apex: its far half reaches no cluster.
      spotClusterSphere(x, y, z, direction, light.range, spot[at + 7]!, spotSphere);
      if (clusterRecord(clusters, clustered++, "spot", spots, spotSphere.x, spotSphere.y, spotSphere.z, spotSphere.radius)) clustersChanged = true;
      spots++;
    } else if (light instanceof RectAreaLight) {
      // Without its tables it would light wrongly; a view waits for them before it draws (`awaitsAreaLightTable`).
      if (rects === HAPTIC_LIGHT_MAXIMUM.rect || !areaLightTable()) continue;
      const world = light.parent?.getWorldMatrix() ?? Matrix.IdentityReadOnly;
      const position = Vector3.TransformCoordinatesToRef(light.position, world, TmpVectors.Vector3[0]);
      const width = Vector3.TransformNormalFromFloatsToRef(light.width / 2, 0, 0, world, TmpVectors.Vector3[1]);
      const height = Vector3.TransformNormalFromFloatsToRef(0, light.height / 2, 0, world, TmpVectors.Vector3[2]);
      const intensity = light.getScaledIntensity();
      const at = rects * 16;
      rect[at] = position.x - offset.x;
      rect[at + 1] = position.y - offset.y;
      rect[at + 2] = position.z - offset.z;
      rect[at + 3] = 0;
      rect[at + 4] = width.x;
      rect[at + 5] = width.y;
      rect[at + 6] = width.z;
      rect[at + 7] = 0;
      rect[at + 8] = height.x;
      rect[at + 9] = height.y;
      rect[at + 10] = height.z;
      rect[at + 11] = 0;
      rect[at + 12] = light.diffuse.r * intensity;
      rect[at + 13] = light.diffuse.g * intensity;
      rect[at + 14] = light.diffuse.b * intensity;
      rect[at + 15] = -1;
      state.rects.push(light);
      // The shader's emitting side: in front of cross(c1 - c0, c3 - c0), four times cross(height, width).
      const normal = Vector3.CrossToRef(height, width, TmpVectors.Vector3[3]);
      if (clusterRecord(clusters, clustered++, "rect", rects, rect[at]!, rect[at + 1]!, rect[at + 2]!, Infinity, normal.x, normal.y, normal.z))
        clustersChanged = true;
      rects++;
    } else if (light instanceof PointLight) {
      if (points === HAPTIC_LIGHT_MAXIMUM.point) continue;
      const position = light.computeTransformedInformation() ? light.transformedPosition : light.position;
      const intensity = light.getScaledIntensity();
      const shadowed = shadowedLight(scene, light, views);
      if (shadowed) {
        state.shadowed.push(shadowed);
        views += shadowed.shadow.tiles.length;
      }
      // The shadow: its first view and its faces (six, one for a point light with a direction), -1 for none.
      const x = position.x - offset.x, y = position.y - offset.y, z = position.z - offset.z;
      const at = points * 12;
      point[at] = x;
      point[at + 1] = y;
      point[at + 2] = z;
      point[at + 3] = light.radius;
      point[at + 4] = light.diffuse.r * intensity;
      point[at + 5] = light.diffuse.g * intensity;
      point[at + 6] = light.diffuse.b * intensity;
      point[at + 7] = light.range;
      point[at + 8] = shadowed ? shadowed.first : -1;
      point[at + 9] = shadowed?.shadow.tiles.length ?? 0;
      point[at + 10] = 0;
      point[at + 11] = 0;
      if (clusterRecord(clusters, clustered++, "point", points, x, y, z, light.range)) clustersChanged = true;
      points++;
    }
  }
  if (clusters.length !== clustered) {
    clusters.length = clustered;
    clustersChanged = true;
  }
  // The clusters are built from these lights at the next draw that binds them, unless they are the last build's.
  if (clustersChanged) state.clusterRevision++;
  syncAreaEmissionLayers(scene, state.rects, AREA_EMISSION_LAYERS, state.layers);
  state.limits.length = 0;
  for (let index = 0; index < state.rects.length; index++) {
    const light = state.rects[index]!;
    rect[index * 16 + 15] = state.layers[index]!;
    if (state.layers[index] === -1 && rectLightEmission(light))
      state.limits.push(`${light.name}: draws its flat colour; this device holds ${AREA_EMISSION_LAYERS} area light emission textures at once`);
  }
  const buffer = state.buffer;
  const force = !state.uboInitialized;
  const cf = state.prevCountsFill;
  let dirty = force;
  if (force || cf[0] !== directionals || cf[1] !== points || cf[2] !== spots || cf[3] !== rects) {
    cf[0] = directionals; cf[1] = points; cf[2] = spots; cf[3] = rects;
    buffer.updateFloat4("hapticCounts", directionals, points, spots, rects);
    dirty = true;
  }
  if (!fill) {
    if (force || cf[4] !== 0 || cf[5] !== 1 || cf[6] !== 0 || cf[7] !== 0) {
      cf[4] = 0; cf[5] = 1; cf[6] = 0; cf[7] = 0;
      buffer.updateFloat4("hapticFillDirection", 0, 1, 0, 0);
      dirty = true;
    }
  } else {
    const direction = fill.direction.normalizeToRef(fillDirection);
    const sky = fill.diffuse;
    const skyScale = fill.getScaledIntensity();
    const ground = fill.groundColor;
    const sr = sky.r * skyScale, sg = sky.g * skyScale, sb = sky.b * skyScale;
    const gr = ground.r * fill.intensity, gg = ground.g * fill.intensity, gb = ground.b * fill.intensity;
    // w marks the fill present.
    if (force || cf[4] !== direction.x || cf[5] !== direction.y || cf[6] !== direction.z || cf[7] !== 1) {
      cf[4] = direction.x; cf[5] = direction.y; cf[6] = direction.z; cf[7] = 1;
      buffer.updateFloat4("hapticFillDirection", direction.x, direction.y, direction.z, 1);
      dirty = true;
    }
    if (force || cf[8] !== sr || cf[9] !== sg || cf[10] !== sb || cf[11] !== 0) {
      cf[8] = sr; cf[9] = sg; cf[10] = sb; cf[11] = 0;
      buffer.updateFloat4("hapticFillSky", sr, sg, sb, 0);
      dirty = true;
    }
    if (force || cf[12] !== gr || cf[13] !== gg || cf[14] !== gb || cf[15] !== 0) {
      cf[12] = gr; cf[13] = gg; cf[14] = gb; cf[15] = 0;
      buffer.updateFloat4("hapticFillGround", gr, gg, gb, 0);
      dirty = true;
    }
  }
  if (copyArrayIfChanged(directional, state.prevDirectional, force ? directional.length : directionals * 8, force)) {
    buffer.updateFloatArray("hapticDirectional", state.prevDirectional);
    dirty = true;
  }
  if (copyArrayIfChanged(point, state.prevPoint, force ? point.length : points * 12, force)) {
    buffer.updateFloatArray("hapticPoint", state.prevPoint);
    dirty = true;
  }
  if (copyArrayIfChanged(spot, state.prevSpot, force ? spot.length : spots * 16, force)) {
    buffer.updateFloatArray("hapticSpot", state.prevSpot);
    dirty = true;
  }
  if (copyArrayIfChanged(rect, state.prevRect, force ? rect.length : rects * 16, force)) {
    buffer.updateFloatArray("hapticRect", state.prevRect);
    dirty = true;
  }
  if (writeShadowViews(scene, state, force)) dirty = true;
  state.uboInitialized = true;
  if (dirty) buffer.update();
}

/**
 * Writes into `out` the block's shadow views of `light` as last written: a spot light's one, a point light's faces or
 * the shadowed sun's cascades (from view 0, the rendering camera's map); false when the block draws it unshadowed.
 */
export function hapticShadowViews(scene: Scene, light: Light, out: { first: number; count: number }): boolean {
  const state = scenes.get(scene);
  if (!state) return false;
  if (light === state.sun) {
    if (!state.sunWritten) return false;
    out.first = 0;
    out.count = state.sunWritten.tiles.length;
    return true;
  }
  for (const { shadow, first } of state.shadowed)
    if (shadow.getLight() === light) {
      out.first = first;
      out.count = shadow.tiles.length;
      return true;
    }
  return false;
}

/** Lights the block draws other than as authored, for `sceneLightingLimits`. */
export function hapticLightLimits(scene: Scene): readonly string[] {
  return scenes.get(scene)?.limits ?? [];
}
