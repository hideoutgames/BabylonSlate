import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createDefaultScene, PRIMITIVE_MESH_DIMENSIONS, quatRotateVector, type SerializedGraph } from "@haptic/core";
import { meshAffectsNavigation } from "@haptic/physics";
import { AssetRegistry, collectAssetDependencyMetadata, createRegistryAssetLoadingService, extractGltfPositions, type ImportResult, type IndexedAsset, type RegistryLoadedAsset } from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { createImportedMaterialDocument } from "@haptic/shader-graph";
import { MemoryStorageAdapter } from "@haptic/vfs";
import {
  applyKenneyMannequinEmptyScaffold,
  MANNEQUIN_ACTOR_ID,
  MANNEQUIN_CAPSULE_HALF_HEIGHT,
  MANNEQUIN_CAPSULE_RADIUS,
  MANNEQUIN_CLASS_ID,
  withStarterCamera,
  withStarterFloor,
} from "./scaffold-empty-3d";
import { syncSceneActorsFromPrefabs } from "./prefab-instance-sync";

function indexed(
  type: string,
  guid: string,
  payload: Record<string, unknown>,
): IndexedAsset {
  return {
    rootId: "project",
    path: `Mannequin/${guid}.hasset`,
    header: {
      guid,
      type,
      name: type,
      payload,
    },
  } as IndexedAsset;
}

describe("applyKenneyMannequinEmptyScaffold", () => {
  it("adds the Mannequin capsule facing the default camera and prepares its authored lit material dependencies", async () => {
    const created = [
      // The import binds the slot to its Material, unlit as in the file; the template makes that Material lit.
      indexed("Model", "model-1", {
        materialSlots: [{ index: 0, name: "texture-d", materialGuid: "material-1" }],
        skeletonGuid: "skel-1",
      }),
      indexed("Skeleton", "skel-1", {
        kind: "hierarchy",
        modelGuid: "model-1",
        bones: [{ name: "root", parent: null }],
      }),
      indexed("Animation", "idle-1", {
        clipName: "idle",
        modelGuid: "model-1",
        durationMs: 1000,
      }),
      indexed("Material", "material-1", createImportedMaterialDocument({ textureGuid: "texture-1", shadingModel: "unlit" }) as unknown as Record<string, unknown>),
      indexed("Texture", "texture-1", { width: 1, height: 1 }),
    ];
    const createAsset = vi.fn(
      async (_root: string, _path: string, result: ImportResult) => result,
    );
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("scaffold.hproject");
    for (const asset of created) {
      await storage.writeBinary(asset.path, await encodeHasset({
        header: {
          ...asset.header,
          version: 1, engineVersion: "test", mode: "thin",
          ...collectAssetDependencyMetadata(asset.header.type, asset.header.payload, {
            dependencies: asset.header.type === "Model" ? ["material-1", "idle-1", "skel-1"] : [],
          }),
        },
        chunks: [],
      }));
    }
    const registry = {
      importFile: vi.fn(async () => created),
      createAsset,
      storageFor: () => storage,
      blobsFor: () => ({}),
      reindexPath: vi.fn(),
    };

    const scene = await applyKenneyMannequinEmptyScaffold({
      registry: registry as never,
      scene: createDefaultScene(),
      mannequinBytes: new Uint8Array([1, 2, 3]),
      modelImportScale: 10,
    });
    expect(registry.importFile).toHaveBeenCalledWith(
      "project",
      "Mannequin",
      "mannequin.glb",
      expect.any(Uint8Array),
      { modelImportScale: 10 },
    );

    const actor = scene.actors.find((entry) => entry.id === MANNEQUIN_ACTOR_ID);
    expect(actor?.classId).toBe(MANNEQUIN_CLASS_ID);
    // The model's front (+Z) turns toward the default Camera.
    const [qx, qy, qz, qw] = actor!.transform.rotation;
    const front = quatRotateVector({ x: qx, y: qy, z: qz, w: qw }, { x: 0, y: 0, z: 1 });
    const camera = scene.actors.find((entry) => entry.id === scene.settings.defaultCameraActorId)!;
    const [cx, , cz] = camera.transform.position;
    expect(front.x * cx + front.z * cz).toBeGreaterThan(0);
    const actorBody = actor?.components.find(
      (component) => component.classId === "RigidBodyComponent",
    );
    const actorCollider = actor?.components.find(
      (component) => component.classId === "ColliderComponent",
    );
    expect(actorBody?.properties.motionType).toBe("kinematic");
    // The capsule grows with the Model's import scale (10 here), so it keeps fitting the imported mesh.
    expect(actorCollider?.properties.shape).toEqual(
      expect.objectContaining({ kind: "capsule", radius: 5, halfHeight: 8.5 }),
    );
    const actorY = actorCollider?.transform?.position[1];
    // The capsule stands on the feet (origin) instead of floating or sinking.
    expect(actorY).toBeCloseTo(13.5, 6);

    const classCall = createAsset.mock.calls.find(([, path]) =>
      String(path).includes("Mannequin.class"),
    );
    expect(classCall).toBeDefined();
    const graph = classCall![2]!.payload as unknown as SerializedGraph;
    const classBody = graph.components?.find(
      (component) => component.classId === "RigidBodyComponent",
    );
    const classCollider = graph.components?.find(
      (component) => component.classId === "ColliderComponent",
    );
    expect(classBody?.properties.motionType).toBe("kinematic");
    expect(classCollider?.properties.shape).toEqual(
      expect.objectContaining({ kind: "capsule" }),
    );
    expect(classCollider?.transform?.position[1]).toBe(actorY);
    // The open-time prefab sync finds the instance current, so a new project opens clean.
    expect(syncSceneActorsFromPrefabs(scene, { [MANNEQUIN_CLASS_ID]: graph.components! })).toBe(scene);

    const catalog = new AssetRegistry(storage);
    await catalog.mountRoot({ id: "project", kind: "project", pathPrefix: "" });
    const loading = createRegistryAssetLoadingService(catalog, { projectId: "scaffold" });
    const scope = loading.createScope("Mannequin actor");
    try {
      const model = await scope.acquire<RegistryLoadedAsset>("model-1");
      expect(model.document.payload.materialSlots).toEqual([
        { index: 0, name: "texture-d", materialGuid: "material-1" },
      ]);
      expect(loading.getLoadState("material-1")).toBe("ready");
      expect(loading.getLoadState("texture-1")).toBe("ready");
      expect((await catalog.readAssetDocument("material-1")).payload.shadingModel).toBe("pbr");
      // Included animation sources remain deferred when preparing only a model.
      expect(loading.getLoadState("idle-1")).toBe("unloaded");
    } finally {
      scope.dispose();
      loading.dispose();
    }
  });
});

describe("Basic 3D's floor and camera", () => {
  it("carries the ground to the horizon and leaves a NavMesh the 100 m floor alone", () => {
    const scene = withStarterFloor(createDefaultScene());
    const floor = scene.actors.find((actor) => actor.name === "Floor")!;
    /** Each Mesh's width and top in world units, and whether a NavMesh bakes it. */
    const boxes = floor.components.map((component) => {
      const { position, scale } = component.transform!, { size } = PRIMITIVE_MESH_DIMENSIONS;
      return {
        width: size * scale[0] * floor.transform.scale[0],
        top: floor.transform.position[1] + floor.transform.scale[1] * (position[1] + (size * scale[1]) / 2),
        baked: meshAffectsNavigation(floor, component),
      };
    });
    expect(boxes.map(({ baked }) => baked)).toEqual([true, false]);
    expect(boxes[0]!.width).toBeCloseTo(10_000, 6);
    expect(boxes[0]!.top).toBeCloseTo(0, 6);
    // Its edges lie half a kilometre away, 10 cm under the floor: a smaller gap is lost in a software renderer's depth.
    expect(boxes[1]!.width).toBeCloseTo(100_000, 6);
    expect(boxes[1]!.top).toBeCloseTo(-10, 6);
  });

  it("frames the Mannequin: the camera looks through its capsule from within ten metres", () => {
    const scene = withStarterCamera(createDefaultScene());
    const { position, rotation: [x, y, z, w] } = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!.transform;
    const forward = quatRotateVector({ x, y, z, w }, { x: 0, y: 0, z: 1 });
    // Where the line of sight passes nearest the capsule's axis, which stands on the origin.
    const along = -(position[0] * forward.x + position[2] * forward.z) / (forward.x ** 2 + forward.z ** 2);
    expect(along).toBeGreaterThan(0);
    expect(along).toBeLessThan(1000);
    expect(Math.hypot(position[0] + forward.x * along, position[2] + forward.z * along)).toBeLessThan(MANNEQUIN_CAPSULE_RADIUS * 100);
    const height = position[1] + forward.y * along;
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThan(2 * (MANNEQUIN_CAPSULE_RADIUS + MANNEQUIN_CAPSULE_HALF_HEIGHT) * 100);
  });
});

describe("Mannequin capsule", () => {
  it("fits the shipped Kenney Mannequin: feet on the origin, head at the capsule top, body inside the radius", () => {
    const glb = readFileSync(new URL("../../../../engine-content/kenney-assets/Mannequin/mannequin.glb", import.meta.url));
    const rest = extractGltfPositions(new Uint8Array(glb));
    const heights = rest.map((point) => point.y);
    const capsuleTop = 2 * (MANNEQUIN_CAPSULE_RADIUS + MANNEQUIN_CAPSULE_HALF_HEIGHT);
    expect(Math.min(...heights)).toBeCloseTo(0, 3);
    expect(capsuleTop).toBeCloseTo(Math.max(...heights), 3);
    // Torso, head and legs (everything inside the shoulders) are narrower than the capsule's diameter.
    const trunk = rest.filter((point) => Math.abs(point.x) <= 0.4 + 1e-3);
    expect(Math.max(...trunk.map((point) => Math.max(Math.abs(point.x), Math.abs(point.z))))).toBeLessThanOrEqual(MANNEQUIN_CAPSULE_RADIUS);
  });
});
