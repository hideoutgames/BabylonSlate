import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { Material } from "@babylonjs/core/Materials/material";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { installAssetBytes } from "@haptic/assets";
import { createActor, createMeshComponent, identitySerializedTransform, packFoliageTransforms, RENDER_QUALITY_PROFILES, type SerializedActor } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachFoliageLodSet, createFoliageMesh, foliagePreparation, updateFoliageDistances } from "./foliage-mesh";
import { encodeTranslatedTetrahedronGlb, encodeUvHierarchyGlb } from "./glb-test-fixtures";
import { INSTANCE_RANDOM, prepareInstanceParameters } from "./instance-parameters";
import { setSceneInstancing } from "./instance-pool";
import { compileMaterialPlan } from "./material-compiler";
import { loadModelContainer } from "./model-container";
import { poolModelLeaves } from "./pooled-model-leaves";
import { PortalTravelerCopies } from "./portal-traveler-copies";
import { updateSceneRenderingSettings } from "./render-settings";
import { createActorMesh } from "./scene-loader";
import { applyAssignMesh, createSnapshotSceneBinding } from "./snapshot-apply";
import { createTestEngine } from "./test-support/test-engine";

const disposers: (() => void)[] = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); vi.restoreAllMocks(); });
function host(pooled = true): Scene {
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  engine.getCaps().instancedArrays = true;
  setSceneInstancing(scene, pooled);
  return scene;
}

/** A Material whose Roughness is Per Instance Random, and whose Tint is a Color marked Per Instance. */
function varied(scene: Scene, { reads = true } = {}): NodeMaterial {
  const doc = createDefaultMaterialDocument("varied"), tint = doc.nodes.find((node) => node.id === "baseColor")!;
  tint.type = "param.color";
  tint.properties = { name: "Tint", value: [1, 0.5, 0.25, 1], perInstance: true };
  doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
  if (reads) for (const [id, pin] of [["one", "roughness"], ["two", "metallic"]] as const) {
    doc.nodes.push({ id, type: "input.perInstanceRandom", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: `${id}-read`, sourceNodeId: id, sourcePinId: "random", targetNodeId: "output", targetPinId: pin });
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "varied" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.material;
}
/** What `mesh` draws: itself, or what hangs under an empty root, or under one that is there to be tapped (`visibility` 0). */
const drawnBy = (mesh: Mesh): AbstractMesh[] => [mesh, ...mesh.getChildMeshes()].filter((each) => each.getTotalVertices() > 0 && each.visibility > 0);
const numberOf = (mesh: AbstractMesh) => mesh.instancedBuffers?.[INSTANCE_RANDOM.attribute] as number | undefined;
function ready(meshes: readonly AbstractMesh[], material: Material) {
  for (const mesh of meshes) prepareInstanceParameters(mesh, material);
}
const crate = (id: string, components = ["body"]): SerializedActor => createActor(id, id, { components: components.map((each) => createMeshComponent(each, "box")) });

/** The numbers of the boxes of `actors`, in order, as the editor draws them and as Play does. */
function numbers(actors: readonly SerializedActor[], where: "editor" | "Play", pooled = true): (number | undefined)[] {
  const scene = host(pooled), material = varied(scene), assets = { resolveMaterial: () => material };
  const withMaterial = actors.map((actor) => ({ ...actor, components: actor.components.map((component) => ({ ...component, properties: { ...component.properties, materialGuid: "varied" } })) }));
  if (where === "editor") return withMaterial.flatMap((actor) => {
    const drawn = drawnBy(createActorMesh(scene, actor, assets));
    ready(drawn, material);
    return drawn.map(numberOf);
  });
  const binding = Object.assign(createSnapshotSceneBinding(), { resolveMaterial: () => material });
  return withMaterial.flatMap((actor, index) => {
    // Slots are handed out as actors come, in another order than the editor's.
    const slotId = 90 - index, [first, ...more] = actor.components;
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId, actorGuid: actor.id, meshKind: "box", meshAssetGuid: null, materialAssetGuid: "varied", primaryComponentId: first!.id,
      ...(more.length ? { parts: actor.components.map(({ id }) => ({ componentId: id, meshKind: "box", meshAssetGuid: null, materialAssetGuid: "varied", ...identitySerializedTransform() })) } : {}) } as never);
    const drawn = drawnBy(binding.meshes.get(slotId)!);
    ready(drawn, material);
    return drawn.map(numberOf);
  });
}

describe("Per Instance Random", () => {
  it("is each component's own number, the same in the editor and in Play, in a group or alone", () => {
    const actors = [...Array.from({ length: 20 }, (_, index) => crate(`crate-${index}`)), crate("shelf", ["left", "right"])];
    const own = numbers(actors, "editor");
    expect(own).toHaveLength(22);
    for (const number of own) expect(number! >= 0 && number! < 1 && Math.fround(number!) === number, String(number)).toBe(true);
    expect(new Set(own).size).toBe(22);
    // Spread over the whole range, and not one after the other.
    for (const quarter of [0, 1, 2, 3]) expect(own.filter((number) => Math.floor(number! * 4) === quarter).length, String(quarter)).toBeGreaterThan(1);
    expect(numbers(actors, "Play")).toEqual(own);
    expect(numbers(actors, "editor", false)).toEqual(own);
    expect(numbers(actors, "Play", false)).toEqual(own);
  });

  it("is one number for all the parts of a model, which others that draw with them in a group do not share", async () => {
    const scene = host(), material = varied(scene), container = await loadModelContainer(scene, encodeUvHierarchyGlb({ separateMaterials: true }), "two-parts.glb");
    const roots = ["left", "right"].map((name) => {
      const root = new Mesh(name, scene);
      for (const node of container.instantiateModelsToScene((source) => source, false, { doNotInstantiate: true }).rootNodes) node.parent = root;
      for (const mesh of root.getChildMeshes()) mesh.material = material;
      return root;
    });
    const members = roots.map((root) => {
      const pooled = poolModelLeaves(root, container, { retain: () => () => {} });
      ready(pooled, material);
      return pooled;
    });
    const [left, right] = members.map((pooled) => pooled.map(numberOf));
    expect(left).toHaveLength(2);
    expect([new Set(left).size, new Set(right).size]).toEqual([1, 1]);
    expect(left![0]).not.toBe(right![0]);
  });

  it("is each plant's own number on every mesh of it, which it keeps when others go, and each plant has the Material's Per Instance values", async () => {
    const scene = host(), material = varied(scene);
    const assets = { modelSources: new Map([["bush", installAssetBytes(encodeUvHierarchyGlb({ separateMaterials: true }), "model/gltf-binary")]]), resolveMaterial: () => material };
    const grow = async (places: readonly number[]) => {
      const root = createFoliageMesh(scene, "stroke", { batches: [{ modelGuid: "bush", materialGuid: "varied", transforms: packFoliageTransforms(places.map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 10] }))) }] }, assets);
      await foliagePreparation(root);
      const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
      ready(cells, material);
      return cells;
    };
    const values = (cell: Mesh, kind: string) => [...cell.getVertexBuffer(kind)!.getFloatData(cell.thinInstanceCount)!];
    const [trunk, leaves] = await grow([0, 100, 200, 300]);
    const all = values(trunk!, INSTANCE_RANDOM.attribute);
    expect(new Set(all).size, JSON.stringify(all)).toBe(4);
    expect(values(leaves!, INSTANCE_RANDOM.attribute)).toEqual(all);
    const [thinned] = await grow([0, 200, 300]);
    expect(values(thinned!, INSTANCE_RANDOM.attribute)).toEqual([all[0], all[2], all[3]]);
    const tint = values(trunk!, "instanceParameterColor_a");
    expect(tint).toHaveLength(16);
    expect(tint.slice(12)).toEqual(tint.slice(0, 4));
    expect(tint[0]).toBeCloseTo(1, 5);
  });

  it("stays with a cell of plants that changes its level of detail, one it had before its Material was prepared or gets after", async () => {
    const scene = host(), material = varied(scene), camera = new FreeCamera("eye", new Vector3(0, 200, 0), scene);
    scene.activeCamera = camera;
    updateSceneRenderingSettings(scene, { quality: { ...RENDER_QUALITY_PROFILES.medium, geometry: { ...RENDER_QUALITY_PROFILES.medium.geometry, lodDistanceScale: 1, autoLod: true } } });
    const root = createFoliageMesh(scene, "stroke", { batches: [{ modelGuid: "tree", materialGuid: "varied", transforms: packFoliageTransforms([500, 10_000].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] }))) }] },
      { modelSources: new Map([["tree", installAssetBytes(encodeTranslatedTetrahedronGlb([0, 0, 0]), "model/gltf-binary")]]), resolveMaterial: () => material });
    await foliagePreparation(root);
    const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
    const levels = { levelsFor: () => [{ data: { coverage: 0.01, indices: new Uint16Array([0, 1, 2]), subMeshes: [{ materialIndex: 0, verticesStart: 0, verticesCount: 3, indexStart: 0, indexCount: 3 }], triangles: 1 } }], indexBytes: 6, dispose: () => {} };
    // The levels are made before anything asks for the numbers, which then belong to the level that draws.
    attachFoliageLodSet(scene, levels as never);
    ready(cells, material);
    const read = () => cells.map((cell) => [...cell.getVertexBuffer(INSTANCE_RANDOM.attribute)?.getFloatData(1) ?? []]);
    const before = read(), levelOf = () => cells.map((cell) => cell.geometry!.id.endsWith(":lod1"));
    expect(levelOf()).toEqual([false, true]);
    expect(before.map((numbers) => numbers.length)).toEqual([1, 1]);
    camera.position.x = 10_500;
    camera.computeWorldMatrix();
    updateFoliageDistances(scene, camera, true);
    expect(levelOf()).toEqual([true, false]);
    expect(read()).toEqual(before);
  });

  it("goes along with an actor to the far side of a Portal, and so do the values of its own", () => {
    const scene = host(), material = varied(scene), binding = Object.assign(createSnapshotSceneBinding(), { resolveMaterial: () => material });
    for (const slotId of [1, 2]) applyAssignMesh(scene, binding, { type: "assignMesh", slotId, actorGuid: `traveler-${slotId}`, meshKind: "box", meshAssetGuid: null, materialAssetGuid: "varied", primaryComponentId: "body" } as never);
    const originals = [1, 2].map((slotId) => drawnBy(binding.meshes.get(slotId)!)[0]!);
    ready(originals, material);
    const copies = new PortalTravelerCopies(scene, binding);
    copies.setTravelers([{ slotId: 1, slots: [1] }, { slotId: 2, slots: [2] }]);
    copies.update();
    const copied = scene.meshes.filter(({ name }) => name.startsWith("portalCopy:"));
    ready(copied, material);
    expect(copied.every((mesh) => mesh instanceof InstancedMesh)).toBe(true);
    expect(copied.map(numberOf)).toEqual(originals.map(numberOf));
    expect(new Set(copied.map(numberOf)).size).toBe(2);
  });

  it("costs a Material that does not read it nothing, and one that reads it twice a single attribute", () => {
    const scene = host(), attributes = (material: NodeMaterial) => material.getInputBlocks().filter(({ isAttribute, name }) => isAttribute && name.startsWith("instance")).map(({ name }) => name);
    expect(attributes(varied(scene, { reads: false }))).toEqual(["instanceParameterColor_a"]);
    expect(attributes(varied(scene))).toEqual(["instanceParameterColor_a", INSTANCE_RANDOM.attribute]);
  });
});
