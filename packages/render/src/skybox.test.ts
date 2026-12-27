import { packRawRgbaTexture } from "@haptic/assets";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createActor,
  createDefaultScene,
  createSkyboxComponent,
} from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";
import {
  applyActorTransform,
  applySceneToBabylonScene,
  editorMeshName,
} from "./scene-loader";
import {
  ENGINE_DEFAULT_SKYBOX_GUID,
  isSkyboxMesh,
  resolveSkyboxCubeTexture,
  skyboxCubeCacheGuid,
} from "./skybox";
import { resourceCacheForEngine } from "./resource-cache";
import { installTextureBytes } from "./mesh-assets";
import { RENDERING_GROUP } from "./sorting";
import { ktx2HeaderBytes } from "./texture-test-fixtures";
import { applyAuthoredCameraLens } from "./scene-illumination";

describe("editor skybox mesh", () => {
  const handles: Array<{
    engine: { dispose: () => void };
    scene: { dispose: () => void };
  }> = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  function createHandle() {
    const handle = createTestEngine();
    handles.push(handle);
    return handle;
  }

  const cubemapScene = () => {
    const document = createDefaultScene();
    Object.assign(document.actors.find((actor) => actor.id === "actor-skybox")!.components[0]!.properties, { sky: "cubemap" });
    return document;
  };

  it("builds an unlit skybox of pictures at the actor transform, not camera-locked", () => {
    const { scene } = createHandle();
    applySceneToBabylonScene(scene, cubemapScene());
    const mesh = scene.getMeshByName(
      editorMeshName("actor-skybox"),
    ) as Mesh | null;
    expect(mesh).not.toBeNull();
    expect(isSkyboxMesh(mesh!)).toBe(true);
    expect(mesh!.isPickable).toBe(false);
    expect(mesh!.infiniteDistance).toBe(false);
    expect(mesh!.ignoreCameraMaxZ).toBe(true);
    expect(mesh!.receiveShadows).toBe(false);
    expect(mesh!.renderingGroupId).toBe(RENDERING_GROUP.background);
    const material = mesh!.material as PBRMaterial;
    expect(material.backFaceCulling).toBe(false);
    expect(material.disableLighting).toBe(true);
    expect(material.twoSidedLighting).toBe(true);
    expect(mesh!.applyFog).toBe(false);
    expect(material.reflectionTexture?.coordinatesMode).toBe(
      Texture.SKYBOX_MODE,
    );
  });

  it("keeps the authored actor position instead of following the camera", () => {
    const { scene } = createHandle();
    const actor = createActor("sky", "Skybox", {
      transform: {
        position: [4, 5, 6],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [createSkyboxComponent("sky-comp")],
    });
    const sceneData = { ...createDefaultScene(), actors: [actor] };
    applySceneToBabylonScene(scene, sceneData);
    const mesh = scene.getMeshByName(editorMeshName("sky")) as Mesh;
    applyActorTransform(mesh, actor);
    expect(mesh.infiniteDistance).toBe(false);
    expect(mesh.position.x).toBeCloseTo(4);
    expect(mesh.position.y).toBeCloseTo(5);
    expect(mesh.position.z).toBeCloseTo(6);
  });

  it("draws a large skybox beyond the authored far clip and restores normal clipping", () => {
    const { scene } = createHandle();
    const component = createSkyboxComponent("sky-comp", 10000);
    component.properties.sky = "cubemap";
    const actor = createActor("sky", "Skybox", { components: [component] });
    applySceneToBabylonScene(scene, {
      ...createDefaultScene(),
      actors: [actor],
    });
    const mesh = scene.getMeshByName(editorMeshName("sky")) as Mesh;
    const camera = new UniversalCamera("possessed", Vector3.Zero(), scene);
    applyAuthoredCameraLens(
      camera,
      {
        projectionMode: "perspective",
        nearClip: 0.1,
        farClip: 1000,
      },
      16 / 9,
    );
    scene.activeCamera = camera;
    const faceCenter = new Vector3(0, 0, 5000);
    const projectedDepth = () =>
      Vector3.TransformCoordinates(faceCenter, camera.getProjectionMatrix()).z;
    expect(projectedDepth()).toBeGreaterThan(1);
    let skyDepth: number | undefined;
    let skyAspect: number | undefined;
    mesh.onBeforeRenderObservable.add(() => {
      skyDepth = projectedDepth();
      const matrix = camera.getProjectionMatrix().m;
      skyAspect = matrix[5]! / matrix[0]!;
    });
    // Exercise Babylon's actual per-mesh clip exemption, including restoration.
    mesh.render(mesh.subMeshes[0]!, false);
    expect(skyDepth).toBeGreaterThan(0);
    expect(skyDepth).toBeLessThan(1);
    expect(skyAspect).toBeCloseTo(16 / 9);
    expect(camera.maxZ).toBe(1000);
    expect(projectedDepth()).toBeGreaterThan(1);
  });

  it("keys the default cubemap separately from authored face combinations", () => {
    expect(skyboxCubeCacheGuid(undefined)).toBe(ENGINE_DEFAULT_SKYBOX_GUID);
    expect(
      skyboxCubeCacheGuid({
        px: "tex-right",
        py: null,
        pz: null,
        nx: null,
        ny: null,
        nz: null,
      }),
    ).toBe("skybox:tex-right,default,default,default,default,default");
  });

  it("stays unpickable after the actor is unlocked", () => {
    const { scene } = createHandle();
    const sceneData = createDefaultScene();
    const skybox = sceneData.actors.find(
      (actor) => actor.id === "actor-skybox",
    );
    expect(skybox).toBeDefined();
    skybox!.locked = false;
    applySceneToBabylonScene(scene, sceneData);
    const mesh = scene.getMeshByName(editorMeshName("actor-skybox")) as Mesh;
    applyActorTransform(mesh, skybox!);
    expect(mesh.isPickable).toBe(false);
  });

  it("removes the skybox mesh when the actor is deleted", () => {
    const { scene } = createHandle();
    const sceneData = createDefaultScene();
    applySceneToBabylonScene(scene, sceneData);
    applySceneToBabylonScene(scene, {
      ...sceneData,
      actors: sceneData.actors.filter((actor) => actor.id !== "actor-skybox"),
    });
    expect(scene.getMeshByName(editorMeshName("actor-skybox"))).toBeNull();
  });

  it("rebuilds when a face guid is assigned", async () => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "createCubeTexture").mockImplementation((url, _scene, _files, noMipmap) => {
      const internal = engine.createTexture(url, noMipmap ?? false, false, null);
      internal.isCube = true;
      internal._sphericalPolynomial = new SphericalPolynomial();
      return internal;
    });
    const sync = new EditorSceneSync(scene);
    const component = createSkyboxComponent("sky-comp");
    component.properties.sky = "cubemap";
    const actor = createActor("sky", "Skybox", { components: [component] });
    const sceneData = { ...createDefaultScene(), actors: [actor] };
    sync.apply(sceneData);
    const before = scene.getMeshByName(editorMeshName("sky"));
    expect(before).not.toBeNull();
    actor.components[0]!.properties.faces = {
      px: "tex-right",
      py: null,
      pz: null,
      nx: null,
      ny: null,
      nz: null,
    };
    sync.apply(sceneData);
    expect(sync.meshForActor("sky")).toBe(before);
    await sync.whenEditorModelsReady();
    const after = sync.meshForActor("sky");
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    sync.dispose();
  });

  it.each([
    ["raw", (bytes: Uint8Array) => bytes],
    ["installed", (bytes: Uint8Array) => installTextureBytes(new Map([["tex-face", bytes]]))!.get("tex-face")!],
  ])("converts %s HRGB raw-RGBA skybox face bytes into browser-decodable PNG bytes", (_kind, source) => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "createCubeTexture").mockImplementation((url, _scene, _files, noMipmap) => {
      const internal = engine.createTexture(url, noMipmap ?? false, false, null);
      internal.isCube = true;
      internal._sphericalPolynomial = new SphericalPolynomial();
      return internal;
    });
    const cache = resourceCacheForEngine(engine);
    const blobSpy = vi.spyOn(cache, "acquireBlobUrl");
    const rawFace = packRawRgbaTexture(2, 2, new Uint8Array(2 * 2 * 4).fill(200));
    const lease = resolveSkyboxCubeTexture(
      scene,
      { px: "tex-face", py: null, pz: null, nx: null, ny: null, nz: null },
      { resourceCache: cache, textureBytes: new Map([["tex-face", source(rawFace)]]) },
    );
    try {
      expect(blobSpy).toHaveBeenCalledTimes(1);
      const passedBytes = blobSpy.mock.calls[0]![1] as Uint8Array;
      // PNG signature: 0x89 0x50 0x4E 0x47 ("PNG")
      expect(Array.from(passedBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    } finally {
      lease.release();
    }
  });

  it.each([
    ["raw", (bytes: Uint8Array) => bytes],
    ["installed", (bytes: Uint8Array) => installTextureBytes(new Map([["tex-face", bytes]]))!.get("tex-face")!],
  ])("loads %s compressed face bytes as a PNG the browser decodes, kept until the cube goes", async (_kind, source) => {
    const { scene, engine } = createHandle();
    const cubes = vi.spyOn(engine, "createCubeTexture").mockImplementation((url, _scene, _files, noMipmap, onLoad) => {
      const internal = engine.createTexture(url, noMipmap ?? false, false, null);
      internal.isCube = true;
      internal.isReady = true;
      onLoad?.();
      return internal;
    });
    // The decoder's own script does not load outside a browser.
    vi.spyOn(KhronosTextureContainer2 as unknown as { _Initialize: () => void }, "_Initialize").mockImplementation(() => {});
    const decode = vi.spyOn(KhronosTextureContainer2.prototype, "_decodeAsync")
      .mockResolvedValue({ width: 1, height: 1, mipmaps: [{ width: 1, height: 1, data: new Uint8Array([200, 20, 20, 255]) }] } as never);
    const created: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => `blob:${created.push(blob as Blob)}`);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const lease = resolveSkyboxCubeTexture(
      scene,
      { px: null, py: "tex-face", pz: null, nx: null, ny: null, nz: null },
      { resourceCache: resourceCacheForEngine(engine), textureBytes: new Map([["tex-face", source(ktx2HeaderBytes(1, 1))]]) },
    );
    await lease.ready;
    expect(decode).toHaveBeenCalledWith(expect.anything(), { forceRGBA: true });
    const files = cubes.mock.calls[0]![2]!;
    const png = created[Number(files[1]!.slice("blob:".length)) - 1]!;
    expect(png.type).toBe("image/png");
    expect(files.filter((file) => file.startsWith("blob:"))).toHaveLength(1);
    expect(revoke).not.toHaveBeenCalledWith(files[1]);
    lease.release();
    resourceCacheForEngine(engine).flushUnreferenced();
    expect(revoke).toHaveBeenCalledWith(files[1]);
  });
});
