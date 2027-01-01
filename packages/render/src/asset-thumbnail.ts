import { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Material } from "@babylonjs/core/Materials/material";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { DEFAULT_THUMBNAIL_MAX_EDGE } from "@haptic/assets";
import type { SerializedScene } from "@haptic/core";
import type { MaterialDocument, MaterialFunctionDocument } from "@haptic/shader-graph";
import { EditorSceneSync } from "./editor-scene-sync";
import { isEditorBillboardMesh, trackEditorBillboardTextures } from "./editor-billboard";
import { isEditorCameraModel } from "./editor-camera-model";
import { isEditorVolumeMesh } from "./editor-volume";
import { isColliderVisualMesh } from "./collider-visual";
import { isSkyboxMesh } from "./skybox";
import { hasSurfaceVisual } from "./scene-loader";
import { MaterialLibrary, type MaterialResolveOptions } from "./material-library";
import {
  createMaterialPreviewScene, createPreviewRenderTarget, isDecalDomainMaterial, MATERIAL_PREVIEW_USER_INTERFACE_NAME, renderPreviewFrame,
  retargetPreviewCamera,
} from "./material-preview";
import { isMaterialFallback } from "./material-fallback";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import type { MeshAssetContext } from "./mesh-assets";
import { applyMaterialToVisualMeshes } from "./visual-meshes";
import { acquireMaterialTexture, bindResourceCacheToHandle, environmentContainer, materialTextureSampling, resourceCacheForEngine, type TextureResources } from "./resource-cache";
import { waitUntilReady } from "./preview-readiness";
import { PreparationTimedOut } from "./scene-render-coordinator";
import { createHeldThreadBound, createHeldThreadBudget, SCENE_CAPTURE_CEILING_MS, type HeldThreadBudget } from "./stall-deadline";
import { DriverCompileWatch, renewOnCompileProgress } from "./driver-compile";
import { withCaptureEffects } from "./effect-bridge";
import { isEnvironmentLightingReady } from "./environment-lighting";
import { lightThumbnailFromSky } from "./thumbnail-sky";
import { multipliedImageRgba, readDrawnTarget, transparentImageRgba } from "./flip-read-pixels";
import { encodeRgbaPngCompressed } from "./png-encode";
import { thumbnailMiss, type ThumbnailCaptureResult } from "./thumbnail-capture";

type ThumbnailAssets = {
  materials: ReadonlyMap<string, MaterialDocument>;
  functions?: Record<string, MaterialFunctionDocument>;
  assets?: MeshAssetContext;
};

/** The Material documents a capture may draw, with the functions and texture bytes they read. */
export type ThumbnailMaterialSources = {
  materials: ReadonlyMap<string, MaterialDocument>;
  functions?: Record<string, MaterialFunctionDocument>;
  textureBytes?: ReadonlyMap<string, Uint8Array | Blob>;
};

/**
 * One capture's Materials, compiled by the real compiler on its Scene. Each is warmed at acquisition, since the
 * capture draws right after: a program that cannot link fails it. `preparations` settle true once each is ready.
 */
export function thumbnailMaterials(
  engine: AbstractEngine,
  scene: Scene,
  sources: ThumbnailMaterialSources,
  cache: TextureResources,
) {
  const preparations: Promise<boolean>[] = [];
  const resolved = new Map<string, Material | null>();
  const functions = sources.functions ?? {};
  let unavailable = false;
  const library = new MaterialLibrary({
    functions: () => functions,
    acquireTexture: (guid, _scene, filter) => {
      const bytes = sources.textureBytes?.get(guid);
      return bytes ? acquireMaterialTexture(cache, guid, engine, bytes, materialTextureSampling(filter)) : null;
    },
    textureIdentity: (guid) => sources.textureBytes?.has(guid) ? guid : undefined,
    isCubeTexture: (guid) => { const bytes = sources.textureBytes?.get(guid); return bytes !== undefined && environmentContainer(bytes) !== null; },
    warmFirstAcquisition: true,
  });
  const resolve = (guid: string, options?: MaterialResolveOptions): Material | null => {
    if (options?.instanceKey) {
      const document = sources.materials.get(guid);
      const material = document ? library.resolve(scene, guid, document, options) : null;
      if (material?.mode === NodeMaterialModes.Material && !isMaterialFallback(material)) return material;
      unavailable = true;
      return null;
    }
    const key = `${guid}:${options?.unlit === true}`;
    if (resolved.has(key)) return resolved.get(key) ?? null;
    const document = sources.materials.get(guid);
    const acquired = document ? library.acquire(scene, guid, document, options) : null;
    if (!acquired?.ok || acquired.material.mode !== NodeMaterialModes.Material) {
      unavailable = true;
      resolved.set(key, null);
      return null;
    }
    resolved.set(key, acquired.material);
    preparations.push(acquired.ready.then((diagnostics) => diagnostics.length === 0));
    return acquired.material;
  };
  return { library, resolve, preparations, unavailable: () => unavailable };
}

export type AssetThumbnailRequest = ThumbnailAssets & (
  | { kind: "Material"; materialGuid: string }
  /** `view` "2d" draws the Prefab as the 2D view shows it (`frameMeshes2D`); "3d" from the angled preview pose. */
  | { kind: "ActorPrefab"; prefab: SerializedScene; view: "2d" | "3d" }
);

const PREPARATION_TIMEOUT_MS = 30_000;

/**
 * What every wait of one capture shares: its held-thread budget and its compile
 * progress watch, and whether a wait's own bound ran out (`timedOut`).
 */
type CaptureBounds = { budget: HeldThreadBudget; compiles: DriverCompileWatch; timedOut: boolean };

/**
 * Bound loading/readback time and let a superseded project retire its capture.
 * Time the thread was held (a synchronous shader link, a throttled timer) is not
 * charged against the bound, up to the capture's shared budget, and the bound
 * starts again while shaders keep finishing on the Engine, up to the watch's
 * ceiling.
 */
async function whileCurrent<T>(work: Promise<T>, current: () => boolean, bounds: CaptureBounds, timeout = PREPARATION_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = createHeldThreadBound(timeout, bounds.budget, renewOnCompileProgress(bounds.compiles));
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        const check = () => {
          if (!current()) {
            reject(new Error("Asset thumbnail capture ended."));
            return;
          }
          if (bound.expired()) {
            bounds.timedOut = true;
            reject(new Error("Asset thumbnail capture expired."));
            return;
          }
          timer = setTimeout(check, 16);
        };
        check();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function drawnSurface(mesh: AbstractMesh): boolean {
  return mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 &&
    !mesh.isBlocked && mesh.getTotalVertices() > 0 &&
    !(mesh instanceof Mesh && (isEditorBillboardMesh(mesh) || isColliderVisualMesh(mesh))) &&
    !isEditorCameraModel(mesh) && !isEditorVolumeMesh(mesh) && !isSkyboxMesh(mesh);
}

/** The world bounds of all visual parts together, including offset children and imported bounds. */
function worldBounds(meshes: AbstractMesh[]): { min: Vector3; max: Vector3 } {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    if (mesh.skeleton) {
      mesh.skeleton.prepare(true);
      mesh.refreshBoundingInfo({ applySkeleton: true });
    }
    const box = mesh.getBoundingInfo().boundingBox;
    Vector3.CheckExtends(box.minimumWorld, min, max);
    Vector3.CheckExtends(box.maximumWorld, min, max);
  }
  return { min, max };
}

/** Frame all visual parts together from the preview's angled pose. */
function frameMeshes(host: ReturnType<typeof createMaterialPreviewScene>, meshes: AbstractMesh[]): boolean {
  const { min, max } = worldBounds(meshes);
  const diameter = Vector3.Distance(min, max);
  if (!Number.isFinite(diameter) || diameter <= 0) return false;
  retargetPreviewCamera(host.camera, min.add(max).scale(0.5));
  host.camera.lowerRadiusLimit = null;
  host.camera.upperRadiusLimit = null;
  host.camera.radius = diameter * 1.2;
  host.camera.minZ = Math.max(0.0001, diameter / 1000);
  host.camera.maxZ = Math.max(100, diameter * 4);
  return true;
}

/** The share of the square frame a 2D capture's larger side fills: a 5% margin on each side. */
const FLAT_FILL = 0.9;

/**
 * Frame the parts as the 2D view shows them: orthographic and front-on, looking along +Z at the XY plane (X right,
 * Y up), so depth (Z-Order) only orders the draw. The square window centres the XY bounds and keeps their aspect.
 */
function frameMeshes2D(host: ReturnType<typeof createMaterialPreviewScene>, meshes: AbstractMesh[]): boolean {
  const { min, max } = worldBounds(meshes);
  const half = Math.max(max.x - min.x, max.y - min.y) / 2 / FLAT_FILL;
  const depth = max.z - min.z;
  if (!Number.isFinite(half) || !Number.isFinite(depth) || half <= 0) return false;
  const { camera } = host;
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -half;
  camera.orthoRight = half;
  camera.orthoBottom = -half;
  camera.orthoTop = half;
  camera.lowerRadiusLimit = null;
  camera.upperRadiusLimit = null;
  // The target first: setting it recomputes the angles from the camera's position.
  camera.setTarget(new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2));
  camera.alpha = -Math.PI / 2;
  camera.beta = Math.PI / 2;
  // Stand clear of the nearest part by `clearance`; the far plane passes the farthest by as much.
  const clearance = Math.max(1, half, depth);
  camera.radius = depth / 2 + clearance;
  camera.minZ = clearance / 2;
  camera.maxZ = depth + 2 * clearance;
  return true;
}

/**
 * One shared-engine, one-frame capture. Material graphs use the real compiler;
 * prefabs use the editor's hierarchy/model realization without running scripts.
 * The owner queues calls; no Engine, render loop, or persistent Scene is created.
 * `ceilingMs` ends the capture whatever compiles meanwhile (a retry passes a
 * longer one); a capture that runs out reports `expired`.
 */
export async function captureAssetThumbnailPng(
  engine: AbstractEngine,
  request: AssetThumbnailRequest,
  shouldContinue: () => boolean = () => true,
  maxEdge = DEFAULT_THUMBNAIL_MAX_EDGE,
  ceilingMs = SCENE_CAPTURE_CEILING_MS,
): Promise<ThumbnailCaptureResult> {
  if (!shouldContinue()) return { outcome: "cancelled" };
  return withCaptureEffects(engine, () => captureThumbnailFrame(engine, request, shouldContinue, maxEdge, ceilingMs));
}

async function captureThumbnailFrame(
  engine: AbstractEngine,
  request: AssetThumbnailRequest,
  shouldContinue: () => boolean,
  maxEdge: number,
  ceilingMs: number,
): Promise<ThumbnailCaptureResult> {
  // Every wait of this capture credits held time from one budget, so a capture
  // that never becomes ready cannot hold the serialized thumbnail queue for a
  // full budget at each step; one compile watch gives them one ceiling, which
  // also ends the capture's own preparation (`current`).
  const compiles = new DriverCompileWatch(engine, undefined, ceilingMs);
  const bounds: CaptureBounds = { budget: createHeldThreadBudget(), compiles, timedOut: false };
  const { budget } = bounds;
  const host = createMaterialPreviewScene(engine, { mesh: "sphere" });
  const releaseCaptureIcons = trackEditorBillboardTextures(engine);
  const binding = bindResourceCacheToHandle(resourceCacheForEngine(engine));
  const controller = new AbortController();
  const current = () => shouldContinue() && !host.scene.isDisposed && performance.now() < compiles.ceiling;
  /** No image because a wait's bound or the capture's ceiling ran out, rather than for a reason of the asset. */
  const ranOut = () => thumbnailMiss(shouldContinue(), { ceiling: compiles.ceiling, stalled: bounds.timedOut });
  const { library, resolve: resolveMaterial, preparations, unavailable } = thumbnailMaterials(engine, host.scene, {
    materials: request.materials, functions: request.functions, textureBytes: request.assets?.textureBytes,
  }, binding.cache);
  let sync: EditorSceneSync | undefined;
  let target: RenderTargetTexture | undefined;
  /** The Material a Material's own thumbnail shows. */
  let shown: Material | undefined;
  try {
    let meshes: AbstractMesh[];
    if (request.kind === "Material") {
      const material = resolveMaterial(request.materialGuid);
      if (!material) return thumbnailMiss(shouldContinue());
      shown = material;
      if (acceptsUserInterfaceMaterial(material)) {
        // A User Interface Material fills the frame on the preview's flat quad, as in the Material editor.
        host.applyMaterial(material);
        meshes = [host.scene.getMeshByName(MATERIAL_PREVIEW_USER_INTERFACE_NAME)!];
      } else if (isDecalDomainMaterial(material)) {
        // A Decal Material projects onto the preview's decal stage.
        host.applyMaterial(material);
        lightThumbnailFromSky(host.scene);
        meshes = [...host.decalStageMeshes()];
      } else {
        // Always a sphere, independent of the Material document's preview choice.
        applyMaterialToVisualMeshes(host.mesh, material);
        lightThumbnailFromSky(host.scene);
        meshes = [host.mesh];
      }
    } else {
      host.mesh.isVisible = false;
      host.scene.shadowsEnabled = false;
      sync = new EditorSceneSync(host.scene, undefined, { resolveMaterial, preparationPriority: "background",
        releaseMaterialInstance: (key, guid) => library.releaseInstance(key, guid),
        validateMaterialParameter: (guid, name, value) => {
          const document = request.materials.get(guid);
          return !!document && library.acceptsParameter(document, name, value);
        },
      });
      // Simplifying imported models for automatic LOD would repeat expensive
      // work for a single 128px frame; thumbnail Scenes have no distant views.
      const modelPayloads = request.assets?.modelPayloads && new Map(
        [...request.assets.modelPayloads].map(([guid, payload]) => [guid, { ...payload, autoLod: false }]),
      );
      await whileCurrent(sync.applyAsync(request.prefab, {
        signal: controller.signal,
        assets: { ...request.assets, modelPayloads, resourceCache: binding.cache, resolveMaterial },
      }), current, bounds);
      await whileCurrent(sync.whenEditorModelsReady(), current, bounds);
      // After the sync, which applies the environment the actor's document has: none. What draws flat is unlit.
      if (request.view !== "2d") lightThumbnailFromSky(host.scene);
      for (const animation of host.scene.animationGroups) animation.stop();
      meshes = [...new Set(request.prefab.actors.flatMap((actor) => {
        if (!hasSurfaceVisual(actor)) return [];
        // The prefab editor's root marker is chrome, not authored geometry.
        if (actor.components.every((component) => component.classId === "MeshComponent" && component.properties.meshKind === "pivot")) return [];
        return sync!.visualMeshesForActor(actor.id);
      }))].filter(drawnSurface);
      const surfaces = new Set(meshes);
      // outputRenderTarget renders the Scene's active queue; keep helper meshes
      // out without disabling a parent that carries authored child transforms.
      for (const mesh of host.scene.meshes) if (!surfaces.has(mesh)) mesh.isVisible = false;
    }
    // The flat quad's orthographic view already fills the frame.
    const frame = request.kind === "ActorPrefab" && request.view === "2d" ? frameMeshes2D : frameMeshes;
    if (unavailable() || (!host.flat && !frame(host, meshes))) return thumbnailMiss(shouldContinue());
    if (!(await whileCurrent(Promise.all(preparations), current, bounds)).every(Boolean)) return thumbnailMiss(shouldContinue());
    // A wait ends unready when the capture stopped being current (cancelled, past
    // its ceiling, or its Scene was disposed) or its bound ran out. A disposed
    // Scene is no time limit, as in `whileCurrent`.
    // The sky's light comes first: a Material asked before it would link once without it and once with it.
    if (!(await waitUntilReady(() => isEnvironmentLightingReady(host.scene) && meshes.every((mesh) => mesh.isReady(true)), current, budget, compiles))) {
      bounds.timedOut = !host.scene.isDisposed;
      return ranOut();
    }
    // Scene sync applies the authored background; captures remain transparent.
    // What a Multiply Material does shows only over something: white, where its colour is seen as it is.
    const multiplies = !!shown && !isDecalDomainMaterial(shown) && shown.alphaMode === Constants.ALPHA_MULTIPLY;
    host.scene.clearColor = multiplies ? new Color4(1, 1, 1, 0) : new Color4(0, 0, 0, 0);
    host.scene.activeCamera = host.camera;
    const size = Number.isFinite(maxEdge) ? Math.max(1, Math.min(512, Math.floor(maxEdge))) : DEFAULT_THUMBNAIL_MAX_EDGE;
    target = createPreviewRenderTarget("assetThumbnail", { width: size, height: size }, host.scene);
    host.camera.outputRenderTarget = target;
    if (!(await renderPreviewFrame(host, current, budget, compiles))) {
      bounds.timedOut = !host.scene.isDisposed;
      return ranOut();
    }
    const readback = await whileCurrent(readDrawnTarget(target), current, bounds);
    if (!readback || !current()) return ranOut();
    const pixels = readback instanceof ArrayBuffer ? new Uint8Array(readback)
      : new Uint8Array(readback.buffer, readback.byteOffset, readback.byteLength);
    if (pixels.byteLength < size * size * 4) return thumbnailMiss(shouldContinue());
    const image = (multiplies ? multipliedImageRgba : transparentImageRgba)(pixels.subarray(0, size * size * 4), size, size);
    return { outcome: "captured", png: await encodeRgbaPngCompressed(size, size, image) };
  } catch (error) {
    // A wait that reached the ceiling rejects without saying why (ranOut tells it
    // by the clock), unlike the frame graph's own preparation bound.
    if (error instanceof PreparationTimedOut) bounds.timedOut = true;
    return ranOut();
  } finally {
    controller.abort();
    host.camera.outputRenderTarget = null;
    target?.dispose();
    sync?.dispose();
    library.dispose();
    // The Scene still holds cache-bound resources until its renderer releases.
    await host.whenReleased().catch(() => {});
    binding.dispose();
    // The Engine keeps its icons; those only this capture loaded go with it.
    releaseCaptureIcons();
  }
}
