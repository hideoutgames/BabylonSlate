import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";
import { normalizeModelPayload } from "@haptic/assets";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform } from "@haptic/core";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureAssetThumbnailPng } from "./asset-thumbnail";
import { createEditorBillboard } from "./editor-billboard";
import { CAPTURE_EFFECT_LINGER_MS } from "./effect-bridge";
import { isEnvironmentLightingReady } from "./environment-lighting";
import { lightThumbnailFromSky } from "./thumbnail-sky";
import { unlitBinding } from "./unlit-material-blocks";
import { createTestEngine as createNullTestEngine } from "./test-support/test-engine";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";

/** Thumbnails draw through the FrameGraph into a color/depth target. */
function createTestEngine() {
  const handle = createNullTestEngine();
  adaptNullEngineFrameGraph(handle.engine);
  return handle;
}
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { MATERIAL_PREVIEW_MESH_NAME } from "./material-preview";
import * as pngEncode from "./png-encode";
import { encodeRgbaPng, PNG_SIGNATURE } from "./png-encode";
import { acquireMaterialTexture, releaseResourceCacheForEngine, resourceCacheForEngine } from "./resource-cache";
import { nativePreparationForEngine } from "./native-preparation";
import { PreparationTimedOut, SceneRenderCoordinator } from "./scene-render-coordinator";
import { SCENE_CAPTURE_CEILING_MS, SCENE_SHADER_WARM_TIMEOUT_MS } from "./stall-deadline";
import type { ThumbnailCaptureResult } from "./thumbnail-capture";
import { installVirtualClock, POLL_MS } from "./virtual-clock-test-fixtures";

/** How long loading and readback may take before a capture expires. */
const CAPTURE_BOUND_MS = 30_000;

/** The PNG of a capture that produced one. */
const pngOf = (result: ThumbnailCaptureResult) => result.outcome === "captured" ? result.png : undefined;

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const { scene, engine } of handles.splice(0)) {
    scene.dispose();
    releaseResourceCacheForEngine(engine);
    engine.dispose();
  }
});

function fixture() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

describe("asset thumbnail capture", () => {
  it("renders the authored Material on a sphere and retires its temporary scene", async () => {
    const { engine, scene } = fixture();
    const document = createDefaultMaterialDocument();
    document.nodes[0]!.properties.value = [0.15, 0.45, 0.8];
    // The document's cube preference must not replace the Content Browser sphere.
    document.preview.mesh = "cube";
    let captured: { vertices: number; colors: number[][]; alpha: number; target: unknown } | undefined;
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      const preview = this.getScene()!;
      const sphere = preview.getMeshByName(MATERIAL_PREVIEW_MESH_NAME)!;
      const material = sphere.material as NodeMaterial;
      captured = {
        vertices: sphere.getTotalVertices(),
        colors: material.attachedBlocks.flatMap((block) => {
          const value = (block as { value?: unknown }).value;
          return value instanceof Color3 ? [value.asArray()] : [];
        }),
        alpha: preview.clearColor.a,
        target: preview.activeCamera!.outputRenderTarget,
      };
      return Promise.resolve(new Uint8Array(32 * 32 * 4));
    });
    const png = pngOf(await captureAssetThumbnailPng(engine, {
      kind: "Material", materialGuid: "paint", materials: new Map([["paint", document]]),
    }, undefined, 32));
    expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect(new DataView(png!.buffer, png!.byteOffset).getUint32(16)).toBe(32);
    expect(captured?.vertices).toBeGreaterThan(100);
    expect(captured?.colors).toContainEqual([0.15, 0.45, 0.8]);
    expect(captured?.alpha).toBe(0);
    expect(captured?.target).toBeInstanceOf(RenderTargetTexture);
    expect(read).toHaveBeenCalledOnce();
    expect(engine.scenes).toEqual([scene]);
    expect(scene.meshes).toHaveLength(0);
  });

  // A new project queues every asset: with no view open each capture's programs went with its Scene, and the next one
  // linked the default Material, the environment decode and the frame graph's copies again.
  it("links no program again for the capture after it, and lets them all go once captures stop", async () => {
    const { engine } = fixture();
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(() => Promise.resolve(new Uint8Array(32 * 32 * 4)));
    const timers = vi.spyOn(globalThis, "setTimeout");
    /** The frame graph's copies, which every capture's graph makes and nothing else here holds. */
    const copies = () => Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects)
      .filter((key) => key.includes("copyTextureToTexture")).length;
    const capture = (value: number[]) => {
      const document = createDefaultMaterialDocument();
      document.nodes[0]!.properties.value = value;
      return captureAssetThumbnailPng(engine, { kind: "Material", materialGuid: "paint", materials: new Map([["paint", document]]) }, undefined, 32);
    };
    const links = vi.spyOn(engine, "createPipelineContext");
    expect((await capture([0.1, 0.2, 0.3])).outcome).toBe("captured");
    expect(links.mock.calls.length).toBeGreaterThan(1);
    links.mockClear();
    expect((await capture([0.4, 0.5, 0.6])).outcome).toBe("captured");
    expect(links).not.toHaveBeenCalled();
    expect(copies()).toBe(2);
    timers.mock.calls.filter(([, delay]) => delay === CAPTURE_EFFECT_LINGER_MS).forEach(([release]) => (release as () => void)());
    expect(copies()).toBe(0);
  });

  it("captures a User Interface Material on the flat quad filling the frame, not on the sphere", async () => {
    const { engine } = fixture();
    let captured: { sphere: boolean; quad: unknown; corners: boolean } | undefined;
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      const preview = this.getScene()!;
      const quad = preview.getMeshByName("materialPreviewUserInterface")!;
      const camera = preview.activeCamera!;
      const transform = camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true));
      const positions = quad.getVerticesData("position")!;
      const uvs = quad.getVerticesData("uv")!;
      captured = {
        sphere: preview.getMeshByName(MATERIAL_PREVIEW_MESH_NAME)!.isEnabled(),
        quad: (quad.material?.metadata as { materialDomain?: string } | null)?.materialDomain,
        // Each vertex on the frame's edge its UV names (V = 0 at the top).
        corners: Array.from({ length: uvs.length / 2 }, (_, index) => {
          const clip = Vector3.TransformCoordinates(Vector3.FromArray(positions, index * 3), transform);
          return Math.abs(clip.x - (uvs[index * 2]! * 2 - 1)) < 1e-5 && Math.abs(clip.y - (1 - uvs[index * 2 + 1]! * 2)) < 1e-5;
        }).every(Boolean),
      };
      return Promise.resolve(new Uint8Array(32 * 32 * 4));
    });
    const png = pngOf(await captureAssetThumbnailPng(engine, {
      kind: "Material", materialGuid: "widget", materials: new Map([["widget", createDefaultMaterialDocument("Widget", "ui")]]),
    }, undefined, 32));
    expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect(captured).toEqual({ sphere: false, quad: "ui", corners: true });
  });

  it("draws a Multiply Material over white, where its color shows, and leaves clear what it does not darken", async () => {
    const { engine } = fixture();
    const clears: number[][] = [];
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      clears.push(this.getScene()!.clearColor.asArray());
      // A direct layer's Multiply keeps the alpha beneath: a blue pixel and one it left white, both with none.
      const pixels = new Uint8Array(32 * 32 * 4).fill(255);
      for (let at = 3; at < pixels.length; at += 4) pixels[at] = 0;
      pixels.set([51, 115, 255, 0], 0);
      return Promise.resolve(pixels);
    });
    const encode = vi.spyOn(pngEncode, "encodeRgbaPngCompressed");
    const capture = async (domain: "text" | "ui" | "surface", blendMode: "multiply" | "translucent") => {
      const document = { ...createDefaultMaterialDocument("Ink", domain), blendMode };
      expect((await captureAssetThumbnailPng(engine, { kind: "Material", materialGuid: "ink", materials: new Map([["ink", document]]) }, undefined, 32)).outcome).toBe("captured");
      return encode.mock.calls.at(-1)![2];
    };
    for (const domain of ["text", "ui", "surface"] as const) {
      const image = await capture(domain, "multiply");
      // The picture is stored top row first, so the first pixel read is its bottom left.
      expect([...image.subarray(31 * 32 * 4, 31 * 32 * 4 + 8)], domain).toEqual([51, 115, 255, 255, 255, 255, 255, 0]);
    }
    expect(clears).toEqual([[1, 1, 1, 0], [1, 1, 1, 0], [1, 1, 1, 0]]);
    await capture("text", "translucent");
    expect(clears.at(-1)).toEqual([0, 0, 0, 0]);
  });

  it("captures parented prefab models with slot materials and frames only visible authored geometry", async () => {
    const { engine, scene } = fixture();
    const scheduler = nativePreparationForEngine(engine, { maxConcurrent: 1 });
    let unblock!: () => void;
    const blocker = scheduler.schedule({ label: "Active Gameplay", temporaryBytes: 1 }, () => new Promise<void>((resolve) => { unblock = resolve; }));
    const order: string[] = [];
    // NullEngine retains raw bytes but never marks uploads ready. Model the
    // missing GPU completion for the default checker, retaining real material
    // readiness and compilation (as in create-engine.play.test.ts).
    const upload = engine.createRawTexture.bind(engine);
    vi.spyOn(engine, "createRawTexture").mockImplementation((...args) => {
      const texture = upload(...args);
      texture.isReady = true;
      return texture;
    });
    const material = createDefaultMaterialDocument();
    const model = createMeshComponent("mesh", "box");
    model.properties.assetGuid = "triangle";
    const prefab = {
      ...createDefaultScene(),
      actors: [
        createActor("marker", "Prefab Root", { components: [createMeshComponent("pivot", "pivot")] }),
        createActor("parent", "Parent", {
          transform: { ...identitySerializedTransform(), position: [1000, 0, 0] as [number, number, number] },
          components: [createMeshComponent("box", "box")],
        }),
        createActor("child", "Model", {
          parentId: "parent",
          transform: { ...identitySerializedTransform(), position: [300, 100, 0] as [number, number, number] },
          components: [model],
        }),
        createActor("hidden", "Hidden", { visible: false, components: [createMeshComponent("hidden", "sphere")] }),
        createActor("helper", "Audio", { components: [{ id: "audio", classId: "AudioComponent", properties: {} }] }),
      ],
    };
    let captured: {
      positions: number[][]; modelMaterial: string | undefined; target: number[]; radius: number; names: string[];
      pose: { mode: number; alpha: number; beta: number };
    } | undefined;
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      order.push("thumbnail");
      const preview = this.getScene()!;
      const meshes = preview.meshes.filter((mesh) => mesh.isVisible && mesh.visibility > 0 && mesh.getTotalVertices() > 0 && !mesh.isBlocked);
      const imported = meshes.find((mesh) => mesh.getTotalVertices() === 3)!;
      const camera = preview.activeCamera as ArcRotateCamera;
      captured = {
        positions: meshes.map((mesh) => mesh.getAbsolutePosition().asArray()),
        modelMaterial: imported.material?.name,
        target: camera.target.asArray(),
        radius: camera.radius,
        names: meshes.map((mesh) => mesh.name),
        pose: { mode: camera.mode, alpha: camera.alpha, beta: camera.beta },
      };
      return Promise.resolve(new Uint8Array(128 * 128 * 4));
    });
    const capture = captureAssetThumbnailPng(engine, {
      kind: "ActorPrefab", prefab, view: "3d", materials: new Map([["paint", material]]),
      assets: {
        modelBytes: new Map([["triangle", encodeTriangleGlb()]]),
        modelPayloads: new Map([["triangle", normalizeModelPayload({
          importScale: 200,
          materialSlots: [{ index: 0, name: "surface", materialGuid: "paint" }],
        })]]),
      },
    });
    await vi.waitFor(() => expect(scheduler.snapshot().queued).toBe(1));
    const gameplay = scheduler.schedule({ label: "Next Actor", temporaryBytes: 1 }, async () => { order.push("gameplay"); });
    unblock();
    await Promise.all([blocker, gameplay]);
    const png = pngOf(await capture);
    expect(order).toEqual(["gameplay", "thumbnail"]);
    expect(scheduler.snapshot()).toMatchObject({ active: 0, queued: 0, temporaryBytes: 0 });
    expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect(captured?.positions).toContainEqual([1300, 100, 0]);
    expect(captured?.modelMaterial).toBe("material:paint");
    expect(captured?.names).toHaveLength(2);
    // Box spans x 925..1075. The glTF left-handed conversion mirrors X,
    // so the triangle's Import Scale 200 (2 m to the glTF metre) and translation 1300 produce x 1100..1300.
    expect(captured?.target[0]).toBeCloseTo(1112.5);
    expect(captured?.target[1]).toBeCloseTo(112.5);
    expect(captured?.radius).toBeLessThan(1000);
    // An angled perspective view, not the 2D view's front-on one.
    expect(captured?.pose.mode).toBe(Camera.PERSPECTIVE_CAMERA);
    // The preview's own angle, though the content is off the origin.
    expect(captured?.pose.alpha).toBeCloseTo(-Math.PI / 3);
    expect(captured?.pose.beta).toBeCloseTo(Math.PI / 2.6);
    expect(engine.scenes).toEqual([scene]);
  });

  // A SceneLayerActor Class, or one drawing only 2D surfaces, shows what the 2D view shows.
  it.each([
    ["wide", [4, 1, 1], 4],
    ["tall", [1, 3, 1], 1 / 3],
  ] as const)("captures a %s 2D Prefab front-on and orthographic, centred with its aspect kept", async (_, scale, aspect) => {
    const { engine, scene } = fixture();
    const panel = (id: string, position: [number, number, number], panelScale: readonly number[]) =>
      createActor(id, id, {
        transform: { ...identitySerializedTransform(), position, scale: [...panelScale] as [number, number, number] },
        // A 2D Texture with no texture draws a solid quad (an empty 2D Panel draws nothing).
        components: [{ id: `${id}-panel`, classId: "2DTextureComponent", properties: {} }],
      });
    const prefab = {
      ...createDefaultScene(),
      actors: [
        createActor("marker", "Prefab Root", { components: [createMeshComponent("pivot", "pivot")] }),
        // Two panels a Z-Order apart: the one behind is half the size, inside the front one's XY bounds.
        panel("front", [10, 5, 0], scale),
        panel("behind", [10, 5, 2], scale.map((value) => value / 2)),
      ],
    };
    let captured: { mode: number; forward: number[]; up: number[]; clip: { min: number[]; max: number[] }; count: number } | undefined;
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      const preview = this.getScene()!;
      const camera = preview.activeCamera as ArcRotateCamera;
      const meshes = preview.meshes.filter((mesh) => mesh.isVisible && mesh.visibility > 0 && mesh.getTotalVertices() > 0 && !mesh.isBlocked);
      const transform = camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true));
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const mesh of meshes) {
        for (const corner of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
          const clip = Vector3.TransformCoordinates(corner, transform).asArray();
          clip.forEach((value, axis) => { min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
        }
      }
      captured = {
        mode: camera.mode,
        forward: camera.getDirection(Vector3.Forward()).asArray(),
        up: camera.getDirection(Vector3.Up()).asArray(),
        clip: { min, max },
        count: meshes.length,
      };
      return Promise.resolve(new Uint8Array(32 * 32 * 4));
    });
    const png = pngOf(await captureAssetThumbnailPng(engine, { kind: "ActorPrefab", prefab, view: "2d", materials: new Map() }, undefined, 32));
    expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect(captured?.count).toBe(2);
    expect(captured?.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    // Looking along +Z at the XY plane, Y up.
    captured?.forward.forEach((value, axis) => expect(value).toBeCloseTo([0, 0, 1][axis]!));
    captured?.up.forEach((value, axis) => expect(value).toBeCloseTo([0, 1, 0][axis]!));
    const { min, max } = captured!.clip;
    // Centred, the long side filling 90% of the square frame, the short side in proportion, depth inside the planes.
    expect(min[0]).toBeCloseTo(-max[0]!);
    expect(min[1]).toBeCloseTo(-max[1]!);
    expect(Math.max(max[0]!, max[1]!)).toBeCloseTo(0.9);
    expect(max[0]! / max[1]!).toBeCloseTo(aspect);
    expect(min[2]).toBeGreaterThan(-1);
    expect(max[2]).toBeLessThan(1);
    expect(engine.scenes).toEqual([scene]);
  });

  it("borrows existing engine textures and releases only the capture's leases", async () => {
    const { engine, scene } = fixture();
    const cache = resourceCacheForEngine(engine);
    const bytes = encodeRgbaPng(1, 1, new Uint8Array([128, 64, 32, 255]));
    const retained = acquireMaterialTexture(cache, "albedo", engine, bytes)!;
    await retained.ready;
    const document = createDefaultMaterialDocument();
    document.nodes.push(
      { id: "texture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "albedo" } },
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
    );
    document.edges = [
      { id: "texture-sample", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "uv-sample", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "sample", targetPinId: "uv" },
      { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    ];
    let sampledExisting = false;
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      const material = this.getScene()!.getMeshByName(MATERIAL_PREVIEW_MESH_NAME)!.material!;
      sampledExisting = material.getActiveTextures().includes(retained.resource);
      return Promise.resolve(new Uint8Array(128 * 128 * 4));
    });
    const png = pngOf(await captureAssetThumbnailPng(engine, {
      kind: "Material", materialGuid: "paint", materials: new Map([["paint", document]]),
      assets: { textureBytes: new Map([["albedo", bytes]]) },
    }));
    expect(png).toBeDefined();
    expect(sampledExisting).toBe(true);
    expect(cache.resourceStats().leases).toBe(1);
    expect(retained.resource.isReady()).toBe(true);
    expect(engine.scenes).toEqual([scene]);
    retained.release();
  });

  // The Prefab's location-only components get icons the image leaves out. An icon only the capture loaded must not stay
  // on the shared Engine. One the Engine had already stays, even with no billboard drawing it (the editor's world is
  // dropped under Play), and a later view gets a working icon again.
  it("releases the editor icons only it loaded and keeps the Engine's earlier ones", async () => {
    const { engine, scene } = fixture();
    const editorBillboard = createEditorBillboard(scene, "editorActor:sun", "directional_light");
    const editorIcon = unlitBinding(editorBillboard).texture!;
    editorBillboard.dispose();
    const captureIcons = new Map<string, BaseTexture>();
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      for (const mesh of this.getScene()!.meshes) {
        const icon = (mesh.metadata as { editorBillboard?: string } | null)?.editorBillboard;
        if (icon) captureIcons.set(icon, unlitBinding(mesh).texture!);
      }
      return Promise.resolve(new Uint8Array(32 * 32 * 4));
    });
    const prefab = {
      ...createDefaultScene(),
      actors: [
        createActor("box", "Box", { components: [createMeshComponent("box", "box")] }),
        createActor("prefab-rigid-body", "Rigid Body", { components: [{ id: "prefab-rigid-body", classId: "RigidBodyComponent", properties: {} }] }),
        createActor("prefab-light", "Light", { components: [{ id: "prefab-light", classId: "LightComponent", properties: { lightKind: "directional" } }] }),
      ],
    };
    const png = pngOf(await captureAssetThumbnailPng(engine, { kind: "ActorPrefab", prefab, view: "3d", materials: new Map() }, undefined, 32));
    expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect([...captureIcons.keys()].sort()).toEqual(["default", "directional_light"]);
    expect(captureIcons.get("directional_light")).toBe(editorIcon);
    expect(editorIcon.getInternalTexture()).not.toBeNull();
    expect(captureIcons.get("default")!.getInternalTexture()).toBeNull();
    const later = unlitBinding(createEditorBillboard(scene, "editorActor:empty", "default")).texture!;
    expect(later.getInternalTexture()).not.toBeNull();
    expect(engine.scenes).toEqual([scene]);
  });

  it("discards a superseded readback and releases the temporary scene", async () => {
    const { engine, scene } = fixture();
    let release!: (pixels: Uint8Array) => void;
    let capturedScene: Scene | undefined;
    let active = true;
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function (this: RenderTargetTexture) {
      capturedScene = this.getScene()!;
      return new Promise((resolve) => { release = resolve; });
    });
    const capture = captureAssetThumbnailPng(engine, {
      kind: "Material", materialGuid: "paint", materials: new Map([["paint", createDefaultMaterialDocument()]]),
    }, () => active);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    active = false;
    release(new Uint8Array(128 * 128 * 4));
    expect(await capture).toEqual({ outcome: "cancelled" });
    expect(capturedScene?.isDisposed).toBe(true);
    expect(engine.scenes).toEqual([scene]);
  });

  // Without KHR_parallel_shader_compile (SwiftShader) one readiness probe links every
  // effect before it returns, and a cold runner held the thread for 13 to 15 s.
  describe("while the thread is held", () => {
    const material = { kind: "Material", materialGuid: "paint", materials: new Map([["paint", createDefaultMaterialDocument()]]) } as const;

    /**
     * The thumbnail sphere's readiness probe while the capture waits for its meshes,
     * before it creates its frame target: `held(probe)` virtual time per call, unready
     * until `ready(probe)`. Later probes (the renderer's own) take no part.
     */
    function probeSphere(held: (probe: number) => number, ready: (probe: number) => boolean) {
      let probes = 0;
      const isReady = Mesh.prototype.isReady;
      vi.spyOn(Mesh.prototype, "isReady").mockImplementation(function (this: Mesh, ...args) {
        const result = isReady.apply(this, args);
        const waiting = this.name === MATERIAL_PREVIEW_MESH_NAME &&
          !this.getScene().textures.some((texture) => texture.name === "assetThumbnail");
        if (!waiting) return result;
        probes += 1;
        clock.advance(held(probes));
        return result && ready(probes);
      });
    }
    let clock: ReturnType<typeof installVirtualClock>;

    afterEach(() => { vi.useRealTimers(); });

    it("captures a mesh whose readiness probe outlasts the shader warm bound", async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      probeSphere((probe) => probe === 1 ? 15_000 : POLL_MS, (probe) => probe > 1);
      vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockResolvedValue(new Uint8Array(32 * 32 * 4));
      const png = pngOf(await captureAssetThumbnailPng(engine, material, undefined, 32));
      expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
      expect(clock.elapsed()).toBeGreaterThan(SCENE_SHADER_WARM_TIMEOUT_MS);
    });

    it("gives up on a mesh that never becomes ready at the shader warm bound and keeps its icon", async () => {
      const { engine, scene } = fixture();
      // The shared sky's own shader finishing would start the bound again.
      lightThumbnailFromSky(scene);
      await vi.waitFor(() => expect(isEnvironmentLightingReady(scene)).toBe(true));
      clock = installVirtualClock();
      probeSphere(() => POLL_MS, () => false);
      const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels");
      expect(await captureAssetThumbnailPng(engine, material, undefined, 32)).toEqual({ outcome: "expired", reason: "bound" });
      expect(clock.elapsed()).toBeGreaterThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(clock.elapsed()).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + POLL_MS);
      expect(read).not.toHaveBeenCalled();
    });

    // Captures queue one after another on the shared Engine, where other work (material editing, Play) compiles too.
    it("ends a capture at its ceiling while unrelated shaders keep finishing on the Engine", async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
      probeSphere((probe) => {
        effects[`elsewhere-${probe}`] = { isReady: () => true, getCompilationError: () => "" };
        return POLL_MS;
      }, () => false);
      expect(await captureAssetThumbnailPng(engine, material, undefined, 32)).toEqual({ outcome: "expired", reason: "ceiling" });
      expect(clock.elapsed()).toBeGreaterThanOrEqual(SCENE_CAPTURE_CEILING_MS);
      expect(clock.elapsed()).toBeLessThanOrEqual(SCENE_CAPTURE_CEILING_MS + POLL_MS);
    });

    // A retry of a capture that ran out passes a longer ceiling.
    it("ends a capture at the ceiling it was given instead", { timeout: 30_000 }, async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      const effects = (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
      probeSphere((probe) => {
        effects[`elsewhere-${probe}`] = { isReady: () => true, getCompilationError: () => "" };
        return POLL_MS;
      }, () => false);
      const ceiling = 1.5 * SCENE_CAPTURE_CEILING_MS;
      expect(await captureAssetThumbnailPng(engine, material, undefined, 32, ceiling)).toEqual({ outcome: "expired", reason: "ceiling" });
      expect(clock.elapsed()).toBeGreaterThanOrEqual(ceiling);
      expect(clock.elapsed()).toBeLessThanOrEqual(ceiling + POLL_MS);
    });

    /** A readback that never returns until `release`; `onPoll` runs at each of the capture's 16 ms expiry checks. */
    function stalledReadback(onPoll: (release: () => void) => void) {
      let polling = false;
      let release!: () => void;
      vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(() => {
        polling = true;
        return new Promise((resolve) => { release = () => resolve(new Uint8Array(32 * 32 * 4)); });
      });
      return () => { if (polling) onPoll(release); return true; };
    }

    /** A readback that a synchronous call holds past the capture bound before it returns. */
    function readbackHeldPastBound() {
      let polls = 0;
      return stalledReadback((release) => {
        polls += 1;
        if (polls === 1) clock.advance(CAPTURE_BOUND_MS + 10_000);
        else release();
      });
    }

    it("lets a readback finish after a synchronous call held the thread past the capture bound", async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      const png = pngOf(await captureAssetThumbnailPng(engine, material, readbackHeldPastBound(), 32));
      expect(png?.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    });

    // The waits of one capture run one after another, so a capture that never becomes ready would otherwise
    // hold the serialized thumbnail queue for a full budget at every step.
    it("spends one budget across the capture's waits", async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      // The mesh wait spends the whole 60 s of credit (six 10 s holds) and then succeeds...
      probeSphere((probe) => probe <= 6 ? 10_000 : POLL_MS, (probe) => probe > 6);
      // ...so the same readback that finishes above now has nothing left to be credited from.
      expect(await captureAssetThumbnailPng(engine, material, readbackHeldPastBound(), 32)).toMatchObject({ outcome: "expired" });
      // The capture got as far as its readback before it gave up.
      expect(RenderTargetTexture.prototype.readPixels).toHaveBeenCalledOnce();
    });

    it("expires a readback that never returns at the capture bound", async () => {
      const { engine } = fixture();
      clock = installVirtualClock();
      const shouldContinue = stalledReadback(() => { clock.advance(POLL_MS); });
      expect(await captureAssetThumbnailPng(engine, material, shouldContinue, 32)).toEqual({ outcome: "expired", reason: "bound" });
      expect(clock.elapsed()).toBeGreaterThanOrEqual(CAPTURE_BOUND_MS);
      // The probe counts every question to `shouldContinue` as a poll, and the capture asks once more why it ended.
      expect(clock.elapsed()).toBeLessThanOrEqual(CAPTURE_BOUND_MS + 2 * POLL_MS);
    });
  });

  it("keeps unavailable materials and empty prefabs on their fallback icons", async () => {
    const { engine, scene } = fixture();
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels");
    // Nothing a later attempt would change, unlike a capture that ran out of time.
    expect(await captureAssetThumbnailPng(engine, {
      kind: "Material", materialGuid: "missing", materials: new Map(),
    })).toEqual({ outcome: "failed" });
    expect(await captureAssetThumbnailPng(engine, {
      kind: "ActorPrefab", prefab: { ...createDefaultScene(), actors: [] }, view: "3d", materials: new Map(),
    })).toEqual({ outcome: "failed" });
    expect(await captureAssetThumbnailPng(engine, {
      kind: "ActorPrefab", prefab: { ...createDefaultScene(), actors: [] }, view: "2d", materials: new Map(),
    })).toEqual({ outcome: "failed" });
    expect(read).not.toHaveBeenCalled();
    expect(engine.scenes).toEqual([scene]);
  });

  describe("when the frame graph's preparation rejects before the ceiling", () => {
    const material = { kind: "Material", materialGuid: "paint", materials: new Map([["paint", createDefaultMaterialDocument()]]) } as const;

    it("reports a render error as a failure, which another attempt would repeat", async () => {
      const { engine, scene } = fixture();
      vi.spyOn(SceneRenderCoordinator.prototype, "prepare").mockRejectedValue(new Error("Scene rendering requires an active camera."));
      expect(await captureAssetThumbnailPng(engine, material)).toEqual({ outcome: "failed" });
      expect(engine.scenes).toEqual([scene]);
    });

    it("reports its own timeout as an expired bound, which a longer ceiling does not change", async () => {
      const { engine, scene } = fixture();
      vi.spyOn(SceneRenderCoordinator.prototype, "prepare").mockRejectedValue(new PreparationTimedOut("Scene rendering preparation timed out."));
      expect(await captureAssetThumbnailPng(engine, material)).toEqual({ outcome: "expired", reason: "bound" });
      expect(engine.scenes).toEqual([scene]);
    });
  });
});
