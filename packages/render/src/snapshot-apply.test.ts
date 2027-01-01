import { authoredShadowParticipation } from "./shadow-mesh-policy";
import { installModelSources } from "./mesh-assets";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene, ScenePerformancePriority } from "@babylonjs/core/scene";
import { drawWhateverTheView, installPlayViewCulling } from "./play-view-culling";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SNAPSHOT_FLAG_OVERLAY, SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { createDefaultSpritePayload, createDefaultTilemapPayload, embedGlbExternalImages, normalizeTilesetPayload, setTile, textureSpriteId } from "@haptic/assets";
import { decodeHasset, encodeHasset } from "@haptic/assets/hasset";
import { createDefaultWaterDefinition, DEFAULT_SORTING_LAYERS, identityTransform, normalizeWaterBody, parseSkyboxProperties, parseText2DProperties } from "@haptic/core";
import { applyAnimStateToScene, sceneAnimHostFromBinding } from "./anim-apply";
import { createTestEngine } from "./test-support/test-engine";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";
import { encodeAnimatedTriangleGlb, encodeParentedAnimatedTriangleGlb, encodeTriangleGlb, encodeUvHierarchyGlb } from "./glb-test-fixtures";
import { glbContainerLoadCount } from "./glb-anim";
import { visualMeshes } from "./visual-meshes";
import { RENDERING_GROUP, resolveSortingLayer } from "./sorting";
import { ResourceCache } from "./resource-cache";
import { AUTHORED_LIGHT_PREFIX, setScenePixelMatchedLens } from "./scene-illumination";
import {
  applyAssignMaterial,
  applyAssignMesh,
  applyLightCommand,
  applyComponentTransformsCommand,
  applyMaterialToActorMeshes,
  applyPossessCamera,
  applySnapshotToScene,
  createPlayMesh,
  createSnapshotSceneBinding,
  disposeWorldOverlayLeftovers,
  isPlayHelperMeshKind,
  rebuildSlotForLoadedClip,
  retirePlaySlot,
  type AssignMeshCommand,
  despawnPlaySlot,
} from "./snapshot-apply";
import { setupDefaultViewport } from "./viewport";
import { createWorldLayerCamera } from "./world-layer-camera";

/** PNG signature + IHDR width/height — CRC omitted. */
function pngIhdr(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function kenneyMannequinGlb(): Uint8Array {
  const dir = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../../engine-content/kenney-assets/Mannequin",
  );
  return embedGlbExternalImages(
    new Uint8Array(readFileSync(join(dir, "mannequin.glb"))),
    {
      "Textures/texture-d.png": new Uint8Array(
        readFileSync(join(dir, "mannequin.png")),
      ),
    },
  );
}

describe("createPlayMesh", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("binds a sprite texture and loads a GLB assetGuid instead of a box", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.resourceCache = new ResourceCache();
    binding.textureBytes = new Map([["tex-1", new Uint8Array([1, 2, 3, 4])]]);
    const sprite = createDefaultSpritePayload();
    sprite.textureGuid = "tex-1";
    binding.spritePayloads = new Map([["sprite-1", sprite]]);
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);

    const spriteMesh = createPlayMesh(scene, 1, "sprite", "sprite-1", binding);
    expect(isUnlitMaterial(spriteMesh.material)).toBe(true);
    expect(spriteMesh.material!.needAlphaTestingForMesh(spriteMesh)).toBe(true);
    expect(unlitBinding(spriteMesh).cutoff).toBeCloseTo(0.4);
    // Only the slot's own sprite owns the clip-crossfade overlay.
    expect(binding.spriteOverlays?.get(1)?.parent).toBe(spriteMesh);
    createPlayMesh(scene, 3, "sprite", "sprite-1", binding, "actor-3|second");
    expect(binding.spriteOverlays?.has(3)).toBe(false);

    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    expect(model.getTotalVertices()).toBe(0);
    expect(model.isPickable).toBe(false);
    expect(model.isVisible).toBe(false);
  });

  it("draws a texture-backed Sprite (Convert to Sprite) as its whole Texture, sized as Create Sprite would", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.resourceCache = new ResourceCache();
    const acquire = vi.spyOn(binding.resourceCache, "acquireTexture");
    // No Sprite asset names this Texture: only its bytes and authored size are installed.
    binding.textureBytes = new Map([["tex-wide", new Uint8Array([1, 2, 3, 4])]]);
    binding.texturePixelSizes = new Map([["tex-wide", { width: 64, height: 32 }]]);
    binding.pixelsPerUnit = 32;
    binding.spritePayloads = new Map();

    const mesh = createPlayMesh(scene, 1, "sprite", textureSpriteId("tex-wide"), binding);
    mesh.computeWorldMatrix(true);
    const extent = mesh.getBoundingInfo().boundingBox.extendSize;
    // 64 x 32 px at 32 px per unit, pivot centred.
    expect([extent.x * 2, extent.y * 2]).toEqual([2, 1]);
    expect(mesh.getBoundingInfo().boundingBox.center.x).toBeCloseTo(0);
    expect(acquire.mock.calls.map((call) => call[0])).toContain("tex-wide");
    expect(mesh.material!.needAlphaTestingForMesh(mesh)).toBe(true);
  });

  it("builds unlit overlay planes for 2DTexture, 2DMaterial, and 2DButton", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const texture = createPlayMesh(scene, 1, "2dtexture", "tex-1");
    const material = createPlayMesh(scene, 2, "2dmaterial", "mat-1");
    const button = createPlayMesh(scene, 3, "2dbutton", null);
    expect(texture.getClassName()).toBe("Mesh");
    expect(isUnlitMaterial(texture.material)).toBe(true);
    expect(isUnlitMaterial(material.material)).toBe(true);
    expect(isUnlitMaterial(button.material)).toBe(true);
    expect(button.isPickable).toBe(true);
  });

  it("resolves 2DMaterial against the overlay scene as an unlit compile", () => {
    const overlay = createTestEngine();
    const world = createTestEngine();
    handles.push(overlay, world);
    const overlayMat = new StandardMaterial("overlay-mat", overlay.scene);
    overlayMat.metadata = { materialDomain: "ui" };
    const worldMat = new StandardMaterial("world-mat", world.scene);
    const binding = createSnapshotSceneBinding();
    const calls: Array<{ guid: string; unlit?: boolean; scene?: Scene }> = [];
    binding.resolveMaterial = (guid, options) => {
      calls.push({ guid, unlit: options?.unlit, scene: options?.scene });
      return options?.scene === overlay.scene ? overlayMat : worldMat;
    };
    const mesh = createPlayMesh(
      overlay.scene,
      2,
      "2dmaterial",
      "mat-1",
      binding,
    );
    expect(mesh.material).toBe(overlayMat);
    expect(calls).toEqual([
      { guid: "mat-1", unlit: true, scene: overlay.scene },
    ]);
    // Only a User Interface Material: a Surface one leaves the plane's unlit look.
    overlayMat.metadata = { materialDomain: "surface" };
    expect(isUnlitMaterial(createPlayMesh(overlay.scene, 3, "2dmaterial", "mat-1", binding).material)).toBe(true);
  });

  it("keeps overlay 2DMaterial on the overlay unlit compile after assignMaterial", () => {
    const overlay = createTestEngine();
    const world = createTestEngine();
    handles.push(overlay, world);
    const overlayMat = new StandardMaterial("overlay-mat", overlay.scene);
    overlayMat.metadata = { materialDomain: "ui" };
    const worldMat = new StandardMaterial("world-mat", world.scene);
    const binding = createSnapshotSceneBinding();
    binding.isOverlaySlot = () => true;
    binding.resolveMaterial = (guid, options) =>
      options?.unlit === true && options.scene === overlay.scene
        ? overlayMat
        : worldMat;
    applyAssignMesh(overlay.scene, binding, {
      type: "assignMesh",
      slotId: 2,
      meshKind: "2dmaterial",
      meshAssetGuid: "mat-1",
    });
    applyAssignMaterial(world.scene, binding, {
      type: "assignMaterial",
      slotId: 2,
      materialAssetGuid: "mat-1",
    });
    expect(binding.meshes.get(2)?.material).toBe(overlayMat);
    expect(binding.meshes.get(2)?.getScene()).toBe(overlay.scene);
  });

  it("disposes multipart world leftovers named actor-N|component", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    MeshBuilder.CreatePlane("actor-4", { width: 1, height: 1 }, scene);
    MeshBuilder.CreatePlane("actor-4|comp", { width: 1, height: 1 }, scene);
    MeshBuilder.CreatePlane("actor-5", { width: 1, height: 1 }, scene);
    disposeWorldOverlayLeftovers(scene, 4);
    expect(scene.getMeshByName("actor-4")).toBeNull();
    expect(scene.getMeshByName("actor-4|comp")).toBeNull();
    expect(scene.getMeshByName("actor-5")).not.toBeNull();
  });

  it("attaches the link that would close a component parent cycle to the actor origin", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const part = (componentId: string, parentId: string) => ({ componentId, parentId, meshKind: "box",
      position: [1, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null,
      parts: [part("a", "b"), part("b", "a")] });
    const root = binding.meshes.get(0)!;
    const a = scene.getMeshByName("actor-0|a")!, b = scene.getMeshByName("actor-0|b")!;
    expect(a.parent).toBe(b);
    expect(b.parent).toBe(root);
    expect(a.computeWorldMatrix(true).getTranslation().x).toBeCloseTo(2);
  });

  describe("component Material assignment", () => {
    function materialFixture() {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      const materials = new Map(["slot", "a", "b", "c"].map((id) => [`mat-${id}`, new StandardMaterial(`mat-${id}`, scene)]));
      const resolved: string[] = [];
      binding.resolveMaterial = (guid) => {
        resolved.push(guid);
        return materials.get(guid) ?? null;
      };
      const assign = (slotId: number, materialAssetGuid: string | null, componentId?: string) =>
        applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId, materialAssetGuid, ...(componentId ? { componentId } : {}) });
      const child = (name: string, parent: Mesh) => {
        const mesh = MeshBuilder.CreateBox(name, {}, scene);
        mesh.parent = parent;
        return mesh;
      };
      return { scene, binding, materials, resolved, assign, child };
    }

    it("reaches only that component's meshes, imported children included, and leaves the rest of the actor alone", () => {
      const { scene, binding, materials, resolved, assign, child } = materialFixture();
      const part = (componentId: string) => ({
        componentId, meshKind: "box", position: [0, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number],
      });
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null,
        parts: [part("a"), part("b"), part("c")] });
      const root = binding.meshes.get(0)!;
      const a = scene.getMeshByName("actor-0|a") as Mesh, b = scene.getMeshByName("actor-0|b") as Mesh, c = scene.getMeshByName("actor-0|c") as Mesh;
      // Imported model nodes carry arbitrary names; their component is an ancestor's.
      const body = child("Body", b), pelvis = child("Pelvis", body), stray = child("Stray", root);

      assign(0, "mat-slot");
      for (const mesh of [root, a, b, c, body, pelvis, stray]) expect(mesh.material).toBe(materials.get("mat-slot"));

      resolved.length = 0;
      assign(0, "mat-a", "a");
      expect(resolved).toEqual(["mat-a"]);
      resolved.length = 0;
      assign(0, "mat-b", "b");
      expect(resolved).toEqual(["mat-b", "mat-b", "mat-b"]);
      resolved.length = 0;
      assign(0, "mat-c", "c");
      expect(resolved).toEqual(["mat-c"]);

      expect([a, b, body, pelvis, c].map((mesh) => mesh.material)).toEqual(
        ["mat-a", "mat-b", "mat-b", "mat-b", "mat-c"].map((guid) => materials.get(guid)));
      // The actor-wide Material still owns whatever no component claims.
      expect(root.material).toBe(materials.get("mat-slot"));
      expect(stray.material).toBe(materials.get("mat-slot"));

      // Clearing one component's Material touches nothing else.
      assign(0, null, "c");
      expect(c.material).toBeNull();
      expect(a.material).toBe(materials.get("mat-a"));
      expect(body.material).toBe(materials.get("mat-b"));
    });

    it("reaches every imported mesh of a single-component actor, including ones added after realization", () => {
      const { scene, binding, materials, assign, child } = materialFixture();
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: null, primaryComponentId: "visual" });
      const root = binding.meshes.get(1)!;
      const hull = child("Hull", root), turret = child("Turret", hull);

      assign(1, "mat-a", "visual");
      for (const mesh of [root, hull, turret]) expect(mesh.material).toBe(materials.get("mat-a"));

      const late = child("LateWeapon", turret);
      assign(1, "mat-b", "visual");
      for (const mesh of [root, hull, turret, late]) expect(mesh.material).toBe(materials.get("mat-b"));
    });
  });

  it("builds a 9-slice 2DPanel play mesh from overlayPanel margins", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const binding = createSnapshotSceneBinding();
    binding.pixelsPerUnit = 100;
    binding.overlayPanelProps.set(4, {
      source: "texture",
      textureGuid: "tex-1",
      materialGuid: null,
      marginLeft: 0.1,
      marginRight: 0.1,
      marginTop: 0.1,
      marginBottom: 0.1,
      hitTest: "ignore",
    });
    const mesh = createPlayMesh(handle.scene, 4, "2dpanel", "tex-1", binding);
    expect(isUnlitMaterial(mesh.material)).toBe(true);
    expect(mesh.getTotalVertices()).toBe(36);
  });

  it("sizes a 2DTexture plane to sniffed PNG pixels, one layer unit per pixel whatever the Pixels per Unit", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const binding = createSnapshotSceneBinding();
    binding.pixelsPerUnit = 100;
    binding.textureBytes = new Map([["tex-64x32", pngIhdr(64, 32)]]);
    const mesh = createPlayMesh(handle.scene, 1, "2dtexture", "tex-64x32", binding);
    mesh.refreshBoundingInfo(false, false);
    const extent = mesh.getBoundingInfo().boundingBox.extendSize;
    expect(extent.x * 2).toBeCloseTo(64);
    expect(extent.y * 2).toBeCloseTo(32);
  });

  it("sizes a 2DTexture plane from authored pixels when GPU bytes are LOD-downsampled", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const binding = createSnapshotSceneBinding();
    binding.pixelsPerUnit = 100;
    binding.textureBytes = new Map([["tex-1", pngIhdr(512, 256)]]);
    binding.texturePixelSizes = new Map([
      ["tex-1", { width: 1024, height: 512 }],
    ]);
    const mesh = createPlayMesh(handle.scene, 1, "2dtexture", "tex-1", binding);
    mesh.refreshBoundingInfo(false, false);
    const extent = mesh.getBoundingInfo().boundingBox.extendSize;
    expect(extent.x * 2).toBeCloseTo(1024);
    expect(extent.y * 2).toBeCloseTo(512);
  });

  it("keeps a 100 × 100 2DTexture plane when the guid or bytes are missing", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const binding = createSnapshotSceneBinding();
    binding.pixelsPerUnit = 100;
    const missingGuid = createPlayMesh(handle.scene, 1, "2dtexture", null, binding);
    const missingBytes = createPlayMesh(
      handle.scene,
      2,
      "2dtexture",
      "gone",
      binding,
    );
    for (const mesh of [missingGuid, missingBytes]) {
      mesh.refreshBoundingInfo(false, false);
      const extent = mesh.getBoundingInfo().boundingBox.extendSize;
      expect(extent.x * 2).toBeCloseTo(100);
      expect(extent.y * 2).toBeCloseTo(100);
    }
  });

  it("honors overlay HitTest when stamping assignMesh metadata", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "2dtexture",
      actorGuid: "banner",
      hitTest: "block",
      hasButton: true,
      buttonComponentId: "btn-1",
    });
    const mesh = binding.meshes.get(4);
    expect(mesh?.isPickable).toBe(true);
    expect(
      (mesh?.metadata as { overlayActorGuid?: string }).overlayActorGuid,
    ).toBe("banner");
    expect(
      (mesh?.metadata as { overlayButtonComponentId?: string })
        .overlayButtonComponentId,
    ).toBe("btn-1");
  });

  it("puts primitive, model and water Play meshes in the same world rendering group", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.waters = new Map([["water", createDefaultWaterDefinition()]]);
    const box = createPlayMesh(scene, 1, "box", null, binding);
    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    await binding.slotAnimLoads?.get(2);
    expect(box.renderingGroupId).toBe(model.renderingGroupId);
    expect(box.renderingGroupId).toBeGreaterThan(0);
    for (const child of model.getChildMeshes()) {
      expect(child.renderingGroupId).toBe(model.renderingGroupId);
    }
    applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId: 3, meshKind: "water", meshAssetGuid: "water",
      parts: [{ componentId: "lake", meshKind: "water", meshAssetGuid: "water", parentId: null, position: [0, 0, 0],
        rotation: [0, 0, 0, 1], scale: [1, 1, 1], water: normalizeWaterBody({ width: 4, length: 4, resolution: 8 }) }],
    });
    const surface = binding.meshes.get(3)!.getChildMeshes()[0]!;
    expect(surface.isVerticesDataPresent("hapticWaterData")).toBe(true);
    expect(surface.renderingGroupId).toBe(box.renderingGroupId);
  });

  it("loads a Model guid once for two Play slots", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const bytes = encodeTriangleGlb();
    binding.modelBytes = new Map([["model-1", bytes]]);
    binding.modelSources = installModelSources(binding);
    const first = createPlayMesh(scene, 2, "box", "model-1", binding);
    const second = createPlayMesh(scene, 3, "box", "model-1", binding);
    await binding.slotAnimLoads?.get(2);
    await binding.slotAnimLoads?.get(3);
    expect(visualMeshes(first).length).toBeGreaterThan(0);
    expect(visualMeshes(second).length).toBeGreaterThan(0);
    expect(glbContainerLoadCount(scene)).toBe(1);
  });

  it("adopts the full GLB container when the file has no clips", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    await binding.slotAnimLoads?.get(2);
    expect(model.visibility).toBe(0);
    expect(model.getChildMeshes().length).toBeGreaterThan(0);
  });

  it("loads a static Model.source view after a hasset round-trip", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const glb = encodeTriangleGlb();
    const encoded = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "model-1",
        type: "Model",
        name: "Hero",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        payload: {},
      },
      chunks: [
        {
          id: "source",
          kind: "geometry",
          mime: "model/gltf-binary",
          data: glb,
        },
      ],
      blobThreshold: 1024 * 1024,
    });
    const source = (await decodeHasset(encoded)).chunks.get("source")!;
    expect(
      source.byteOffset > 0 || source.buffer.byteLength > source.byteLength,
    ).toBe(true);
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", source]]);
    binding.modelSources = installModelSources(binding);
    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    await binding.slotAnimLoads?.get(2);
    expect(visualMeshes(model).length).toBeGreaterThan(0);
  });

  it("applies Model material slots after the container loads", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const override = new StandardMaterial("slot-mat", scene);
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelPayloads = new Map([
      [
        "model-1",
        {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-1" }],
        },
      ],
    ]);
    binding.resolveMaterial = (guid) => (guid === "mat-1" ? override : null);
    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    await binding.slotAnimLoads?.get(2);
    const visible = model.getChildMeshes().filter((mesh) => mesh.visibility > 0);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.some((mesh) => mesh.material === override)).toBe(true);
    expect(model.material).not.toBe(override);
  });

  it.each(["mesh-mat", null])("keeps scene Material %s over model slots after loading in Play and Preview", async (materialGuid) => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const slotMat = new StandardMaterial("slot-mat", scene);
    const meshMat = new StandardMaterial("mesh-mat", scene);
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelPayloads = new Map([
      [
        "model-1",
        {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-1" }],
        },
      ],
    ]);
    binding.resolveMaterial = (guid) => {
      if (guid === "mat-1") return slotMat;
      if (guid === "mesh-mat") return meshMat;
      return null;
    };
    applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 2, componentId: "mesh-component", materialAssetGuid: materialGuid });
    binding.primaryComponentIds.set(2, "mesh-component");
    const model = createPlayMesh(scene, 2, "box", "model-1", binding);
    applyMaterialToActorMeshes(binding, 2, model);
    await binding.slotAnimLoads?.get(2);
    applyMaterialToActorMeshes(binding, 2, model);
    expect(model.material).toBe(materialGuid ? meshMat : null);
    for (const child of model.getChildMeshes()) {
      expect(child.material).toBe(materialGuid ? meshMat : null);
    }
    expect(binding.modelPayloads.get("model-1")?.materialSlots).toEqual([{ index: 0, name: "Hero Mat", materialGuid: "mat-1" }]);
  });

  it("registers paused AnimationGroups from an animated GLB onto the slot", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["hero-model", encodeAnimatedTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const group = binding.slotPoseClips?.get(2)?.find((entry) => {
      return entry.name === "Idle" && entry.clipAssetGuid === "hero-model";
    });
    expect(group).toBeDefined();
    expect(group?.from).toBeLessThan(group?.to ?? 0);
  });

  it("adopts every UV'd glTF part and applies a shared slot to all of them", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const override = new StandardMaterial("slot-0", scene);
    binding.modelBytes = new Map([["hero-model", encodeUvHierarchyGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelPayloads = new Map([
      [
        "hero-model",
        {
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [],
          autoLod: true,
          materialSlots: [{ index: 0, name: "MatA", materialGuid: "mat-1" }],
        },
      ],
    ]);
    binding.resolveMaterial = (guid) => (guid === "mat-1" ? override : null);
    const root = createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const visuals = visualMeshes(root);
    expect(visuals).toHaveLength(2);
    for (const part of visuals) {
      expect(part.getVerticesData(VertexBuffer.UVKind)?.length ?? 0).toBeGreaterThan(
        0,
      );
      expect(part.material).toBe(override);
    }
  });

  it("maps separate glTF materials to independent Play slots", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const slot0 = new StandardMaterial("slot-0", scene);
    const slot1 = new StandardMaterial("slot-1", scene);
    binding.modelBytes = new Map([
      ["hero-model", encodeUvHierarchyGlb({ separateMaterials: true })],
    ]);
    binding.modelSources = installModelSources(binding);
    binding.modelPayloads = new Map([
      [
        "hero-model",
        {
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [],
          autoLod: true,
          materialSlots: [
            { index: 0, name: "MatA", materialGuid: "mat-a" },
            { index: 1, name: "MatB", materialGuid: "mat-b" },
          ],
        },
      ],
    ]);
    binding.resolveMaterial = (guid) =>
      guid === "mat-a" ? slot0 : guid === "mat-b" ? slot1 : null;
    const root = createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const visuals = visualMeshes(root);
    expect(visuals).toHaveLength(2);
    const partA = visuals.find((part) => part.name === "part-a");
    const partB = visuals.find((part) => part.name === "part-b");
    expect(partA?.material).toBe(slot0);
    expect(partB?.material).toBe(slot1);
  });

  it("poses a GLB clip so animState moves a targeted node, never starting its group", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([
      ["hero-model", encodeParentedAnimatedTriangleGlb("Walk")],
    ]);
    binding.modelSources = installModelSources(binding);
    createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const native = scene.animationGroups.find((group) => group.name === "Walk");
    expect(native).toBeDefined();
    expect(native!.animatables).toHaveLength(0);
    expect(native!.isPlaying).not.toBe(true);

    const target = native!.targetedAnimations[0]?.target as TransformNode | undefined;
    expect(target).toBeDefined();
    const poseAt = () => {
      target!.computeWorldMatrix(true);
      const position = target!.getAbsolutePosition();
      return [position.x, position.y, position.z];
    };
    const host = sceneAnimHostFromBinding(binding);
    const command = {
      type: "animState" as const,
      slotId: 2,
      stateId: "walk",
      normalisedTime: 0,
      blendWeights: { walk: 1 },
      clipName: "Walk",
      clipKind: "animation" as const,
      clipAssetGuid: "hero-model",
    };
    applyAnimStateToScene(host, command);
    expect(native!.animatables).toHaveLength(0);
    const atStart = poseAt();
    applyAnimStateToScene(host, { ...command, normalisedTime: 1 });
    expect(poseAt()).not.toEqual(atStart);
    expect(native!.isPlaying).not.toBe(true);
  });

  it("poses a named clip on a multi-mesh hierarchy GLB", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([
      ["hero-model", encodeUvHierarchyGlb({ clipName: "Run" })],
    ]);
    binding.modelSources = installModelSources(binding);
    createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const native = scene.animationGroups.find((group) => group.name === "Run");
    expect(native).toBeDefined();
    expect(native!.animatables).toHaveLength(0);
    expect(native!.isPlaying).not.toBe(true);

    const target = native!.targetedAnimations[0]?.target as TransformNode | undefined;
    expect(target).toBeDefined();
    const poseAt = () => {
      target!.computeWorldMatrix(true);
      const position = target!.getAbsolutePosition();
      return [position.x, position.y, position.z];
    };
    const host = sceneAnimHostFromBinding(binding);
    const command = {
      type: "animState" as const,
      slotId: 2,
      stateId: "run",
      normalisedTime: 0,
      blendWeights: { run: 1 },
      clipName: "Run",
      clipKind: "animation" as const,
      clipAssetGuid: "hero-model",
    };
    applyAnimStateToScene(host, command);
    expect(native!.animatables).toHaveLength(0);
    const atStart = poseAt();
    applyAnimStateToScene(host, { ...command, normalisedTime: 1 });
    expect(poseAt()).not.toEqual(atStart);
    expect(native!.isPlaying).not.toBe(true);
  });

  it("adopts a pack GLB with UVs on every visual mesh and slot 0 on all parts", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const override = new StandardMaterial("slot-0", scene);
    binding.modelBytes = new Map([["mannequin", kenneyMannequinGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelPayloads = new Map([
      [
        "mannequin",
        {
          simpleColliders: [],
          autoLod: true,
          skeletonGuid: null,
          importScale: 1,
          materialSlots: [{ index: 0, name: "texture-d", materialGuid: "mat-1" }],
        },
      ],
    ]);
    binding.resolveMaterial = (guid) => (guid === "mat-1" ? override : null);
    const root = createPlayMesh(scene, 2, "box", "mannequin", binding);
    await binding.slotAnimLoads?.get(2);
    const visuals = visualMeshes(root);
    expect(visuals.length).toBeGreaterThan(1);
    for (const part of visuals) {
      expect(part.getVerticesData(VertexBuffer.UVKind)?.length ?? 0).toBeGreaterThan(
        0,
      );
      expect(part.material).toBe(override);
    }
  });

  it("poses pack-GLB Idle and Walk state jumps without starting their groups", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["mannequin", kenneyMannequinGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelClipAnimationGuids = new Map([
      ["mannequin", new Map([["idle", "mannequin-idle"], ["walk", "mannequin-walk"]])],
    ]);
    createPlayMesh(scene, 2, "box", "mannequin", binding);
    await binding.slotAnimLoads?.get(2);
    const otherRoot = createPlayMesh(scene, 3, "box", "mannequin", binding);
    await binding.slotAnimLoads?.get(3);
    const native = scene.animationGroups.find((group) => group.name === "idle");
    expect(native).toBeDefined();
    expect(native!.animatables).toHaveLength(0);
    expect(native!.isPlaying).not.toBe(true);

    const target = native!.targetedAnimations[0]?.target as TransformNode | undefined;
    expect(target).toBeDefined();
    const poseAt = () => {
      target!.computeWorldMatrix(true);
      const position = target!.getAbsolutePosition();
      const rotation = target!.rotationQuaternion ?? target!.rotation;
      return [position.x, position.y, position.z, rotation.x, rotation.y, rotation.z];
    };
    const host = sceneAnimHostFromBinding(binding);
    const command = {
      type: "animState" as const,
      slotId: 2,
      stateId: "idle",
      normalisedTime: 0,
      blendWeights: { idle: 1 },
      clipName: "idle",
      clipKind: "animation" as const,
      clipAssetGuid: "mannequin-idle",
    };
    const otherPose = () => otherRoot.getChildMeshes().map((mesh) => [
      ...mesh.position.asArray(),
      ...(mesh.rotationQuaternion?.asArray() ?? mesh.rotation.asArray()),
    ]);
    applyAnimStateToScene(host, { ...command, slotId: 3, normalisedTime: 0.75 });
    const otherIdle = otherPose();
    applyAnimStateToScene(host, command);
    expect(native!.animatables).toHaveLength(0);
    const atStart = poseAt();
    // Idle sways and loops: its first, middle and last frames hold the same pose.
    applyAnimStateToScene(host, { ...command, normalisedTime: 0.25 });
    expect(poseAt()).not.toEqual(atStart);
    applyAnimStateToScene(host, {
      ...command,
      stateId: "walk",
      clipName: "walk",
      clipAssetGuid: "mannequin-walk",
      blendWeights: { walk: 1 },
      normalisedTime: 0.25,
    });
    const walking = poseAt();
    expect(walking).not.toEqual(atStart);
    applyAnimStateToScene(host, {
      ...command,
      stateId: "walk",
      clipName: "walk",
      clipAssetGuid: "mannequin-walk",
      blendWeights: { walk: 1 },
      normalisedTime: 0.75,
    });
    expect(poseAt()).not.toEqual(walking);
    applyAnimStateToScene(host, command);
    expect(poseAt()).toEqual(atStart);
    expect(otherPose()).toEqual(otherIdle);
    expect(native!.isPlaying).not.toBe(true);
  });

  it("stamps native AnimationGroups with Animation asset guids when mapped", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["hero-model", encodeAnimatedTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelClipAnimationGuids = new Map([
      ["hero-model", new Map([["Idle", "hero-idle-anim"]])],
    ]);
    createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const group = binding.slotPoseClips?.get(2)?.find((entry) => {
      return entry.name === "Idle" && entry.clipAssetGuid === "hero-idle-anim";
    });
    expect(group).toBeDefined();
  });

  it("builds a slot's Model again to bind a clip whose Animation loaded after it was built, once per install", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["hero-model", encodeAnimatedTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    binding.modelClipAnimationGuids = new Map();
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: "hero-model" });
    const clipGuids = () => (binding.slotPoseClips?.get(2) ?? []).map((clip) => clip.clipAssetGuid);
    await vi.waitFor(() => expect(clipGuids()).toEqual(["hero-model"]));
    // Nothing names the clip yet: it is missing, not loading.
    expect(rebuildSlotForLoadedClip(binding, 2, "hero-idle-anim")).toBe(false);
    // The Animation's sources install (Play Slot Animation loaded it): the Model's Idle is that Animation now.
    binding.modelClipAnimationGuids = new Map([["hero-model", new Map([["Idle", "hero-idle-anim"]])]]);
    binding.modelSources = installModelSources({ modelBytes: binding.modelBytes });
    expect(rebuildSlotForLoadedClip(binding, 2, "hero-idle-anim")).toBe(true);
    await vi.waitFor(() => expect(clipGuids()).toEqual(["hero-idle-anim"]));
    const rebuilt = binding.meshes.get(2);
    // Built for this install already: no second rebuild, and no longer waiting.
    expect(rebuildSlotForLoadedClip(binding, 2, "hero-idle-anim")).toBe(false);
    expect(binding.meshes.get(2)).toBe(rebuilt);
  });

  it("stamps retargeted AnimationGroups with the retargeted Animation guid", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const glb = encodeParentedAnimatedTriangleGlb("Idle");
    binding.modelBytes = new Map([
      ["hero-model", glb],
      ["mixamo-model", glb],
    ]);
    binding.modelSources = installModelSources(binding);
    binding.retargetAnimationLoads = new Map([
      [
        "hero-model",
        [
          {
            animationGuid: "retargeted-idle",
            clipName: "Idle",
            sourceModelGuid: "mixamo-model",
          },
        ],
      ],
    ]);
    createPlayMesh(scene, 2, "box", "hero-model", binding);
    await binding.slotAnimLoads?.get(2);
    const group = binding.slotPoseClips?.get(2)?.find((entry) => {
      return entry.name === "Idle" && entry.clipAssetGuid === "retargeted-idle";
    });
    expect(group).toBeDefined();
    expect(group?.from).toBeLessThan(group?.to ?? 0);
  });

  it("keeps the slot mesh as the transform root for a parented animated GLB", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([
      ["hero-model", encodeParentedAnimatedTriangleGlb()],
    ]);
    binding.modelSources = installModelSources(binding);
    const root = createPlayMesh(scene, 2, "box", "hero-model", binding);
    binding.meshes.set(2, root);
    await binding.slotAnimLoads?.get(2);
    expect(binding.meshes.get(2)).toBe(root);
    expect(root.isDisposed()).toBe(false);
    const transformUnderSlot = scene.transformNodes.filter((node) =>
      node.isDescendantOf(root),
    );
    expect(transformUnderSlot.length).toBeGreaterThan(0);
    const descendant = root.getChildMeshes().find((mesh) => mesh !== root);
    expect(descendant).toBeDefined();
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 2,
          position: { x: 10, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    descendant!.computeWorldMatrix(true);
    expect(descendant!.getAbsolutePosition().x).toBeCloseTo(10);
    const group = binding.slotPoseClips?.get(2)?.find(
      (entry) => entry.name === "Idle",
    );
    expect(group).toBeDefined();
  });

  it("computes a moved slot's world matrix when it writes the pose, even after a frame computed it", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    new UniversalCamera("eye", new Vector3(0, 0, -10), scene);
    const binding = createSnapshotSceneBinding();
    const root = createPlayMesh(scene, 0, "box", undefined, binding);
    binding.meshes.set(0, root);
    const pose = (z: number) => applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{
      slotId: 0, position: { x: 0, y: 0, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE,
    }] });
    pose(0);
    scene.render();
    // Between frames the last frame's render id is still current: an unforced computation would keep the old matrix.
    pose(-5000);
    expect(root.getWorldMatrix().m[14]).toBe(-5000);
  });

  it("creates a PointLight for light:point mesh kinds", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    createPlayMesh(scene, 4, "light:point", null, binding);
    const light = binding.lights.get(4);
    expect(light).toBeInstanceOf(PointLight);
    expect(light!.name).toBe("authoredLight:4");
  });

  it.each(["primitive", "model"] as const)("realizes independent light and camera parts beside a %s, preserves property writes, and retires helpers", async (visualKind) => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const modelGuid = visualKind === "model" ? "model" : null;
    if (modelGuid) {
      binding.modelBytes = new Map([[modelGuid, encodeTriangleGlb()]]);
      binding.modelSources = installModelSources(binding);
    }
    const part = (componentId: string, meshKind: string, x: number) => ({ componentId, meshKind,
      position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const command: AssignMeshCommand = { type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: modelGuid,
      camera: { fieldOfView: 80 }, parts: [
        { ...part("body", "box", 0), meshAssetGuid: modelGuid },
        { ...part("lamp", "light:point", 1), light: { color: [1, 0, 0], intensity: 2, enabled: true } },
        { ...part("fill", "light:hemispheric", 0), light: { color: [0, 0, 1], intensity: 0.3, enabled: true } },
        { ...part("wide", "camera", 2), camera: { fieldOfView: 80 } },
        { ...part("detail", "camera", 5), camera: { fieldOfView: 35 } },
      ] };
    applyAssignMesh(scene, binding, command);
    await binding.slotAnimLoads?.get(0);
    applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 0, position: { x: 10, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 2, y: 2, z: 2 }, flags: SNAPSHOT_FLAG_VISIBLE }] });
    const lamp = scene.getLightByName("authoredLight:0") as PointLight;
    const fill = scene.getLightByName("authoredLight:0|fill") as HemisphericLight;
    const wide = scene.getCameraByName("authoredCamera:0")!;
    const detail = scene.getCameraByName("authoredCamera:0|detail")!;
    expect(lamp.position.asArray()).toEqual([12, 0, 0]);
    expect(lamp.diffuse.asArray()).toEqual([1, 0, 0]);
    expect(fill.intensity).toBe(0.3);
    expect(lamp.isEnabled()).toBe(true);
    expect(fill.isEnabled()).toBe(true);
    expect(wide.position.asArray()).toEqual([14, 0, 0]);
    expect(detail.position.asArray()).toEqual([20, 0, 0]);
    expect(detail.fov).toBeCloseTo(35 * Math.PI / 180);
    // Possessing the slot looks through the actor's first Camera component.
    applyPossessCamera(scene, binding, 0);
    expect(scene.activeCamera).toBe(wide);
    // A Camera component's own Possess looks through that component.
    applyPossessCamera(scene, binding, 0, "detail");
    expect(scene.activeCamera).toBe(detail);
    const visual = binding.meshes.get(0);
    const updated = { ...command, parts: command.parts!.map(p => p.componentId === "lamp" ? { ...p, light: { ...p.light!, intensity: 4 } } : p) };
    applyAssignMesh(scene, binding, updated);
    expect(binding.meshes.get(0)).toBe(visual);
    expect(lamp.intensity).toBe(4);
    expect(scene.activeCamera).toBe(detail);

    applyAssignMesh(scene, binding, { ...updated, parts: updated.parts.filter(p => p.componentId !== "fill") });
    await binding.slotAnimLoads?.get(0);
    expect(fill.isDisposed()).toBe(true);
    expect(scene.lights.filter(light => light.name.startsWith("authoredLight:"))).toHaveLength(1);
    expect(scene.cameras.filter(camera => camera.name.startsWith("authoredCamera:"))).toHaveLength(2);
    // The rebuilt visual brought its own cameras: still the chosen component's, until the actor loses it.
    expect(scene.activeCamera?.name).toBe("authoredCamera:0|detail");
    applyAssignMesh(scene, binding, { ...updated, parts: updated.parts.filter(p => p.componentId !== "fill" && p.componentId !== "detail") });
    await binding.slotAnimLoads?.get(0);
    expect(scene.activeCamera?.name).toBe("authoredCamera:0");
    retirePlaySlot(binding, 0);
    expect(scene.lights.filter(light => light.name.startsWith("authoredLight:"))).toEqual([]);
    expect(scene.cameras.filter(camera => camera.name.startsWith("authoredCamera:"))).toEqual([]);
  });

  it("keeps the working visual for a light property write and a moved part but rebuilds it for any other part change", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const part = (componentId: string, meshKind: string, x: number) => ({ componentId, meshKind,
      position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const command: AssignMeshCommand = { type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null, parts: [
      part("body", "box", 0),
      { ...part("lamp", "light:point", 1), light: { color: [1, 0, 0], intensity: 2, enabled: true } },
    ] };
    // Each command is its own object, as one from the game is: the slot keeps and updates the parts it was given.
    const withPart = (componentId: string, change: Record<string, unknown>): AssignMeshCommand =>
      ({ ...command, parts: structuredClone(command.parts!).map(p => p.componentId === componentId ? { ...p, ...change } : p) });
    applyAssignMesh(scene, binding, structuredClone(command));
    const visual = binding.meshes.get(0);

    applyAssignMesh(scene, binding, withPart("lamp", { light: { color: [1, 0, 0], intensity: 4, enabled: true } }));
    expect(binding.meshes.get(0)).toBe(visual);
    expect((scene.getLightByName("authoredLight:0") as PointLight).intensity).toBe(4);

    // A command carries each part's pose: a part that moved since is posed in the visual.
    const body = scene.getMeshByName("actor-0|body") as Mesh;
    applyAssignMesh(scene, binding, withPart("body", { scale: [2, 1, 1] }));
    expect(binding.meshes.get(0)).toBe(visual);
    expect(body.scaling.asArray()).toEqual([2, 1, 1]);
    applyAssignMesh(scene, binding, withPart("lamp", { position: [3, 0, 0], light: { color: [1, 0, 0], intensity: 6, enabled: true } }));
    expect(binding.meshes.get(0)).toBe(visual);
    expect(body.isDisposed()).toBe(false);
    // The body is back at its first scale, as this command says.
    expect(body.scaling.asArray()).toEqual([1, 1, 1]);
    const light = scene.getLightByName("authoredLight:0") as PointLight;
    expect(light.intensity).toBe(6);
    expect(light.getAbsolutePosition().asArray()).toEqual([3, 0, 0]);

    applyAssignMesh(scene, binding, withPart("body", { meshKind: "sphere" }));
    expect(binding.meshes.get(0)).not.toBe(visual);
    expect(visual!.isDisposed()).toBe(true);
  });

  it("gives a light its new properties in the visual it has or prepares, and in what a later assignment is compared with", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const part = (componentId: string, meshKind: string) => ({ componentId, meshKind,
      position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const light = (intensity: number) => ({ color: [1, 0, 0] as [number, number, number], intensity, enabled: true });
    const lamp = (first: number, second: number): AssignMeshCommand => ({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null, light: light(first), parts: [
      part("body", "box"), { ...part("lamp", "light:point"), light: light(first) }, { ...part("fill", "light:spot"), light: light(second) }] });
    applyAssignMesh(scene, binding, lamp(2, 2));
    const visual = binding.meshes.get(0);
    const intensities = () => scene.lights.filter((entry) => entry.name.startsWith("authoredLight:")).map((entry) => entry.intensity);
    applyLightCommand(binding, { type: "setLight", slotId: 0, componentId: "fill", light: light(7) });
    applyLightCommand(binding, { type: "setLight", slotId: 0, componentId: "lamp", light: light(3) });
    expect(intensities()).toEqual([3, 7]);
    // The whole assignment as it is now asks for nothing; one that changes the body builds with the lights as they are.
    applyAssignMesh(scene, binding, lamp(3, 7));
    expect(binding.meshes.get(0)).toBe(visual);
    // A light's Cast Shadows is its component's too: once written, hiding the body still keeps the visual.
    const shadowed = lamp(3, 7);
    applyLightCommand(binding, { type: "setLight", slotId: 0, componentId: "lamp", light: { ...light(3), castShadows: true } });
    Object.assign(shadowed.parts![1]!, { castShadows: true, light: { ...light(3), castShadows: true } });
    shadowed.light = { ...light(3), castShadows: true };
    shadowed.parts![0]!.hidden = true;
    applyAssignMesh(scene, binding, shadowed);
    expect(binding.meshes.get(0)).toBe(visual);
    applyAssignMesh(scene, binding, lamp(3, 7));
    expect(binding.meshes.get(0)).toBe(visual);
    const rebuilt = lamp(3, 7);
    rebuilt.parts![0]!.meshKind = "sphere";
    applyAssignMesh(scene, binding, rebuilt);
    expect(binding.meshes.get(0)).not.toBe(visual);
    expect(intensities()).toEqual([3, 7]);

    // An actor that is a light alone has no parts, and its light is the slot's.
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "light:point", meshAssetGuid: null, primaryComponentId: "sun", light: light(1) });
    applyLightCommand(binding, { type: "setLight", slotId: 1, componentId: "sun", light: light(4) });
    applyLightCommand(binding, { type: "setLight", slotId: 1, componentId: "gone", light: light(9) });
    applyLightCommand(binding, { type: "setLight", slotId: 5, componentId: "sun", light: light(9) });
    expect(intensities()).toEqual([3, 7, 4]);
  });

  it("keeps the visual for an identical assignment, and rebuilds it for a change, an install since or another host Scene", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { engine, scene } = handle;
    const binding = createSnapshotSceneBinding();
    // A script writing a component property every tick re-sends its actor's assignment, a new command each time.
    const box = (meshKind = "box"): AssignMeshCommand => ({ type: "assignMesh", slotId: 0, meshKind, meshAssetGuid: null, primaryComponentId: "body" });
    applyAssignMesh(scene, binding, box());
    const visual = binding.meshes.get(0)!;
    applyAssignMesh(scene, binding, box());
    const kept = binding.meshes.get(0) === visual && !visual.isDisposed();
    applyAssignMesh(scene, binding, box("sphere"));
    const changed = binding.meshes.get(0)!;
    // An install replaces the binding's asset maps: the same assignment builds against the new assets.
    binding.textureBytes = new Map();
    applyAssignMesh(scene, binding, box("sphere"));
    const installed = binding.meshes.get(0)!;
    const layer = new Scene(engine);
    applyAssignMesh(layer, binding, box("sphere"));
    const moved = binding.meshes.get(0)!;
    expect({
      kept,
      changed: changed !== visual && visual.isDisposed(),
      installed: installed !== changed && changed.isDisposed(),
      moved: moved.getScene() === layer && installed.isDisposed(),
    }).toEqual({ kept: true, changed: true, installed: true, moved: true });
  });

  it("does not steal activeCamera for a camera that is not the Default Camera", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    const orbit = scene.activeCamera;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "perspective" },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 0,
          position: { x: 3, y: 4, z: -8 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    const camera = binding.cameras.get(0);
    expect(scene.activeCamera).toBe(orbit);
    expect(scene.activeCamera).not.toBe(camera);
    expect(camera).toBeDefined();
    if (camera && "position" in camera) {
      expect((camera as { position: { x: number; y: number; z: number } }).position.x).toBeCloseTo(3);
      expect((camera as { position: { y: number } }).position.y).toBeCloseTo(4);
    }
  });

  it("possesses a camera created by assignMesh before the first snapshot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "perspective" },
    });
    applyPossessCamera(scene, binding, 0);
    expect(binding.cameras.get(0)).toBeDefined();
    expect(scene.activeCamera?.name).toBe("authoredCamera:0");
  });

  it("applies camera component rotation on top of the actor snapshot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const yaw: [number, number, number, number] = [
      0,
      Math.SQRT1_2,
      0,
      Math.SQRT1_2,
    ];
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "perspective" },
      parts: [
        {
          componentId: "cam",
          meshKind: "camera",
          meshAssetGuid: null,
          parentId: null,
          position: [0, 0, 0],
          rotation: yaw,
          scale: [1, 1, 1],
        },
      ],
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 0,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    const camera = binding.cameras.get(0) as UniversalCamera;
    const expected = Vector3.Forward().applyRotationQuaternion(
      new Quaternion(...yaw),
    );
    const forward = camera.getDirection(Vector3.Forward());
    expect(forward.x).toBeCloseTo(expected.x, 5);
    expect(forward.y).toBeCloseTo(expected.y, 5);
    expect(forward.z).toBeCloseTo(expected.z, 5);
  });

  it("creates a HemisphericLight for light:hemispheric mesh kinds", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    expect(scene.getLightByName("light")).toBeNull();
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "light:hemispheric",
      light: {
        color: [0.2, 0.4, 0.6],
        intensity: 0.9,
        enabled: true,
        groundColor: [0.05, 0.1, 0.15],
      },
    });
    expect(scene.getLightByName("light")).toBeNull();
    const light = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}4`);
    expect(light).toBeInstanceOf(HemisphericLight);
    expect(light!.intensity).toBeCloseTo(0.9);
    expect(light!.diffuse.r).toBeCloseTo(0.2);
    const hemi = light as HemisphericLight;
    expect(hemi.groundColor.g).toBeCloseTo(0.1);
    expect(hemi.direction.y).toBeCloseTo(1);
  });

  it("does not restore an unnamed fill when the last Play light despawns", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "light:point",
      light: { color: [1, 1, 1], intensity: 1, enabled: true },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 4,
          position: { x: 0, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(scene.getLightByName("light")).toBeNull();
    applySnapshotToScene(scene, binding, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 0,
      actors: [],
    });
    expect(scene.getLightByName("light")).toBeNull();
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}4`)).toBeNull();
  });

  it("applies authored light color and intensity from assignMesh", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "light:point",
      light: {
        color: [0.2, 0.4, 0.8],
        intensity: 3.5,
        enabled: true,
        range: 12,
      },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 4,
          position: { x: 0, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    const light = binding.lights.get(4);
    expect(light).toBeInstanceOf(PointLight);
    expect(light!.intensity).toBeCloseTo(3.5);
    expect(light!.diffuse.r).toBeCloseTo(0.2);
    expect(light!.diffuse.b).toBeCloseTo(0.8);
    const mesh = binding.meshes.get(4);
    expect(mesh).toBeDefined();
    expect(
      [mesh!, ...mesh!.getChildMeshes()].filter((entry) => entry.isVisible),
    ).toEqual([]);
  });

  it("does not show a cube for a light part under an origin root", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 3,
      meshAssetGuid: null,
      meshKind: "light:spot",
      light: { color: [1, 1, 1], intensity: 1, enabled: true },
      parts: [
        {
          componentId: "lamp",
          meshKind: "light:spot",
          meshAssetGuid: null,
          parentId: null,
          position: [0, 1, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
      ],
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 3,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(binding.lights.get(3)).toBeInstanceOf(SpotLight);
    const root = binding.meshes.get(3);
    expect(root).toBeDefined();
    expect(
      [root!, ...root!.getChildMeshes()].filter((entry) => entry.isVisible),
    ).toEqual([]);
  });

  it("does not show a cube for camera, audio, particle, or empty Play slots", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "perspective" },
    });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 2,
      meshAssetGuid: null,
      meshKind: "audio",
    });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 3,
      meshAssetGuid: null,
      meshKind: "particle",
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 4,
      actors: [1, 2, 3, 8].map((slotId) => ({
        slotId,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      })),
    });
    for (const slotId of [1, 2, 3, 8]) {
      const mesh = binding.meshes.get(slotId);
      expect(mesh, `slot ${slotId}`).toBeDefined();
      expect(
        [mesh!, ...mesh!.getChildMeshes()].filter((entry) => entry.isVisible),
        `slot ${slotId} visible meshes`,
      ).toEqual([]);
    }
  });

  it("steals activeCamera only when assignMesh marks the Default Camera", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "perspective" },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 1,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(scene.activeCamera).toBe(binding.cameras.get(1));
  });

  it("snaps the Play camera to the pixel grid when pixelPerfect is on", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.pixelPerfect = true;
    binding.pixelsPerUnit = 100;
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "orthographic" },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 1,
          position: { x: 0.014, y: 0.026, z: -8 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    const camera = binding.cameras.get(1) as { position: { x: number; y: number } };
    expect(camera.position.x).toBeCloseTo(0.01, 6);
    expect(camera.position.y).toBeCloseTo(0.03, 6);
  });

  it("snaps a pixel-matched camera's view edges onto the pixel grid of an odd-sized output", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.pixelPerfect = true;
    binding.pixelsPerUnit = 100;
    // 855 x 361 design pixels at one texel per pixel: half a pixel would sit on the centre without the edge snap.
    setScenePixelMatchedLens(scene, { design: { width: 640, height: 360 }, pixelsPerUnit: 100, output: { width: 855, height: 361 } });
    applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind: "camera",
      camera: { projectionMode: "orthographic", orthographicSize: 1.8 },
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1, tickIndex: 1, actorCount: 1,
      actors: [{ slotId: 1, position: { x: 0.014, y: 0.026, z: -8 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 }],
    });
    const camera = binding.cameras.get(1)!;
    // Left and bottom edges land on whole hundredths: 0.015 - 4.275 = -4.26 and 0.025 - 1.805 = -1.78.
    expect(camera.position.x).toBeCloseTo(0.015, 9);
    expect(camera.position.y).toBeCloseTo(0.025, 9);
    expect(camera.position.x + camera.orthoLeft!).toBeCloseTo(-4.26, 9);
  });

  it("offsets tilemap parallax from the same snapshot's snapped camera", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.pixelPerfect = true;
    binding.pixelsPerUnit = 100;
    const map = setTile({ ...createDefaultTilemapPayload(), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 1 }] }, "layer-1", 0, 0, 1);
    // Parallax 0 is screen-locked: the layer offset equals the camera position.
    binding.tilemaps = new Map([["map", { ...map, layers: map.layers.map((layer) => ({ ...layer, parallax: { x: 0, y: 0 } })) }]]);
    binding.tilesets = new Map([["atlas", normalizeTilesetPayload({})]]);
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshAssetGuid: "map", meshKind: "tilemap" });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 2,
      meshAssetGuid: null,
      meshKind: "camera",
      camera: { projectionMode: "orthographic" },
    });
    const pose = (slotId: number, x: number, y: number) => ({
      slotId, flags: 1, position: { x, y, z: -8 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
    });
    // The tilemap slot precedes the camera slot that moves in this snapshot.
    applySnapshotToScene(scene, binding, {
      frameId: 1, tickIndex: 1, actorCount: 2, actors: [pose(1, 0, 0), pose(2, 3.014, 1.026)],
    });
    const chunk = binding.meshes.get(1)!.getChildMeshes()[0]!;
    expect(chunk.position.x).toBeCloseTo(3.01, 6);
    expect(chunk.position.y).toBeCloseTo(1.03, 6);
  });

  describe("light and camera poses", () => {
    const pose = (slotId: number, x: number, y = 0, z = 0, yaw = 0) => ({
      slotId, flags: 1, position: { x, y, z }, scale: { x: 1, y: 1, z: 1 },
      rotation: yaw ? { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) } : { x: 0, y: 0, z: 0, w: 1 },
    });
    const frame = (...actors: ReturnType<typeof pose>[]) => ({ frameId: 1, tickIndex: 1, actorCount: actors.length, actors });

    it("rewrites a light or camera only when its own pose changes, including a rebuilt light", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      const lightCommand: AssignMeshCommand = { type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "light:directional",
        light: { color: [1, 1, 1], intensity: 1, enabled: true } };
      applyAssignMesh(scene, binding, lightCommand);
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind: "camera",
        camera: { projectionMode: "perspective" } });
      const light = binding.lights.get(0) as DirectionalLight;
      const camera = binding.cameras.get(1) as UniversalCamera;
      const lightWrites = vi.spyOn(light.position, "set");
      const cameraWrites = vi.spyOn(camera.position, "set");

      applySnapshotToScene(scene, binding, frame(pose(0, 1, 2, 3, Math.PI / 2), pose(1, 4, 5, 6)));
      expect([lightWrites.mock.calls.length, cameraWrites.mock.calls.length]).toEqual([1, 1]);
      expect(light.position.asArray()).toEqual([1, 2, 3]);
      expect(Math.abs(light.direction.x)).toBeCloseTo(1);
      expect(light.direction.z).toBeCloseTo(0);
      expect(camera.position.asArray()).toEqual([4, 5, 6]);

      // Neither pose changed, so neither object is written again.
      applySnapshotToScene(scene, binding, frame(pose(0, 1, 2, 3, Math.PI / 2), pose(1, 4, 5, 6)));
      expect([lightWrites.mock.calls.length, cameraWrites.mock.calls.length]).toEqual([1, 1]);

      // Moving the light leaves the camera alone.
      applySnapshotToScene(scene, binding, frame(pose(0, 7, 2, 3, Math.PI / 2), pose(1, 4, 5, 6)));
      expect([lightWrites.mock.calls.length, cameraWrites.mock.calls.length]).toEqual([2, 1]);
      expect(light.position.x).toBe(7);

      // Rotating it alone is a change too.
      applySnapshotToScene(scene, binding, frame(pose(0, 7, 2, 3), pose(1, 4, 5, 6)));
      expect(lightWrites.mock.calls.length).toBe(3);
      expect(light.direction.z).toBeCloseTo(1);

      // The camera moves on its own row.
      applySnapshotToScene(scene, binding, frame(pose(0, 7, 2, 3), pose(1, 8, 5, 6)));
      expect([lightWrites.mock.calls.length, cameraWrites.mock.calls.length]).toEqual([3, 2]);
      expect(camera.position.x).toBe(8);

      // A rebuilt light starts from the origin and must reach the unchanged pose.
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "light:point" });
      const rebuilt = binding.lights.get(0) as PointLight;
      expect(rebuilt).not.toBe(light);
      applySnapshotToScene(scene, binding, frame(pose(0, 7, 2, 3), pose(1, 8, 5, 6)));
      expect(rebuilt.position.asArray()).toEqual([7, 2, 3]);
    });

    it("poses a light part under an origin root, and again once its slot is retired and reused", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      const lamp = (): AssignMeshCommand => ({ type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "light:point",
        light: { color: [1, 1, 1], intensity: 1, enabled: true },
        parts: [{ componentId: "lamp", meshKind: "light:point", meshAssetGuid: null, parentId: null,
          position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }] });
      const lightPosition = () => (binding.lights.get(0) as PointLight).position.asArray().map((value) => Number(value.toFixed(6)));
      applyAssignMesh(scene, binding, lamp());
      applySnapshotToScene(scene, binding, frame(pose(0, 2), pose(1, 0)));
      expect(lightPosition()).toEqual([2, 1, 0]);

      // Slot 0 leaves the snapshot, which retires it; a new lamp takes the slot.
      applySnapshotToScene(scene, binding, frame(pose(1, 0)));
      expect(binding.meshes.has(0)).toBe(false);
      applyAssignMesh(scene, binding, lamp());
      applySnapshotToScene(scene, binding, frame(pose(0, 5), pose(1, 0)));
      expect(lightPosition()).toEqual([5, 1, 0]);
    });

    it("poses a light or camera that no helper drives from its actor row", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "box" });
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind: "box" });
      const light = new PointLight("authoredLight:0", Vector3.Zero(), scene);
      const camera = new UniversalCamera("authoredCamera:1", Vector3.Zero(), scene);
      binding.lights.set(0, light);
      binding.cameras.set(1, camera);
      applySnapshotToScene(scene, binding, frame(pose(0, 4, 5, 6), pose(1, 7, 8, 9), pose(2, 0)));
      expect(light.position.asArray()).toEqual([4, 5, 6]);
      expect(camera.position.asArray()).toEqual([7, 8, 9]);
    });

    it("moves a camera whose component pose changes while its actor row stays put", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "camera", primaryComponentId: "cam",
        camera: { projectionMode: "perspective" } });
      applySnapshotToScene(scene, binding, frame(pose(0, 10)));
      const camera = binding.cameras.get(0) as UniversalCamera;
      expect(camera.position.x).toBeCloseTo(10);
      const writes = vi.spyOn(camera.position, "set");

      applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: 0,
        parts: [{ componentId: "cam", transform: { ...identityTransform(), position: { x: 2, y: 0, z: 0 } } }] });
      expect(camera.position.x).toBeCloseTo(12);
      expect(writes.mock.calls.length).toBe(1);

      applySnapshotToScene(scene, binding, frame(pose(0, 10)));
      expect(camera.position.x).toBeCloseTo(12);
      expect(writes.mock.calls.length).toBe(1);
    });

    it("restores the unsnapped camera pose when pixel snapping is switched off with the row unchanged", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      binding.pixelPerfect = true;
      binding.pixelsPerUnit = 100;
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind: "camera",
        camera: { projectionMode: "orthographic" } });
      const camera = binding.cameras.get(1) as UniversalCamera;

      for (let applied = 0; applied < 2; applied++) {
        applySnapshotToScene(scene, binding, frame(pose(1, 0.014, 0.026, -8)));
        expect(camera.position.x).toBeCloseTo(0.01, 6);
        expect(camera.position.y).toBeCloseTo(0.03, 6);
      }
      binding.pixelPerfect = false;
      applySnapshotToScene(scene, binding, frame(pose(1, 0.014, 0.026, -8)));
      expect(camera.position.x).toBeCloseTo(0.014, 6);
      expect(camera.position.y).toBeCloseTo(0.026, 6);
    });
  });

  /** Two camera slots posed in one snapshot, with Play's Layer Camera as the binding's fallback. */
  function twoCameraSlots() {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const layer = createWorldLayerCamera(scene);
    binding.layerCamera = layer.camera;
    for (const slotId of [1, 2]) {
      applyAssignMesh(scene, binding, {
        type: "assignMesh",
        slotId,
        meshAssetGuid: null,
        meshKind: "camera",
        camera: { projectionMode: "perspective" },
      });
    }
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 2,
      actors: [1, 2].map((slotId) => ({
        slotId,
        position: { x: slotId, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      })),
    });
    return { scene, binding, layer };
  }

  it("views through the Layer Camera until a camera slot is possessed, and again after Possess Camera with None", () => {
    const { scene, binding, layer } = twoCameraSlots();
    expect(scene.activeCamera).toBe(layer.camera);
    applyPossessCamera(scene, binding, 2);
    expect(scene.activeCamera?.name).toBe("authoredCamera:2");
    applyPossessCamera(scene, binding, null);
    expect(scene.activeCamera).toBe(layer.camera);
  });

  it("returns to the Layer Camera, not another camera slot, after a possessed camera despawns", () => {
    const { scene, binding, layer } = twoCameraSlots();
    const fallback = scene.getCameraByName("camera");
    applyPossessCamera(scene, binding, 2);
    expect(scene.activeCamera?.name).toBe("authoredCamera:2");

    applySnapshotToScene(scene, binding, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 1,
      actors: [
        {
          slotId: 1,
          position: { x: 1, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(scene.activeCamera).toBe(layer.camera);
    expect(scene.activeCamera).not.toBe(binding.cameras.get(1));
    expect(scene.activeCamera).not.toBe(fallback);
  });

  it("keeps a visible mesh for every actor slot in one snapshot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "box",
    });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "sphere",
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 2,
      actors: [
        {
          slotId: 0,
          position: { x: -3, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
        {
          slotId: 1,
          position: { x: 3, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });

    expect(binding.meshes.size).toBe(2);
    const first = binding.meshes.get(0);
    const second = binding.meshes.get(1);
    expect(first?.isVisible).toBe(true);
    expect(second?.isVisible).toBe(true);
    expect(first?.position.x).toBeCloseTo(-3);
    expect(second?.position.x).toBeCloseTo(3);
    expect(first).not.toBe(second);
  });

  it("owns a distinct frozen world matrix for every actor slot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "box",
    });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "sphere",
    });

    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 2,
      actors: [
        {
          slotId: 0,
          position: { x: -3, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
        {
          slotId: 1,
          position: { x: 4, y: -1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });

    const firstWorld = binding.meshes.get(0)!.getWorldMatrix();
    const secondWorld = binding.meshes.get(1)!.getWorldMatrix();
    expect(firstWorld).not.toBe(secondWorld);
    expect(firstWorld.getTranslation().asArray()).toEqual([-3, 1, 0]);
    expect(secondWorld.getTranslation().asArray()).toEqual([4, -1, 0]);
    expect(binding.meshes.get(0)!.isWorldMatrixFrozen).toBe(true);
    expect(binding.meshes.get(1)!.isWorldMatrixFrozen).toBe(true);
  });

  it("freezes a Play actor's world matrix from its first snapshot, before the view's cull has settled its mesh", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    // Play's Scene: Babylon marks every mesh it constructs always drawn, and the view's next cull clears the mark.
    scene.performancePriority = ScenePerformancePriority.Intermediate;
    installPlayViewCulling(scene);
    const binding = createSnapshotSceneBinding();
    for (const slotId of [0, 1]) applyAssignMesh(scene, binding, { type: "assignMesh", slotId, meshAssetGuid: null, meshKind: "box" });
    // The engine draws this one whatever the view on purpose (a particle emitter): it is never frozen.
    drawWhateverTheView(binding.meshes.get(1)!);
    const snapshot = (frameId: number, x: number) => ({
      frameId,
      tickIndex: frameId,
      actorCount: 2,
      actors: [0, 1].map((slotId) => ({
        slotId,
        position: { x, y: slotId, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      })),
    });
    applySnapshotToScene(scene, binding, snapshot(1, -3));
    const [actor, emitter] = [binding.meshes.get(0)!, binding.meshes.get(1)!];
    expect(actor.alwaysSelectAsActiveMesh).toBe(true);
    expect(actor.isWorldMatrixFrozen).toBe(true);
    expect(emitter.isWorldMatrixFrozen).toBe(false);
    expect(actor.getWorldMatrix().getTranslation().asArray()).toEqual([-3, 0, 0]);
    // A frozen actor still follows the next snapshot that moves it.
    applySnapshotToScene(scene, binding, snapshot(2, 5));
    expect(actor.isWorldMatrixFrozen).toBe(true);
    expect(actor.getWorldMatrix().getTranslation().asArray()).toEqual([5, 0, 0]);
    expect(emitter.getWorldMatrix().getTranslation().asArray()).toEqual([5, 1, 0]);
  });

  it("leaves an actor whose row is unchanged undirtied, and writes a changed, displaced, shown or rebuilt one", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const binding = createSnapshotSceneBinding();
    binding.meshKinds.set(0, "box");
    const row = {
      slotId: 0,
      position: { x: 2, y: 1, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: SNAPSHOT_FLAG_VISIBLE,
    };
    let frameId = 0;
    const apply = () => {
      frameId += 1;
      applySnapshotToScene(scene, binding, { frameId, tickIndex: frameId, actorCount: 1, actors: [row] });
    };
    apply();
    const mesh = binding.meshes.get(0)!;
    let recomputes = 0;
    mesh.onAfterWorldMatrixUpdateObservable.add(() => { recomputes += 1; });
    // The next tick's row is bit-identical: nothing marks the node for recomputation, before or at render.
    apply();
    mesh.computeWorldMatrix();
    expect(recomputes).toBe(0);
    expect(mesh.isWorldMatrixFrozen).toBe(true);

    // A scale-only change is written.
    row.scale.y = 2;
    apply();
    expect(recomputes).toBeGreaterThan(0);
    expect(mesh.getWorldMatrix().m[5]).toBe(2);

    // Something else moved the node between ticks: the unchanged row puts it back.
    mesh.position.x = 9;
    apply();
    expect(mesh.position.x).toBe(2);
    expect(mesh.getWorldMatrix().getTranslation().asArray()).toEqual([2, 1, 0]);

    // A visibility-only change applies, and leaves the pose alone.
    recomputes = 0;
    row.flags = 0;
    apply();
    mesh.computeWorldMatrix();
    expect(mesh.isVisible).toBe(false);
    expect(recomputes).toBe(0);
    row.flags = SNAPSHOT_FLAG_VISIBLE;
    apply();
    expect(mesh.isVisible).toBe(true);

    // The engine now draws the node whatever the view (a particle emitter): an unchanged row still lifts its freeze.
    drawWhateverTheView(mesh);
    apply();
    expect(mesh.isWorldMatrixFrozen).toBe(false);
    expect(mesh.getWorldMatrix().getTranslation().asArray()).toEqual([2, 1, 0]);

    // A slot rebound to a new node whose TRS already equals the row (a layer migration copies it) still takes its
    // first write: its world matrix is computed and frozen at once, not left at the origin until a later render.
    const layer = new Scene(engine);
    binding.sceneForSlot = () => layer;
    row.flags = SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY;
    apply();
    const rebuilt = binding.meshes.get(0)!;
    expect(rebuilt).not.toBe(mesh);
    expect(rebuilt.getScene()).toBe(layer);
    expect(rebuilt.isVisible).toBe(true);
    expect(rebuilt.isWorldMatrixFrozen).toBe(true);
    expect(rebuilt.getWorldMatrix().getTranslation().asArray()).toEqual([2, 1, 0]);
    expect(rebuilt.getWorldMatrix().m[5]).toBe(2);
    layer.dispose();
  });

  it("rebuilds a slot visual when assignMesh arrives after the first snapshot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const snapshot = {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 7,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    };
    applySnapshotToScene(scene, binding, snapshot);
    const placeholderVertices = binding.meshes.get(7)!.getTotalVertices();

    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 7,
      meshAssetGuid: null,
      meshKind: "sphere",
    });
    applySnapshotToScene(scene, binding, snapshot);

    const rebuilt = binding.meshes.get(7);
    expect(rebuilt?.isVisible).toBe(true);
    expect(rebuilt!.getTotalVertices()).not.toBe(placeholderVertices);
  });

  it("keeps assigned geometry hidden until the first snapshot supplies its TRS", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "box",
    });
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshAssetGuid: null,
      meshKind: "sphere",
    });
    const box = binding.meshes.get(0);
    const sphere = binding.meshes.get(1);
    expect.soft(box?.isVisible).toBe(false);
    expect.soft(sphere?.isVisible).toBe(false);
    expect(box!.getTotalVertices()).not.toBe(sphere!.getTotalVertices());
    expect(box!.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(0.2);
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 2,
      actors: [
        {
          slotId: 0,
          position: { x: -4, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 2, y: 2, z: 2 },
          flags: 1,
        },
        {
          slotId: 1,
          position: { x: 4, y: 2, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(box?.isVisible).toBe(true);
    expect(sphere?.isVisible).toBe(true);
    expect(box?.position.asArray()).toEqual([-4, 1, 0]);
    expect(sphere?.position.asArray()).toEqual([4, 2, 0]);
    // Another actor that takes over a despawned one's slot waits for a row of its own.
    despawnPlaySlot(binding, 0);
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, meshAssetGuid: null, meshKind: "sphere" });
    expect(binding.meshes.get(0)?.isVisible).toBe(false);
  });

  it("hides every drawn part of a hidden 2D Text or Model actor", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshKind: "2dtext",
      meshAssetGuid: null,
      text2d: parseText2DProperties({ text: "HI" }),
    });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: "model-1" });
    const snapshot = (flags: number) => ({
      frameId: 1, tickIndex: 1, actorCount: 2,
      actors: [1, 2].map((slotId) => ({
        slotId, flags, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
      })),
    });
    // Hidden before the model loads: glTF parts adopted afterwards stay hidden.
    applySnapshotToScene(scene, binding, snapshot(0));
    await binding.slotAnimLoads?.get(2);
    const glyphs = binding.meshes.get(1)!.getChildMeshes();
    const parts = visualMeshes(binding.meshes.get(2)!);
    expect(glyphs.length).toBeGreaterThan(0);
    expect(parts.length).toBeGreaterThan(0);
    const shown = () => [...glyphs, ...parts].filter((mesh) => mesh.isVisible).map((mesh) => mesh.name);
    expect(shown()).toEqual([]);
    applySnapshotToScene(scene, binding, snapshot(SNAPSHOT_FLAG_VISIBLE));
    expect(shown()).toHaveLength(glyphs.length + parts.length);
  });

  it("keeps a hidden actor's sun off while its next visual loads", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    const placed = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const sun = { ...placed, componentId: "sun", meshKind: "light:directional", light: { color: [1, 1, 1] as [number, number, number], intensity: 1, enabled: true } };
    const assign = (parts: NonNullable<AssignMeshCommand["parts"]>) => applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "light:directional", meshAssetGuid: null, light: sun.light, parts });
    const show = (visible: boolean) => applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 1, flags: visible ? SNAPSHOT_FLAG_VISIBLE : 0,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }] });
    const lit = () => scene.lights.filter((light) => light.name.startsWith(AUTHORED_LIGHT_PREFIX) && light.isEnabled()).length;
    assign([sun]);
    show(true);
    expect(lit()).toBe(1);
    assign([sun, { ...placed, componentId: "tower", meshKind: null, meshAssetGuid: "model-1" }]);
    show(false);
    expect(lit()).toBe(0);
    await binding.slotAnimLoads?.get(1);
    show(false);
    expect(lit()).toBe(0);
    show(true);
    expect(lit()).toBe(1);
  });

  it("keeps a hidden actor hidden when an assignment replaces its visual", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelBytes = new Map([["model-1", encodeTriangleGlb()]]);
    binding.modelSources = installModelSources(binding);
    const text = (value: string, size: number) => ({
      type: "assignMesh" as const,
      slotId: 1,
      meshKind: "2dtext",
      meshAssetGuid: null,
      text2d: parseText2DProperties({ text: value, size }),
    });
    applyAssignMesh(scene, binding, text("HI", 32));
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: null });
    const snapshot = (flags: number) => ({
      frameId: 1, tickIndex: 1, actorCount: 2,
      actors: [1, 2].map((slotId) => ({
        slotId, flags, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
      })),
    });
    applySnapshotToScene(scene, binding, snapshot(0));
    const [textRoot, boxRoot] = [binding.meshes.get(1), binding.meshes.get(2)];
    // A text's new size rebuilds its glyphs; a model assignment stages a new root.
    applyAssignMesh(scene, binding, text("HO", 48));
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 2, meshKind: "box", meshAssetGuid: "model-1" });
    await binding.slotAnimLoads?.get(2);
    expect(binding.meshes.get(1)).not.toBe(textRoot);
    expect(binding.meshes.get(2)).not.toBe(boxRoot);
    const glyphs = binding.meshes.get(1)!.getChildMeshes();
    const parts = visualMeshes(binding.meshes.get(2)!);
    expect(glyphs.length).toBeGreaterThan(0);
    expect(parts.length).toBeGreaterThan(0);
    const shown = () => [...glyphs, ...parts].filter((mesh) => mesh.isVisible).map((mesh) => mesh.name);
    expect(shown()).toEqual([]);
    applySnapshotToScene(scene, binding, snapshot(SNAPSHOT_FLAG_VISIBLE));
    expect(shown()).toHaveLength(glyphs.length + parts.length);
  });

  it("parents assignMesh parts under the snapshot-driven actor origin", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 0,
      meshAssetGuid: null,
      meshKind: "box",
      parts: [
        {
          componentId: "box",
          meshKind: "box",
          meshAssetGuid: null,
          parentId: null,
          position: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        {
          componentId: "sphere",
          meshKind: "sphere",
          meshAssetGuid: null,
          parentId: null,
          position: [2, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
      ],
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 0,
          position: { x: 5, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    const root = binding.meshes.get(0);
    expect(root?.name).toBe("actor-0");
    expect(root?.position.x).toBeCloseTo(5);
    const box = scene.getMeshByName("actor-0|box");
    const sphere = scene.getMeshByName("actor-0|sphere");
    expect(box?.parent).toBe(root);
    expect(sphere?.parent).toBe(root);
    expect(box?.position.x).toBeCloseTo(0);
    expect(sphere?.position.x).toBeCloseTo(2);
  });

  it("creates a visible unpickable skybox for meshKind skybox", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 3,
      meshAssetGuid: null,
      meshKind: "skybox",
      skybox: parseSkyboxProperties({ sky: "cubemap", size: 1000 }),
    });
    const mesh = scene.getMeshByName("actor-3") as Mesh | null;
    expect(mesh).not.toBeNull();
    expect(mesh!.isVisible).toBe(false);
    expect(mesh!.isPickable).toBe(false);
    expect(mesh!.infiniteDistance).toBe(false);
    expect(mesh!.ignoreCameraMaxZ).toBe(true);
    expect(mesh!.renderingGroupId).toBe(RENDERING_GROUP.background);
    expect(isPlayHelperMeshKind("skybox")).toBe(false);
    expect(isPlayHelperMeshKind("rigidbody")).toBe(true);
    binding.liveSlots.add(3);
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 3,
          position: { x: 7, y: 2, z: -3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    expect(mesh!.isVisible).toBe(true);
    expect(mesh!.isWorldMatrixFrozen).toBe(false);
    expect(mesh!.infiniteDistance).toBe(false);
    expect(mesh!.position.x).toBeCloseTo(7);
    expect(mesh!.position.y).toBeCloseTo(2);
    expect(mesh!.position.z).toBeCloseTo(-3);
  });

  it("keeps authored skybox size across a second assignMesh rebuild", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const command = {
      type: "assignMesh" as const,
      slotId: 5,
      meshAssetGuid: null,
      meshKind: "skybox" as const,
      skybox: parseSkyboxProperties({ sky: "cubemap", size: 250 }),
    };
    applyAssignMesh(scene, binding, command);
    applyAssignMesh(scene, binding, command);
    const rebuilt = scene.getMeshByName("actor-5") as Mesh;
    const extent = rebuilt.getBoundingInfo().boundingBox.extendSize.x;
    expect(extent).toBeCloseTo(125);
  });

  // The runtime sends a Text3D's Font as its asset guid; it must not load as a Model.
  it.each([null, "font-guid"])("creates a 3D Text mesh for meshKind text3d (font %s)", (fontAssetGuid) => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: fontAssetGuid,
      meshKind: "text3d",
      text3d: {
        text: "Hi",
        size: 1,
        color: [1, 0, 0],
        fontAssetGuid,
        alignment: "left",
      },
    });
    const mesh = scene.getMeshByName("actor-4") as Mesh | null;
    expect(mesh).not.toBeNull();
    expect((mesh!.metadata as { text3d?: boolean }).text3d).toBe(true);
    expect(isPlayHelperMeshKind("text3d")).toBe(false);
  });

  it("gives a one-visual actor's mesh the shadow participation its assignment resolves: an unlit 3D Text casts none", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const text3d = { text: "Hi", size: 1, color: [1, 1, 1] as [number, number, number], fontAssetGuid: null, alignment: "left" as const };
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 4, meshAssetGuid: null, meshKind: "text3d", text3d, castShadows: false, receiveShadows: true });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 5, meshAssetGuid: null, meshKind: "text3d", text3d, castShadows: true, receiveShadows: true });
    expect(["actor-4", "actor-5"].map((name) => authoredShadowParticipation(scene.getMeshByName(name)!).castShadows)).toEqual([false, true]);
  });

  it("hides a RigidBody Play helper instead of drawing a white cube", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "rigidbody",
    });
    const mesh = scene.getMeshByName("actor-4") as Mesh | null;
    expect(mesh).not.toBeNull();
    expect(mesh!.isVisible).toBe(false);
    expect(mesh!.isPickable).toBe(false);
    expect(
      (mesh!.metadata as { playHelperVisual?: boolean }).playHelperVisual,
    ).toBe(true);
  });

  it.each([
    { label: "box", shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } } },
    // Authored triangle meshes store vertex rows; the visual needs the packed form.
    {
      label: "authored triangle mesh",
      shape: { kind: "mesh", vertices: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, { x: 0, y: 0, z: 100 }], indices: [0, 1, 2] },
    },
  ])("draws Play collider dashes when meshKind encodes a $label collider shape", ({ shape }) => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 5,
      meshAssetGuid: null,
      meshKind: `collider:${JSON.stringify(shape)}`,
    });
    const mesh = scene.getMeshByName("actor-5") as Mesh | null;
    expect(mesh).not.toBeNull();
    expect(
      (mesh!.metadata as { editorColliderVisual?: boolean }).editorColliderVisual,
    ).toBe(true);
    expect(mesh!.getChildMeshes().length).toBeGreaterThan(0);
  });

  it("applies sprite sortingLayer and orderInLayer from assignMesh", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 2,
      meshAssetGuid: null,
      meshKind: "sprite",
      sortingLayer: "UI",
      orderInLayer: 3,
    });
    const mesh = binding.meshes.get(2);
    const expected = resolveSortingLayer(
      [...DEFAULT_SORTING_LAYERS],
      "UI",
      3,
    );
    expect(mesh?.renderingGroupId).toBe(expected.renderingGroupId);
    expect(mesh?.alphaIndex).toBe(expected.sortKey);
  });

  it.each([
    { meshKind: "2dtexture", via: "isOverlaySlot" },
    { meshKind: "2dtexture", via: "overlay flag" },
    { meshKind: "sprite", via: "overlay flag" },
    { meshKind: "box", via: "overlay flag" },
  ] as const)("does not create $meshKind snapshot meshes in the world scene when tagged by $via", ({ meshKind, via }) => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.meshKinds.set(4, meshKind);
    if (via === "isOverlaySlot") {
      binding.isOverlaySlot = () => true;
      binding.sceneForSlot = () => null;
    }
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 4,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: via === "isOverlaySlot" ? 1 : SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY,
        },
      ],
    });
    expect(binding.meshes.get(4)).toBeUndefined();
    expect(scene.getMeshByName("actor-4")).toBeNull();
  });
  it("creates overlay-flagged snapshot meshes on the overlay scene and migrates world leftovers", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const overlay = new Scene(engine);
    const binding = createSnapshotSceneBinding();
    binding.meshKinds.set(4, "2dtexture");
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 4,
      meshAssetGuid: null,
      meshKind: "2dtexture",
    });
    const worldCopy = scene.getMeshByName("actor-4")!;
    const sample = (flags: number) => ({ frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 4,
      position: { x: 2, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags }] });
    applySnapshotToScene(scene, binding, sample(SNAPSHOT_FLAG_VISIBLE));
    expect(worldCopy.isVisible).toBe(true);
    // Its layer is not live yet: the world copy stops drawing until migration.
    binding.sceneForSlot = () => null;
    applySnapshotToScene(scene, binding, sample(SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY));
    expect(worldCopy.isVisible).toBe(false);
    binding.sceneForSlot = () => overlay;
    applySnapshotToScene(scene, binding, sample(SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY));
    expect(overlay.getMeshByName("actor-4")).not.toBeNull();
    expect(scene.getMeshByName("actor-4")).toBeNull();
    expect(binding.meshes.get(4)?.position.x).toBeCloseTo(2);
    expect(binding.meshes.get(4)?.isVisible).toBe(true);
    overlay.dispose();
  });

  it("disposes leftover world actor meshes that are not in the snapshot binding", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const overlay = new Scene(engine);
    const stray = MeshBuilder.CreatePlane("actor-4", { size: 1 }, scene);
    stray.position.set(0, 0, 0);
    const binding = createSnapshotSceneBinding();
    binding.meshKinds.set(4, "box");
    binding.sceneForSlot = () => overlay;
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 4,
          position: { x: 2, y: 1, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY,
        },
      ],
    });
    expect(overlay.getMeshByName("actor-4")).not.toBeNull();
    expect(scene.getMeshByName("actor-4")).toBeNull();
    expect(stray.isDisposed()).toBe(true);
    overlay.dispose();
  });

  it("disposes world leftovers of every overlay slot in a snapshot but not names that merely share a prefix", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const overlay = new Scene(engine);
    const plane = (name: string) => MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    const leftovers = ["actor-1", "actor-1|part", "actor-3-blend"].map(plane);
    const bystanders = ["actor-13", "actor-30", "actor-1x"].map(plane);
    const binding = createSnapshotSceneBinding();
    for (const slotId of [1, 3, 12]) binding.meshKinds.set(slotId, "box");
    binding.sceneForSlot = () => overlay;
    const actor = (slotId: number, flags: number) => ({ slotId, flags, position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
    applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: 3, actors: [
      actor(1, SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY),
      actor(3, SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY),
      actor(12, SNAPSHOT_FLAG_VISIBLE),
    ] });
    expect(leftovers.every((mesh) => mesh.isDisposed())).toBe(true);
    expect(bystanders.every((mesh) => !mesh.isDisposed())).toBe(true);
    expect(binding.meshes.get(1)?.getScene()).toBe(overlay);
    expect(binding.meshes.get(3)?.getScene()).toBe(overlay);
    expect(binding.meshes.get(12)?.getScene()).toBe(scene);
    expect(binding.meshes.get(12)?.isDisposed()).toBe(false);
    overlay.dispose();
  });

  it("disposes a world leftover that appears after the last sweep, by a joining slot or a replaced world mesh", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const overlay = new Scene(engine);
    const plane = (name: string) => MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    const binding = createSnapshotSceneBinding();
    for (const slotId of [1, 2]) binding.meshKinds.set(slotId, "box");
    binding.sceneForSlot = () => overlay;
    const apply = (frameId: number, slotIds: number[]) => applySnapshotToScene(scene, binding, {
      frameId, tickIndex: frameId, actorCount: slotIds.length, actors: slotIds.map((slotId) => ({
        slotId, flags: SNAPSHOT_FLAG_VISIBLE | SNAPSHOT_FLAG_OVERLAY, position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } })) });
    const strayForSlot2 = plane("actor-2");
    const bystander = plane("bystander");
    apply(1, [1]);
    expect(strayForSlot2.isDisposed()).toBe(false);
    // Slot 2 joins with no world mesh added: its own visual is built on the overlay Scene.
    apply(2, [1, 2]);
    expect(strayForSlot2.isDisposed()).toBe(true);
    // A world mesh replaced by a leftover between snapshots keeps the world Scene's mesh count.
    const count = scene.meshes.length;
    bystander.dispose();
    const leftover = plane("actor-1|part");
    expect(scene.meshes.length).toBe(count);
    apply(3, [1, 2]);
    expect(leftover.isDisposed()).toBe(true);
    overlay.dispose();
  });

  it("keeps the world visual of a slot that leaves the overlay, while other overlay slots remain and once none do", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene, engine } = handle;
    const overlay = new Scene(engine);
    const binding = createSnapshotSceneBinding();
    for (const slotId of [1, 2]) binding.meshKinds.set(slotId, "box");
    binding.sceneForSlot = () => overlay;
    const apply = (frameId: number, overlaySlotIds: number[]) => applySnapshotToScene(scene, binding, {
      frameId, tickIndex: frameId, actorCount: 2, actors: [1, 2].map((slotId) => ({
        slotId, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
        flags: SNAPSHOT_FLAG_VISIBLE | (overlaySlotIds.includes(slotId) ? SNAPSHOT_FLAG_OVERLAY : 0) })) });
    apply(1, [1, 2]);
    expect(binding.meshes.get(1)!.getScene()).toBe(overlay);
    // Slot 1 returns to the world; its world visual is named like a leftover of the overlay slot it was.
    apply(2, [2]);
    const world1 = binding.meshes.get(1)!;
    expect(world1.getScene()).toBe(scene);
    expect(world1.isDisposed()).toBe(false);
    // A later pass with nothing moved keeps it too.
    apply(3, [2]);
    expect(world1.isDisposed()).toBe(false);
    apply(4, []);
    const world2 = binding.meshes.get(2)!;
    expect(world2.getScene()).toBe(scene);
    expect([world1, world2].map((mesh) => mesh.isDisposed())).toEqual([false, false]);
    expect(binding.meshes.get(1)).toBe(world1);
    overlay.dispose();
  });

  it("keeps a command-built visual alive when a stale snapshot omits its slot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const world = (slotIds: number[], frameId: number) => ({
      frameId,
      tickIndex: frameId,
      actorCount: slotIds.length,
      actors: slotIds.map((slotId) => ({
        slotId,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
        flags: 1,
      })),
    });
    applySnapshotToScene(scene, binding, world([0, 1], 1));
    // The world sceneRealized buffer predates the layer spawn, so slot 2's
    // assignMesh can land before that stale buffer is sampled.
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 2,
      meshAssetGuid: null,
      meshKind: "2dtexture",
    });
    const quad = binding.meshes.get(2);
    expect(quad).toBeDefined();
    applySnapshotToScene(scene, binding, world([0, 1], 1));
    expect(binding.meshes.get(2)).toBe(quad);
    expect(quad!.isDisposed()).toBe(false);
    expect(quad!.metadata?.playHelperVisual).toBeUndefined();
    expect(binding.meshKinds.get(2)).toBe("2dtexture");
    // A sample whose scene lookup throws for the slot has not applied it.
    binding.sceneForSlot = (slotId) => {
      if (slotId === 2) throw new Error("layer lookup failed");
      return null;
    };
    expect(() => applySnapshotToScene(scene, binding, world([0, 1, 2], 2))).toThrow("layer lookup failed");
    binding.sceneForSlot = undefined;
    applySnapshotToScene(scene, binding, world([0, 1], 2));
    expect(binding.meshes.get(2)).toBe(quad);
    expect(quad!.isDisposed()).toBe(false);
    // Once an applied snapshot has contained the slot, later absence retires.
    applySnapshotToScene(scene, binding, world([0, 1, 2], 2));
    expect(quad!.isVisible).toBe(true);
    applySnapshotToScene(scene, binding, world([0, 1], 3));
    expect(binding.meshes.get(2)).toBeUndefined();
    expect(quad!.isDisposed()).toBe(true);
    expect(binding.meshKinds.has(2)).toBe(false);
  });

  it("disposes a never-seen command-built visual on despawn without leaking seen state", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 5,
      meshAssetGuid: null,
      meshKind: "2dtexture",
    });
    const quad = binding.meshes.get(5);
    retirePlaySlot(binding, 5);
    expect(quad!.isDisposed()).toBe(true);
    expect(binding.meshes.get(5)).toBeUndefined();
    expect(binding.meshKinds.has(5)).toBe(false);
    // Despawn of a snapshot-seen slot clears its marker, so a reused slot id
    // cannot be retired by absence alone.
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 5,
      meshAssetGuid: null,
      meshKind: "2dtexture",
    });
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 5,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    retirePlaySlot(binding, 5);
    expect(binding.seenSlots.has(5)).toBe(false);
    applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 5,
      meshAssetGuid: null,
      meshKind: "box",
    });
    const box = binding.meshes.get(5);
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 0,
      actors: [],
    });
    expect(binding.meshes.get(5)).toBe(box);
    expect(box!.isDisposed()).toBe(false);
  });
});
