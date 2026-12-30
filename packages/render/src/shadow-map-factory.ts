import { Camera } from "@babylonjs/core/Cameras/camera";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import type { BoundingBox } from "@babylonjs/core/Culling/boundingBox";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { SHADOW_FAR_CASTER_MIN_TEXELS, SHADOW_HALF_TILE_CASCADES, UNITS_PER_METRE, type ShadowSettings } from "@haptic/core";
import {
  AtlasCascadedShadowGenerator, AtlasShadowGenerator, createAtlasCascadedShadowGenerator, createAtlasShadowGenerator, isAtlasShadow, shadowAtlasRenderTarget,
  shadowTileSize, type CascadeArea,
} from "./shadow-atlas";
import { readinessProbeListScope } from "./readiness-scope";
import { shadowDebugOff } from "./shadow-debug";
import { boundsWithinShadowRange, casterWithinShadowRange, castsNoShadowDepth, deformsWithinBounds, hasDeformingShadowBounds } from "./shadow-mesh-policy";
import { cascadeTexelScale, castsIntoCascade } from "./shadow-caster-size";
import type { ShadowCasterList } from "./shadow-caster-list";
import { cascadeReach, type CascadeReach } from "./shadow-caster-reach";
import type { RetainedShadowCasters } from "./shadow-retained-casters";
import {
  casterNormalBias,
  resolveDirectionalShadowBias,
  SMOOTH_CASTER_NORMAL_BIAS_TEXELS,
  type DirectionalShadowBiasInput,
} from "./shadow-bias";
import { shadowCascadeReach } from "./shadow-filter";
import { readEngineDrawCalls } from "./draw-calls";
import { beginShadowAllocationValidation } from "./shadow-allocation-validation";
import { beginEngineAllocationCheckpoint } from "./allocation-checkpoint";
import { awaitsFirstDraw, setAwaitingFirstDraw } from "./shadow-first-draw";
import { hasRevealPending, isRevealPending } from "./reveal-pending";
import { unfittedCameraPlanes } from "./ortho-depth-fit";
import { type EffectiveShadowBias, type LocalShadowLight, type ShadowEntry as Entry } from "./shadow-entry";
import { CASCADE_LOG_ANCHOR, CASCADE_UNIFORM_LAMBDA, cascadeSplit } from "./cascade-split";

// Every Babylon 9.40 shadow filter returns fully lit at darkness 1.
export const NEUTRAL_DARKNESS = 1;
import { boundsInNumbers, worldBounds } from "./world-bounds";

/** The list of a map layer that draws no caster; Babylon only reads a custom render list. */
const NO_CASTERS: AbstractMesh[] = Object.freeze([]) as unknown as AbstractMesh[];

/** A map's current owner; a local map can move between lights. `view`: a view's own sun map. */
export type ShadowMapSlot = { entry: Entry; view: boolean };
/** Draws and triangles the maps rendered this frame. */
export type ShadowDrawCounters = { drawCalls: number; triangles: number };
/** The controller state every map it builds reads and reports to. */
export interface ShadowMapContext {
  readonly scene: Scene;
  readonly spatial: ShadowCasterList;
  /** Every shadow caster, which a new map lists. */
  readonly casters: ReadonlySet<AbstractMesh>;
  /** Per-map closures read their current owner; a local map can move between lights. */
  readonly slots: WeakMap<ShadowGenerator, ShadowMapSlot>;
  readonly counters: ShadowDrawCounters;
  /** The casters a map draws without Babylon's per-caster work; null where that cannot work (`RetainedShadowCasters`). */
  readonly retained: RetainedShadowCasters | null;
  /**
   * Whether some map draws blended parts (`transparencyShadow`): then a caster whose every part blends draws
   * (`castsNoShadowDepth`). False when absent.
   */
  readonly blendedDraws?: () => boolean;
  /**
   * When a layer's list is also built the full way and compared (`due`: the frame's walk ran the full path too,
   * `ShadowMapRefresh.stageCheck`), and where disagreements are counted.
   */
  readonly listCheck?: { due(): "verify" | "heal" | null; miss(count: number): void };
}

/**
 * A point/spot map's depth ends at the light's range, not the camera's far
 * plane: casters beyond it have no light to block, and the shorter range both
 * culls them per face and spends the depth precision where the light reaches.
 * A range at or beyond the camera's far plane uses the camera's values, written
 * explicitly: Babylon reads unset values from whichever camera renders, so a
 * second view (a High or Full Quality capture) would otherwise bind another depth range
 * than the one the map was drawn with. Only the scene view's camera fits.
 */
export function fitLocalShadowDepth(light: Light, camera: Camera | null): void {
  if (!(light instanceof PointLight || light instanceof SpotLight)) return;
  // A fitted 2D view's planes hold its content's depth, not a view distance: its unfitted ones stand in for them.
  const planes = camera ? unfittedCameraPlanes(camera) : null;
  const far = planes?.far || 10000;
  const ranged = Number.isFinite(light.range) && light.range > 0 && light.range < far;
  // Babylon 9.40's camera defaults, the same values the unset fields resolve to.
  const maxZ = ranged ? light.range : camera ? far : undefined;
  const minZ = planes ? planes.near || 0 : undefined;
  const depth = light as { shadowMinZ: number | undefined; shadowMaxZ: number | undefined };
  if (depth.shadowMaxZ !== maxZ) depth.shadowMaxZ = maxZ;
  if (depth.shadowMinZ !== minZ) depth.shadowMinZ = minZ;
}

/** Construction is synchronous: no other renderer can allocate between checkpoints. */
export function shadowAllocationCheckpoint(
  scene: Scene,
): (generator: { dispose(): void } | null) => void {
  const rollback = beginEngineAllocationCheckpoint(scene);
  return (generator) => {
    const failures = rollback({
      before: (attempt) => {
        if (generator) attempt(() => generator.dispose());
      },
      // A throwing RTT constructor has already registered itself and its observers
      // on the Scene, but has not returned into ShadowGenerator._shadowMap yet.
      textureFilter: (texture) => texture instanceof RenderTargetTexture,
    });
    if (failures.length)
      throw new AggregateError(
        failures,
        "Could not release a failed shadow allocation",
      );
  };
}

/**
 * A spot map, a point light's faces or the sun's cascades (keyed to `camera`, a view's, when given) as tiles of the
 * shadow atlas; a full atlas fails the allocation, which the controller retries smaller.
 */
function atlasShadowGenerator(
  light: SpotLight | PointLight | DirectionalLight, mapSize: number, cascades: number, atlasEdge: number, camera?: Camera,
  halved = 0, firstScale = 1,
): ShadowGenerator {
  const generator = light instanceof DirectionalLight
    ? createAtlasCascadedShadowGenerator(light, mapSize, cascades, atlasEdge, camera, halved, firstScale)
    : createAtlasShadowGenerator(light, mapSize, atlasEdge);
  if (!generator) throw new Error(`The shadow atlas has no room for ${light.name}'s ${mapSize}-texel tiles.`);
  return generator;
}

/**
 * Sets the sun's split for the camera it is drawn for (`cascadeSplit`): a log split from CASCADE_LOG_ANCHOR,
 * Babylon's near-uniform mix for orthographic cameras and where cascade 0 would miss the eye.
 * Babylon's setters only mark the breaks dirty when a value changes.
 */
function applyCascadeSplit(generator: CascadedShadowGenerator): void {
  const camera = generator.camera ?? generator.getLight().getScene().activeCamera;
  if (!camera) return;
  // The projection Babylon slices: its frustum corners come from the camera's transformation matrix.
  const m = camera.getProjectionMatrix().m;
  const fov = camera.mode === Camera.PERSPECTIVE_CAMERA ? 2 * Math.atan(1 / Math.abs(m[5]!)) : null;
  const near = camera.minZ, far = camera.maxZ;
  // A fitted 2D view's near plane may lie behind the eye (`ortho-depth-fit.ts`), where Babylon's log split has no
  // value: its cascades start in front of the eye instead (what lies behind it takes no sun shadow).
  if (near <= 0 && far <= 0) return;
  const start = near > 0 ? near : Math.min(UNITS_PER_METRE, far / 2);
  const split = cascadeSplit({
    fov, aspect: Math.abs(m[5]! / m[0]!), near: start, far, distance: generator.shadowMaxZ, cascades: generator.numCascades,
    tile: generator.mapSize, anchor: CASCADE_LOG_ANCHOR,
  });
  generator.lambda = split.lambda;
  generator.setMinMaxDistance(start === near ? split.minDistance : (start + split.minDistance * (far - start) - near) / (far - near), 1);
  if (generator instanceof AtlasCascadedShadowGenerator) generator.splitView(split.firstEnd);
}

/**
 * Constructs one admitted map with every hook the controller relies on:
 * receiver defines, automatic bias, culled caster lists and draw counters.
 * `view` keys a sun map to a view's camera (attachView); null is the scene
 * view's map, which receivers of every other camera bind. `atlasEdge`: the
 * shadow atlas the maps are tiles of (`ShadowAdmissionPlan.atlasEdge`).
 */
export function createShadowGenerator(
  context: ShadowMapContext,
  entry: Entry,
  mapSize: number,
  settings: ShadowSettings,
  view: Camera | null,
  casterBounds: ReturnType<ShadowCasterList["bounds"]> | undefined,
  atlasEdge: number,
): ShadowGenerator {
  const scene = context.scene;
  const directionalLight = entry.light instanceof DirectionalLight;
  // Every map is a tile of the Scene's atlas: once the atlas target has passed, a new tile allocates nothing.
  const validateAllocation = beginShadowAllocationValidation(
    scene.getEngine(),
    shadowAtlasRenderTarget(scene),
  );
  // A view's map is keyed to its camera; the scene view's to the null camera.
  const camera = view ?? undefined;
  // The controller registers directional, point and spot lights only.
  const generator = atlasShadowGenerator(entry.light as LocalShadowLight | DirectionalLight, mapSize, settings.cascades, atlasEdge, camera,
    SHADOW_HALF_TILE_CASCADES[settings.profile], settings.firstCascadeScale);
  const slot = { entry, view: view !== null };
  context.slots.set(generator, slot);
  if (generator instanceof CascadedShadowGenerator) {
    // An atlas sun is built with its count, which may be one; Babylon's setter allows two at least.
    generator.stabilizeCascades = true;
    generator.lambda = CASCADE_UNIFORM_LAMBDA;
    generator.shadowMaxZ = settings.distance;
    // The light block reads both cascades there and mixes them.
    generator.cascadeBlendPercentage = 0.1;
    generator.autoCalcDepthBounds = false;
    generator.depthClamp = true;
    generator.freezeShadowCastersBoundingInfo = true;
    if (casterBounds)
      generator.shadowCastersBoundingInfo.reConstruct(
        casterBounds.min,
        casterBounds.max,
      );
  }
  applyShadowSettings(generator, settings);
  validateAllocation(generator);
  const map = generator.getShadowMap();
  // The new map's list is empty and the casters are unique, so skip
  // addShadowCaster's per-mesh indexOf scan. The constructor has already
  // light-dirtied every mesh that can bind this light's shadow defines.
  if (map) map.renderList = Array.from(context.casters);
  let drawsBefore = 0;
  let indicesBefore = 0;
  map?.onBeforeBindObservable.add(() => {
    drawsBefore = readEngineDrawCalls(scene.getEngine());
    indicesBefore = scene.getActiveIndices();
  });
  map?.onAfterUnbindObservable.add(() => {
    context.counters.drawCalls += Math.max(
      0,
      readEngineDrawCalls(scene.getEngine()) - drawsBefore,
    );
    context.counters.triangles +=
      Math.max(0, scene.getActiveIndices() - indicesBefore) / 3;
  });
  if (generator instanceof CascadedShadowGenerator)
    map?.onBeforeBindObservable.add(
      () => {
        generator.splitFrustum();
        applyCascadeSplit(generator);
      },
      -1,
      true,
    );
  // Registered after Babylon 9.40's native observer: single-map view /
  // projection and the CSM layer are current, caster uniforms are not
  // bound yet. Never derive from the previous frame in applyShadowSettings.
  let preparedBias: EffectiveShadowBias | null = null;
  let clearedForDraw = false;
  let layerTexelSize = 0;
  let layerReach = SMOOTH_CASTER_NORMAL_BIAS_TEXELS;
  // The resolver reads its input synchronously; each map reuses one.
  const biasInput: DirectionalShadowBiasInput = {
    width: 0, height: 0, depth: 0, mapWidth: 0, mapHeight: 0, filter: "none", filterQuality: "low",
    depthClamp: false, authoredDepthBias: 0, authoredNormalBias: 0,
  };
  map?.onBeforeRenderObservable.add((layer) => {
    clearedForDraw = false;
    const settings = slot.entry.settings!;
    const automatic = settings.autoBias && directionalLight;
    const projection = generator instanceof CascadedShadowGenerator
      ? generator.getCascadeProjectionMatrix(layer)
      : generator.projectionMatrix;
    // The pass's own tile: the first cascade's may be larger than the map size, a far one's smaller (`cascadeTileSizes`).
    const tile = shadowTileSize(generator, layer);
    const matrix = projection?.m;
    biasInput.width = automatic && scene.activeCamera && matrix ? Math.abs(2 / matrix[0]) : 0;
    biasInput.height = automatic && scene.activeCamera && matrix ? Math.abs(2 / matrix[5]) : 0;
    biasInput.depth = matrix ? Math.abs(2 / matrix[10]) : 0;
    biasInput.mapWidth = tile;
    biasInput.mapHeight = tile;
    biasInput.filter = generator.usePercentageCloserFiltering ? "pcf"
      : generator.useContactHardeningShadow ? "pcss" : "none";
    biasInput.filterQuality = generator.filteringQuality === ShadowGenerator.QUALITY_HIGH ? "high"
      : generator.filteringQuality === ShadowGenerator.QUALITY_MEDIUM ? "medium" : "low";
    // The vertex-stage clamp (`shadowdebug depthclamp off`) adds no bias in the fragment stage: it biases as unclamped.
    biasInput.depthClamp = generator instanceof CascadedShadowGenerator && generator.depthClamp && !shadowDebugOff(context.scene, "depthclamp");
    biasInput.authoredDepthBias = settings.depthBias;
    biasInput.authoredNormalBias = settings.normalBias;
    const effective = resolveDirectionalShadowBias(biasInput);
    generator.bias = effective.bias;
    generator.normalBias = effective.normalBias;
    const record = preparedBias ??= {
      layer, cameraId: null, renderId: -1, depthBias: 0, normalBias: 0, worldTexelSize: 0, depthScale: 0,
      mode: "manual",
    };
    record.layer = layer;
    record.depthBias = effective.bias;
    record.cameraId = (generator.camera ?? scene.activeCamera)?.id ?? null;
    record.renderId = scene.getRenderId();
    record.normalBias = effective.normalBias;
    record.worldTexelSize = effective.worldTexelSize;
    record.depthScale = effective.depthScale;
    record.mode = !settings.autoBias ? "manual" : automatic ? "directional-auto" : "local-authored";
    layerTexelSize = automatic ? effective.worldTexelSize : 0;
    layerReach = generator instanceof AtlasCascadedShadowGenerator ? shadowCascadeReach(generator, layer) : SMOOTH_CASTER_NORMAL_BIAS_TEXELS;
  });
  // Babylon binds biasAndScaleSM per caster just before these observers run.
  let caster: AbstractMesh | null = null;
  generator.onBeforeShadowMapRenderMeshObservable.add((mesh) => { caster = mesh; });
  generator.onBeforeShadowMapRenderObservable.add((effect) => {
    const normalBias = caster ? casterNormalBias(caster, generator.normalBias, layerTexelSize, layerReach) : generator.normalBias;
    if (normalBias !== generator.normalBias) effect.setFloat3("biasAndScaleSM", generator.bias, normalBias, generator.depthScale);
  });
  // Native readiness probes emit before/after-render without drawing.
  // Only actual RTT passes (including empty maps and snapshot rendering)
  // emit clear before their successful after-render notification. Keep
  // prepared values private until that pass has finished, so evidence
  // cannot relabel a cached map after another camera's readiness probe.
  map?.onClearObservable.add(() => { clearedForDraw = true; });
  map?.onAfterRenderObservable.add((face) => {
    if (!clearedForDraw) return;
    clearedForDraw = false;
    // A new, moved or resumed map samples neutrally until its last face is drawn.
    if (awaitsFirstDraw(generator) && face === (map.isCube ? 5 : 0)) {
      setAwaitingFirstDraw(generator, false);
      if (!slot.entry.standby) generator.setDarkness(0);
    }
    // Effective bias reports the scene view's maps.
    if (!preparedBias || slot.view) return;
    const record = slot.entry.effectiveBias[preparedBias.layer] ??= { ...preparedBias };
    Object.assign(record, preparedBias);
    record.depthBias = generator.bias;
    record.normalBias = generator.normalBias;
  });
  let activePlanes: Plane[] | null = null;
  // Babylon consumes each custom list synchronously, so every map reuses
  // its planes and caster list; upstream views the same side/far planes.
  const planes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
  const upstream = planes.slice(1);
  // Per layer, what its planes hold and what of that Babylon draws, each written over in place: a list shortened to
  // less than half of what it held gives up its storage, which one list for every layer, or one list for both, would
  // do every frame (a cube map's faces, a cascade's casters before and after the retained ones leave).
  const queried: AbstractMesh[][] = [];
  const listed: AbstractMesh[][] = [];
  const fullList: AbstractMesh[] = [];
  if (map)
    map.getCustomRenderList = (layer) => {
      // Until this pass lists again, the shared buffer draws nothing into it.
      context.retained?.discard(generator);
      // `shadowdebug casters off`: the layer is bound and cleared as ever, and draws no caster.
      if (shadowDebugOff(context.scene, "casters")) return NO_CASTERS;
      // `shadowdebug farcascades off`: a far cascade left out of this frame's render draws no caster either, nor does a
      // cascade whose tile this pass keeps (`keepsCascade`).
      if (generator instanceof AtlasCascadedShadowGenerator && (generator.takesKeptPass(layer) || generator.defersCascade(layer)))
        return NO_CASTERS;
      // Nor does a local light's face that keeps its tile (`keepsFace`).
      if (generator instanceof AtlasShadowGenerator && generator.takesKeptPass(layer)) return NO_CASTERS;
      const transform =
        generator instanceof CascadedShadowGenerator
          ? generator.getCascadeTransformMatrix(layer)
          : generator.getTransformMatrix();
      if (!transform) return null;
      Frustum.GetPlanesToRef(transform, planes);
      const area = isAtlasShadow(generator) ? generator.takePassArea() : null;
      if (area) narrowToArea(planes, transform.m, area);
      activePlanes =
        directionalLight && slot.entry.settings!.filter === "pcf"
          ? upstream
          : planes;
      // A readiness probe that asks only some meshes lists only those: the others answer without being asked.
      const asked = readinessProbeListScope();
      const casters = (queried[layer] ??= []);
      if (asked) context.spatial.queryPlanesOf(asked, activePlanes, casters);
      else {
        context.spatial.queryPlanes(activePlanes, casters);
        // A frame whose caster walk also ran the full path lists the full way too: every caster in the planes, read
        // from the mesh, less those that draw nothing now. It must give the same casters in the same order; a
        // disagreement is counted and the full list drawn.
        if (context.listCheck?.due()) {
          const full = context.spatial.queryPlanes(activePlanes, fullList, true);
          let kept = 0;
          const blended = context.blendedDraws?.() ?? false;
          for (const mesh of full) if (!castsNoShadowDepth(mesh, blended)) full[kept++] = mesh;
          full.length = kept;
          let misses = Math.abs(full.length - casters.length);
          for (let index = 0; index < Math.min(full.length, casters.length); index++) if (full[index] !== casters[index]) misses++;
          if (misses) {
            context.listCheck.miss(misses);
            for (let index = 0; index < full.length; index++) casters[index] = full[index]!;
            casters.length = full.length;
          }
        }
      }
      // The index never plane-culls deforming casters: one whose bounds follow its pose is culled here, by them. A
      // local map ends at its light's range, so anything that cannot reach it draws nothing.
      // A mesh a world view does not draw yet casts nothing either.
      const light = generator.getLight();
      const range = !directionalLight && "range" in light && Number.isFinite(light.range) ? light.range as number : undefined;
      const position = range === undefined ? undefined : (light as LocalShadowLight).getAbsolutePosition();
      // A cascade after the first leaves out a caster too small to resolve in its texels, judged by the whole mesh's
      // bounds (a thin-instance batch's include its instances); deforming bounds are not the caster's, unless they
      // follow it.
      const minTexels = layer > 0 && generator instanceof AtlasCascadedShadowGenerator ? generator.farCasterMinTexels : 0;
      const size = minTexels ? shadowTileSize(generator, layer) : 0;
      const scale = minTexels ? cascadeTexelScale(transform.m) : 0;
      // A caster whose shadow cannot show where the view reads this cascade.
      const reach = !asked && generator instanceof AtlasCascadedShadowGenerator ? cascadeReach(generator, context.scene) : null;
      let kept = 0;
      // A retained caster is drawn from the shared buffer (the observer below): Babylon's list leaves it out.
      const retained = context.retained?.begin(generator, activePlanes) ? context.retained : null;
      const list = (listed[layer] ??= []);
      const hides = hasRevealPending(context.scene), numbers = boundsInNumbers(context.scene);
      const rigid = !asked && context.spatial.rigid.known ? context.spatial.rigid.flags : null;
      for (let index = 0; index < casters.length; index++) {
        const mesh = casters[index]!;
        // One that does not deform is neither posed nor out of its own bounds, which `deformsWithinBounds` would ask.
        const still = rigid !== null && rigid[index] === 1;
        const posed = !still && deformsWithinBounds(mesh);
        // A moved one's numbers, read by the frame's caster walk, leave its bounding info's update due.
        const bounds = numbers && still && (position || minTexels || reach) ? worldBounds(mesh) : null;
        if (reach && (still || posed || !hasDeformingShadowBounds(mesh)) && !reachesInBox(reach, layer, mesh, bounds)) continue;
        if (!(hides && isRevealPending(mesh)) &&
          (!position || (bounds ? boundsWithinShadowRange(bounds, position, range!) : casterWithinShadowRange(mesh, position, range!))) &&
          (!posed || !boxOutside(mesh.getBoundingInfo().boundingBox, activePlanes)) &&
          (!minTexels || castsIntoCascade(scale, bounds ? bounds[9]! : mesh.getBoundingInfo().boundingSphere.radiusWorld, size, minTexels) ||
            (!posed && !still && hasDeformingShadowBounds(mesh))) &&
          !retained?.take(mesh)) list[kept++] = mesh;
      }
      list.length = kept;
      return list;
    };
  // After the layer's clear (the map's own observer, added first) and before Babylon's casters: the layer listed last.
  if (map && context.retained) {
    const retained = context.retained;
    // Before the frame's first map binds a page: every row its layers read, uploaded outside any render pass.
    map.onBeforeBindObservable.add(() => retained.prepareFrame());
    (map as unknown as { _objectRenderer: ObjectRenderer })._objectRenderer.onBeforeRenderingManagerRenderObservable.add(() => {
      retained.draw(generator);
    });
  }
  generator.customAllowRendering = (part) => {
    // A deforming mesh's parts are where its pose puts them; one whose bounds follow its pose was culled as a whole,
    // and its parts share those bounds.
    if (hasDeformingShadowBounds(part.getMesh())) return true;
    // Babylon draws a mesh's instances in its parts' batches: culled by the mesh's own box, they would draw where it is.
    if (part.getRenderingMesh().hasInstances) return true;
    if (!activePlanes || part.getMesh().subMeshes.length < 2)
      return true;
    const box = part.getBoundingInfo()?.boundingBox;
    return !box || !boxOutside(box, activePlanes);
  };
  return generator;
}

const askedBox = new Float64Array(6);

/** Whether the shadow of `mesh`, whose bounds hold what it draws, can show where `cascade` is read (`CascadeReach.reaches`). */
function reachesInBox(reach: CascadeReach, cascade: number, mesh: AbstractMesh, bounds: Float64Array | null): boolean {
  if (bounds) return reach.reaches(cascade, bounds);
  const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox, box = askedBox;
  box[0] = min.x; box[1] = min.y; box[2] = min.z; box[3] = max.x; box[4] = max.y; box[5] = max.z;
  return reach.reaches(cascade, box);
}

/**
 * Moves the side planes of a tile's view (`Frustum.GetPlanesToRef` of its view-projection `transform`, orthographic or
 * perspective) in to `area` of it: `clip x >= minX * clip w`, and so on.
 */
function narrowToArea(planes: readonly Plane[], transform: ArrayLike<number>, area: CascadeArea): void {
  sidePlane(planes[2]!, transform, 0, 1, area.minX);
  sidePlane(planes[3]!, transform, 0, -1, area.maxX);
  sidePlane(planes[4]!, transform, 1, -1, area.maxY);
  sidePlane(planes[5]!, transform, 1, 1, area.minY);
}

/** `plane` as the half-space where clip `axis` (0 for x, 1 for y) lies on the `side` (1 above, -1 below) of `limit` times w. */
function sidePlane(plane: Plane, m: ArrayLike<number>, axis: number, side: 1 | -1, limit: number): void {
  const x = side * (m[axis]! - limit * m[3]!), y = side * (m[axis + 4]! - limit * m[7]!), z = side * (m[axis + 8]! - limit * m[11]!);
  const length = Math.hypot(x, y, z) || 1;
  plane.normal.set(x / length, y / length, z / length);
  plane.d = side * (m[axis + 12]! - limit * m[15]!) / length;
}

/** Whether `box` lies wholly behind one of `planes`: nothing of it is in the volume they bound. */
function boxOutside(box: BoundingBox, planes: readonly Plane[]): boolean {
  for (const plane of planes) {
    const n = plane.normal;
    if (
      n.x * (n.x >= 0 ? box.maximumWorld.x : box.minimumWorld.x) +
        n.y * (n.y >= 0 ? box.maximumWorld.y : box.minimumWorld.y) +
        n.z * (n.z >= 0 ? box.maximumWorld.z : box.minimumWorld.z) +
        plane.d <
      0
    )
      return true;
  }
  return false;
}

/** Keep a new, moved or resumed map from sampling empty or stale depth before it draws. */
export function neutralUntilRendered(generator: ShadowGenerator): void {
  generator.setDarkness(NEUTRAL_DARKNESS);
  setAwaitingFirstDraw(generator, true);
  generator.getShadowMap()?.resetRefreshCounter();
}

export function applyShadowSettings(
  generator: ShadowGenerator,
  settings: ShadowSettings,
): void {
  generator.filter =
    settings.filter === "pcss"
      ? ShadowGenerator.FILTER_PCSS
      : ShadowGenerator.FILTER_PCF;
  generator.contactHardeningLightSizeUVRatio = settings.softness;
  generator.filteringQuality =
    settings.filterQuality === "high"
      ? ShadowGenerator.QUALITY_HIGH
      : settings.filterQuality === "medium"
        ? ShadowGenerator.QUALITY_MEDIUM
        : ShadowGenerator.QUALITY_LOW;
  generator.bias = settings.depthBias;
  generator.normalBias = settings.normalBias;
  generator.frustumEdgeFalloff = 0;
  if (generator instanceof AtlasShadowGenerator) {
    generator.filterReferenceSize = settings.localMapSize;
    generator.autoBias = settings.autoBias;
  }
  if (generator instanceof AtlasCascadedShadowGenerator) {
    generator.fadeFraction = settings.fadeFraction;
    generator.autoBias = settings.autoBias;
    generator.farCasterMinTexels = SHADOW_FAR_CASTER_MIN_TEXELS[settings.profile];
  }
}

/**
 * A map for `light` built as an admitted map is (`createShadowGenerator`, with `settings`, `mapSize` and, for a tile of
 * an `atlasEdge`-texel atlas, its edge) that no admission counts and no receiver binds: out of the controller's slots,
 * off the light, and out of the Scene's texture list (views count the Scene's textures, and one added would ask each
 * for a strict readiness probe). It awaits no first draw. A light's own map stays attached.
 */
export function createDetachedShadowGenerator(
  maps: ShadowMapContext, light: Entry["light"], settings: ShadowSettings, mapSize: number, atlasEdge: number,
): ShadowGenerator {
  const entry: Entry = {
    light, requested: true, priority: 0, generator: null, key: null, settings, mapSize,
    reason: null, failedKey: "", recovery: null, resetAllocation: false, status: "disabled", standby: false,
    admittedAt: -Infinity, distanceSquared: 0, effectiveBias: [],
  };
  const scene = maps.scene as unknown as { _blockEntityCollection: boolean };
  const blocked = scene._blockEntityCollection;
  scene._blockEntityCollection = true;
  // A light holding a standby map keeps it: a new generator replaces its light's map for the same camera key.
  const attached = light._shadowGenerators;
  const holding = attached ? [...attached] : [];
  let generator: ShadowGenerator;
  try {
    generator = createShadowGenerator(maps, entry, mapSize, settings, null, undefined, atlasEdge);
  } finally {
    scene._blockEntityCollection = blocked;
  }
  maps.slots.delete(generator);
  detachShadowGenerator(generator);
  if (attached && holding.length) {
    light._shadowGenerators = attached;
    for (const [camera, owner] of holding) attached.set(camera, owner);
  }
  setAwaitingFirstDraw(generator, false);
  return generator;
}

/** Takes `generator` off its light, so receivers never bind it (`light.getShadowGenerator()` does not return it). */
function detachShadowGenerator(generator: ShadowGenerator): void {
  const light = generator.getLight();
  const generators = light._shadowGenerators;
  if (!generators) return;
  for (const [camera, attached] of generators) if (attached === generator) generators.delete(camera);
  if (!generators.size) light._shadowGenerators = null;
}
