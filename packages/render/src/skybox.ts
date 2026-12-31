import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Scene } from "@babylonjs/core/scene";
import {
  DEFAULT_SKYBOX_SIZE,
  SKYBOX_FACE_KEYS,
  emptySkyboxFaces,
  parseSkyboxFaces,
  parseSkyboxSize,
  skyboxFaceGuids,
  type SkyboxFaces,
  type SkyboxProperties,
} from "@haptic/core";
import { RAW_RGBA_TEXTURE_HEADER_BYTES, readRawRgbaTextureHeader, textureSourceBytes } from "@haptic/assets";
import { engineDefaultSkyboxFaceUrl } from "./default-skybox/faces";
import type { MeshAssetContext } from "./mesh-assets";
import { atmosphereSkyOf, createAtmosphereMesh } from "./atmosphere-sky";
import { isKtx2Source, ktx2ToPng } from "./ktx2-image";
import { encodeRgbaPng } from "./png-encode";
import {
  resourceCacheForEngine,
  type DecodedFaces,
  type TextureResources,
  type ResourceLease,
} from "./resource-cache";
import { RENDERING_GROUP } from "./sorting";

export { encodeRgbaPng as encodePngRgba };

export const ENGINE_DEFAULT_SKYBOX_GUID = "engine-default-skybox";
const preparations = new WeakMap<AbstractMesh, Promise<void>>();

/** Owned cube upload/accounting work captured when this skybox was constructed. */
export function skyboxMeshPreparation(mesh: AbstractMesh): Promise<void> | undefined {
  return preparations.get(mesh);
}

/** ResourceCache key for a skybox cubemap (not a project Texture guid). */
export function skyboxCubeCacheGuid(faces?: SkyboxFaces | null): string {
  const parsed = parseSkyboxFaces(faces);
  if (skyboxFaceGuids(parsed).length === 0) return ENGINE_DEFAULT_SKYBOX_GUID;
  return `skybox:${SKYBOX_FACE_KEYS.map((key) => parsed[key] ?? "default").join(",")}`;
}

export function isSkyboxMesh(mesh: AbstractMesh): boolean {
  return Boolean((mesh.metadata as { skybox?: boolean } | null)?.skybox);
}

function createEngineDefaultCubeTexture(scene: Scene, cache: TextureResources = resourceCacheForEngine(scene.getEngine())): ResourceLease<CubeTexture> {
  return cache.acquireCubeTextureFromImages(ENGINE_DEFAULT_SKYBOX_GUID, scene, SKYBOX_FACE_KEYS.map((face) => engineDefaultSkyboxFaceUrl(face)));
}

export function resolveSkyboxCubeTexture(scene: Scene, faces: SkyboxFaces = emptySkyboxFaces(), assets?: MeshAssetContext): ResourceLease<CubeTexture> {
  const parsed = parseSkyboxFaces(faces);
  const cache = assets?.resourceCache ?? resourceCacheForEngine(scene.getEngine());
  if (skyboxFaceGuids(parsed).length === 0) return createEngineDefaultCubeTexture(scene, cache);
  const sources: ResourceLease<string>[] = [];
  const pendingSources: ResourceLease<string>[] = [];
  /** Compressed faces (a Texture of Usage Albedo, say), which the browser's image pipeline cannot decode. */
  const compressed = new Map<number, Uint8Array | Blob>();
  try {
    const files = SKYBOX_FACE_KEYS.map((key, index) => {
      const guid = parsed[key];
      const bytes = guid ? assets?.textureBytes?.get(guid) : undefined;
      if (!guid || !bytes) return engineDefaultSkyboxFaceUrl(key);
      // CubeTexture.CreateFromImages decodes through the browser image pipeline; convert HRGB raw-RGBA bytes to PNG.
      const raw = textureSourceBytes(bytes);
      const rawHeader = raw && readRawRgbaTextureHeader(raw);
      const decodable = rawHeader
        ? encodeRgbaPng(rawHeader.width, rawHeader.height, raw.subarray(RAW_RGBA_TEXTURE_HEADER_BYTES))
        : bytes;
      if (isKtx2Source(decodable)) compressed.set(index, decodable);
      const lease = cache.acquireBlobUrl(guid, decodable);
      sources.push(lease);
      // Native cube upload may outlive a handle's outstanding-lease safety net.
      pendingSources.push(cache.acquireExisting(lease.resource));
      return lease.resource;
    });
    const cube = cache.acquireCubeTextureFromImages(skyboxCubeCacheGuid(parsed), scene, files, false, compressed.size
      ? () => decodeFaces(scene.getEngine(), files, compressed) : undefined);
    const finishPreparation = () => { for (const source of pendingSources) source.release(); };
    if (cube.ready) void cube.ready.then(finishPreparation, finishPreparation); else finishPreparation();
    let released = false;
    return { resource: cube.resource, key: cube.key, ready: cube.ready, release() {
      if (released) return;
      released = true;
      cube.release();
      for (const source of sources) source.release();
    } };
  } catch (error) {
    for (const source of pendingSources) source.release();
    for (const source of sources) source.release();
    throw error;
  }
}

/** `files` with each compressed face as a PNG of its own. */
async function decodeFaces(engine: AbstractEngine, files: readonly string[], compressed: ReadonlyMap<number, Uint8Array | Blob>): Promise<DecodedFaces> {
  const pictures = new Map(await Promise.all([...compressed].map(async ([index, source]) => [index, await ktx2ToPng(engine, source)] as const)));
  const urls = new Map([...pictures].map(([index, png]) => [index, URL.createObjectURL(new Blob([png], { type: "image/png" }))]));
  return {
    files: files.map((file, index) => urls.get(index) ?? file),
    release: () => { for (const url of urls.values()) URL.revokeObjectURL(url); },
  };
}

export function createSkyboxMesh(
  scene: Scene,
  name: string,
  cubeLease: ResourceLease<CubeTexture>,
  size = DEFAULT_SKYBOX_SIZE,
): Mesh {
  const cubeTexture = cubeLease.resource;
  let mesh: Mesh | undefined;
  let material: PBRMaterial | undefined;
  let released = false;
  /**
   * Gives the cube back while the material is still bound: marking the material dirty resolves every mesh's material,
   * and a mesh left without one resolves the Scene's default Material, creating it.
   */
  const detachCube = () => {
    if (material?.reflectionTexture === cubeTexture) material.reflectionTexture = null;
  };
  const release = () => {
    if (released) return;
    released = true;
    try { detachCube(); material?.dispose(false, false); } finally { cubeLease.release(); }
  };
  try {
    mesh = CreateBox(name, { size: parseSkyboxSize(size) }, scene);
    // A box of its own size, drawn past any far clip.
    mesh.ignoreCameraMaxZ = true;
    material = new PBRMaterial(`${name}:skybox`, scene);
    const ownedMaterial = material;
    const ownedMesh = mesh;
    material.backFaceCulling = false;
    material.disableLighting = true;
    material.twoSidedLighting = true;
    // Infinite-far sky depth is not comparable with ordinary camera depth.
    material.disableDepthWrite = true;
    cubeTexture.coordinatesMode = Texture.SKYBOX_MODE;
    withoutLazyIrradiance(cubeTexture);
    material.reflectionTexture = cubeTexture;
    // The sky shows its pictures as they are, as an Atmosphere does: Environment Intensity (`scene.iblIntensity`, 0 with
    // Image-Based Lighting off) scales the light a sky gives, and Babylon scales the picture with it.
    material.onBindObservable.add(() => {
      (ownedMaterial as unknown as { _uniformBuffer: UniformBuffer })._uniformBuffer.updateFloat2("vReflectionInfos", cubeTexture.level, 0);
    });
    material.onDisposeObservable.add(() => {
      if (ownedMaterial.reflectionTexture === cubeTexture) {
        ownedMaterial.reflectionTexture = null;
      }
    });
    mesh.material = material;
    mesh.onDisposeObservable.addOnce(release);
    if (cubeLease.ready) {
      preparations.set(mesh, cubeLease.ready);
      void cubeLease.ready.catch((error: unknown) => {
        if (released || ownedMesh.isDisposed()) return;
        // An initial failure leaves a disabled placeholder, with no abandoned
        // material keeping scene readiness blocked. Staged owners retire it.
        if (ownedMesh.material === ownedMaterial) {
          detachCube();
          ownedMesh.material = null;
          ownedMesh.setEnabled(false);
        }
        release();
        console.warn(`[render] Skybox ${name} preparation failed: ${String(error)}`);
      });
    }
    return markSkybox(mesh);
  } catch (error) {
    try { mesh?.dispose(); } finally { release(); }
    throw error;
  }
}

/** What every sky mesh is, whatever it draws: behind the scene, never culled, fogged, shadowed or picked. */
function markSkybox(mesh: Mesh): Mesh {
  // It surrounds the eye wherever its actor stands.
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.receiveShadows = false;
  mesh.applyFog = false;
  mesh.isPickable = false;
  mesh.renderingGroupId = RENDERING_GROUP.background;
  mesh.metadata = { ...(mesh.metadata ?? {}), skybox: true };
  return mesh;
}

/**
 * The cube a Skybox lights the Scene from: its pictures' cube, or the one drawn from its Atmosphere. `pending` while
 * it is on its way (an upload, a program still compiling).
 */
export function skyboxLightingCube(mesh: AbstractMesh | undefined): { cube: CubeTexture | null; pending: boolean } {
  const atmosphere = atmosphereSkyOf(mesh);
  if (atmosphere) return atmosphere.environment();
  const texture = mesh?.material instanceof PBRMaterial ? mesh.material.reflectionTexture : null;
  const cube = texture instanceof CubeTexture && !texture.loadingError ? texture : null;
  const pending = !!cube && !cube.isReady();
  return { cube: pending ? null : cube, pending };
}

/**
 * The sky draws unlit, but Babylon's PBR material asks a reflection cube without an irradiance texture for its
 * `sphericalPolynomial`, whose lazy getter reads every full-size face back and sums it on the CPU, on every load.
 * The sky cube reports only coefficients its upload already carries; environment lighting computes its own from a
 * bounded GPU sample (`environment-irradiance.ts`) and never reads this getter.
 */
function withoutLazyIrradiance(cube: CubeTexture): void {
  if (Object.getOwnPropertyDescriptor(cube, "sphericalPolynomial")) return;
  Object.defineProperty(cube, "sphericalPolynomial", {
    configurable: true,
    get: () => cube.getInternalTexture()?._sphericalPolynomial ?? null,
  });
}

/** A Skybox component's mesh, by its Sky. */
export function createSkyboxMeshFor(
  scene: Scene,
  name: string,
  { sky, atmosphere, faces, size }: SkyboxProperties,
  assets?: MeshAssetContext,
): Mesh {
  if (sky === "atmosphere") {
    const clouds = atmosphere.clouds > 0 ? createEngineDefaultCubeTexture(scene, assets?.resourceCache) : null;
    const mesh = markSkybox(createAtmosphereMesh(scene, name, atmosphere, clouds));
    if (clouds?.ready) preparations.set(mesh, clouds.ready.catch(() => {}));
    return mesh;
  }
  return createSkyboxMesh(scene, name, resolveSkyboxCubeTexture(scene, faces, assets), size);
}
