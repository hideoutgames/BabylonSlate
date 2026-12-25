import { afterEach, describe, expect, it, vi } from "vitest";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Logger } from "@babylonjs/core/Misc/logger";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { normalizeRenderingQuality } from "@haptic/core";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { sceneInstancePool, setSceneInstancing } from "./instance-pool";
import { actorMeshName } from "./picking";
import { setScenePrimitiveLods } from "./pooled-primitive-visual";
import { setSceneGpuDebug, updateSceneRenderingSettings } from "./render-settings";
import { onPooledLeafEjected, pooledLeafOf } from "./pooled-visuals";
import { sceneShadowController } from "./shadow-controller";
import * as snapshots from "./snapshot-apply";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

/** A Play binding whose Materials resolve to one StandardMaterial per guid and instance key, on a Scene with instancing. */
function setup({ instancing = true } = {}) {
  const engine = new NullEngine();
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  setSceneInstancing(scene, instancing);
  const binding = snapshots.createSnapshotSceneBinding();
  const materials = new Map<string, Material>();
  binding.resolveMaterial = (guid, options) => {
    const key = `${guid}|${options?.instanceKey ?? ""}`;
    let material = materials.get(key);
    if (!material) {
      const standard = new StandardMaterial(key, options?.scene ?? scene);
      if (guid === "glass") standard.alpha = 0.5;
      materials.set(key, (material = standard));
    }
    return material;
  };
  binding.validateMaterialParameter = () => true;
  const box = (slotId: number, extra: Partial<Parameters<typeof snapshots.applyAssignMesh>[2]> = {}) => {
    snapshots.applyAssignMesh(scene, binding, { type: "assignMesh", slotId, meshKind: "box", meshAssetGuid: null, ...extra });
    return binding.meshes.get(slotId)!;
  };
  const assign = (slotId: number, materialAssetGuid: string) =>
    snapshots.applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId, materialAssetGuid });
  return { scene, binding, box, assign, materials };
}

describe("a Play primitive drawn through the instance pool", () => {
  it("is drawn by its own mesh while instancing is off", () => {
    const { box } = setup({ instancing: false });
    const root = box(1);
    expect([root.getTotalVertices() > 0, pooledLeafOf(root)]).toEqual([true, undefined]);
  });

  it("keeps the slot root as a mesh without geometry, drawn by a pool member under it that picks as the actor", () => {
    const { scene, box } = setup();
    const [first, second] = [box(1), box(2)];
    const leaf = pooledLeafOf(first)!;
    expect({
      root: first.getTotalVertices(), leaf: leaf instanceof InstancedMesh, parent: leaf.parent === first, name: leaf.name,
      picked: actorMeshName(leaf), shared: leaf.sourceMesh === pooledLeafOf(second)!.sourceMesh,
    }).toEqual({ root: 0, leaf: true, parent: true, name: "actor-1:drawn", picked: "actor-1", shared: true });
    expect(sceneInstancePool(scene).diagnostics()).toMatchObject({ groups: 1, pooled: 2 });
  });

  it("moves to the group of the Material assigned to it, and of a private instance a parameter write makes", () => {
    const { box, assign, binding } = setup();
    const [first, second] = [box(1), box(2)];
    assign(1, "stone");
    const stone = pooledLeafOf(first)!;
    expect(stone.material?.name).toBe("stone|");
    expect(stone.sourceMesh).not.toBe(pooledLeafOf(second)!.sourceMesh);
    assign(2, "stone");
    expect(pooledLeafOf(second)!.sourceMesh).toBe(stone.sourceMesh);
    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter", slotId: 1, materialAssetGuid: "stone", parameterName: "Roughness", parameter: { kind: "float", value: 0.2 },
    });
    expect(pooledLeafOf(first)!.material?.name).toBe("stone|1|");
    expect(pooledLeafOf(first)!.sourceMesh).not.toBe(pooledLeafOf(second)!.sourceMesh);
    // The same node all along.
    expect(pooledLeafOf(first)).toBe(stone);
  });

  it("leaves the pool for a blended Material, drawing a mesh of its own in the leaf's place", () => {
    const { scene, box, assign } = setup();
    const root = box(1);
    const ejected: string[] = [];
    onPooledLeafEjected(scene, (mesh) => ejected.push(mesh.name));
    assign(1, "glass");
    const drawn = root.getChildMeshes().find((mesh) => mesh.name === "actor-1:drawn")!;
    expect({
      leaf: pooledLeafOf(root), own: drawn instanceof Mesh, vertices: drawn.getTotalVertices() > 0, material: drawn.material?.name, ejected,
      pooled: sceneInstancePool(scene).diagnostics().pooled,
    }).toEqual({ leaf: undefined, own: true, vertices: true, material: "glass|", ejected: ["actor-1"], pooled: 0 });
  });

  it("draws in the world rendering group and receives shadows as its participation says, through its group", () => {
    const { scene, box } = setup();
    const warn = vi.spyOn(Logger, "Warn");
    const root = box(1);
    const shadows = sceneShadowController(scene);
    shadows.setParticipation(root, { receiveShadows: false });
    shadows.sync();
    const leaf = pooledLeafOf(root)!;
    expect([leaf.renderingGroupId, leaf.receiveShadows, root.renderingGroupId]).toEqual([root.renderingGroupId, false, root.renderingGroupId]);
    shadows.setParticipation(root, { receiveShadows: true });
    shadows.sync();
    expect(leaf.receiveShadows).toBe(true);
    // Babylon warns when an instance's own setters are written.
    expect(warn).not.toHaveBeenCalled();
  });

  it("stays unpooled when the slot binds a deformer", () => {
    const { box, binding } = setup();
    binding.deformers.set(1, { actorId: "a", revision: 1, bindings: [] });
    expect(pooledLeafOf(box(1))).toBeUndefined();
    expect(pooledLeafOf(box(2))).toBeDefined();
  });

  it("sorts by an explicit layer or order in a group of its own, its leaf carrying the root's order", () => {
    const { scene, box } = setup();
    const plain = pooledLeafOf(box(1))!;
    const ordered = pooledLeafOf(box(2, { orderInLayer: 2 }))!;
    const sameOrder = pooledLeafOf(box(3, { orderInLayer: 2 }))!;
    const root = scene.getMeshByName("actor-2")!;
    expect({
      ownGroup: ordered.sourceMesh !== plain.sourceMesh, alphaIndex: ordered.alphaIndex === root.alphaIndex,
      sortingGroup: (ordered.metadata as { sortingGroupId?: string }).sortingGroupId === (root.metadata as { sortingGroupId?: string }).sortingGroupId,
      renderingGroup: ordered.renderingGroupId === root.renderingGroupId,
      // A sorting group is per actor, so even the same order sorts apart.
      apart: sameOrder.sourceMesh !== ordered.sourceMesh,
    }).toEqual({ ownGroup: true, alphaIndex: true, sortingGroup: true, renderingGroup: true, apart: true });
  });

  it("leaves its group when the slot's visual is disposed", () => {
    const { scene, box } = setup();
    const root = box(1);
    root.dispose();
    expect(sceneInstancePool(scene).diagnostics()).toMatchObject({ groups: 0, pooled: 0 });
  });
});

describe("a pooled primitive's levels of detail", () => {
  const viewed = (scene: Scene) => {
    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }) });
    return new FreeCamera("camera", new Vector3(0, 0, -200), scene);
  };
  const place = (root: Mesh, z: number) => {
    root.position.z = z;
    root.computeWorldMatrix(true);
    const leaf = pooledLeafOf(root)!;
    leaf.computeWorldMatrix(true);
    return leaf;
  };

  it("draws a near Sphere from its source and a far one from a simpler level, in every Material's group", async () => {
    const { scene, box, assign } = setup();
    setScenePrimitiveLods(scene, true);
    const camera = viewed(scene);
    const near = place(box(1, { meshKind: "sphere" }), 0);
    const far = place(box(2, { meshKind: "sphere" }), 20_000);
    const source = near.sourceMesh;
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    expect(scene.customLODSelector!(near, camera)).toBe(source);
    const drawn = scene.customLODSelector!(far, camera) as Mesh;
    expect(source.getLODLevels().map(({ mesh }) => mesh)).toContain(drawn);
    expect(drawn.getTotalIndices()).toBeLessThan(source.getTotalIndices() / 4);
    // The levels are index lists over the Sphere's own vertices.
    expect(drawn.getVertexBuffer("position")!.getWrapperBuffer()).toBe(source.getVertexBuffer("position")!.getWrapperBuffer());

    // `gpudebug sharedlevels off`: at full detail from where it stands, and back at its level.
    setSceneGpuDebug(scene, "sharedlevels", false);
    expect(scene.customLODSelector!(far, camera)).toBe(source);
    setSceneGpuDebug(scene, "sharedlevels", true);
    expect(scene.customLODSelector!(far, camera)).toBe(drawn);

    // A group made later has them from the start.
    assign(2, "stone");
    const stone = pooledLeafOf(scene.getMeshByName("actor-2")!)!;
    expect(stone.sourceMesh).not.toBe(source);
    expect((scene.customLODSelector!(stone, camera) as Mesh).getTotalIndices()).toBe(drawn.getTotalIndices());
  });

  it("leaves a Box, which is too light to simplify, and every primitive of a Scene that did not ask, at full detail", async () => {
    const asked = setup(), other = setup();
    setScenePrimitiveLods(asked.scene, true);
    const sphere = pooledLeafOf(asked.box(1, { meshKind: "sphere" }))!;
    const box = pooledLeafOf(asked.box(2))!;
    const plain = pooledLeafOf(other.box(1, { meshKind: "sphere" }))!;
    await vi.waitFor(() => expect(sphere.sourceMesh.hasLODLevels).toBe(true));
    expect([box.sourceMesh.hasLODLevels, plain.sourceMesh.hasLODLevels]).toEqual([false, false]);
  });

  it("never draws a level itself, only the members at it, whichever way a pass is rendered", async () => {
    // The break: a pass outside Babylon's intermediate rendering drew each level once more, at the world's origin.
    const { scene, box } = setup();
    setScenePrimitiveLods(scene, true);
    viewed(scene);
    const source = place(box(1, { meshKind: "sphere" }), 20_000).sourceMesh;
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const drawsItself = (mesh: Mesh) => [true, false].map((intermediate) => {
      (scene as unknown as { _intermediateRendering: boolean })._intermediateRendering = intermediate;
      return (mesh as unknown as { _getInstancesRenderList(subMesh: number): { renderSelf: boolean[] } })._getInstancesRenderList(0).renderSelf[0];
    });
    for (const mesh of [source, ...source.getLODLevels().map((level) => level.mesh!)]) expect(drawsItself(mesh)).toEqual([false, false]);
  });

  it("levels a light primitive once its group is busy enough to share them, and no other group of it", async () => {
    const { scene, box, assign } = setup();
    setScenePrimitiveLods(scene, true);
    const camera = viewed(scene);
    const first = box(1, { meshKind: "cylinder" });
    const quiet = box(2, { meshKind: "cylinder" });
    assign(2, "stone");
    const source = pooledLeafOf(first)!.sourceMesh;
    // 32,768 triangles between them, less one Cylinder's.
    const needed = Math.ceil(32_768 / (source.getTotalIndices() / 3));
    for (let slot = 0; slot < needed - 2; slot++) box(10 + slot, { meshKind: "cylinder" });
    expect(source.instances.length).toBe(needed - 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(source.hasLODLevels).toBe(false);
    box(9, { meshKind: "cylinder" });
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    const far = place(first, 20_000);
    expect((scene.customLODSelector!(far, camera) as Mesh).getTotalIndices()).toBeLessThan(source.getTotalIndices());
    expect(pooledLeafOf(quiet)!.sourceMesh.hasLODLevels).toBe(false);
  });

  it("gives a Sphere that leaves the pool the levels too", async () => {
    const { scene, box, assign } = setup();
    setScenePrimitiveLods(scene, true);
    const camera = viewed(scene);
    const root = box(1, { meshKind: "sphere" });
    const source = place(root, 20_000).sourceMesh;
    await vi.waitFor(() => expect(source.hasLODLevels).toBe(true));
    assign(1, "glass");
    const own = root.getChildMeshes(true).find((mesh): mesh is Mesh => mesh.getClassName() === "Mesh" && mesh.getTotalVertices() > 0)!;
    own.computeWorldMatrix(true);
    const drawn = scene.customLODSelector!(own, camera) as Mesh;
    expect(own.getLODLevels().map(({ mesh }) => mesh)).toContain(drawn);
    expect(drawn.material?.name).toContain("glass");
  });
});
