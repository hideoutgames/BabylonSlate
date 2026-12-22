import { afterEach, describe, expect, it, vi } from "vitest";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { instanceParameterOf } from "./instance-parameters";
import { compileMaterialPlan } from "./material-compiler";
import { createActor, createDefaultScene, createMeshComponent, type SerializedActor, type SerializedScene } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { EditorSceneSync } from "./editor-scene-sync";
import { sceneInstancePool, setSceneInstancing } from "./instance-pool";
import { collectNavBakeGeometry } from "./nav-bake-geometry";
import { pooledLeafOf } from "./pooled-visuals";
import { isEditorStaticMesh } from "./reflection-probes";

const handles: Array<ReturnType<typeof createTestEngine>> = [];
afterEach(() => { for (const { engine } of handles.splice(0)) engine.dispose(); });

/** An editor Scene whose primitives draw through its instance pool, resolving the Materials `library` builds. */
function pooledEditor(library: (scene: Scene) => Record<string, StandardMaterial> = () => ({})) {
  const handle = createTestEngine();
  handles.push(handle);
  handle.engine.getCaps().instancedArrays = true;
  setSceneInstancing(handle.scene, true);
  const materials = library(handle.scene);
  const sync = new EditorSceneSync(handle.scene, undefined, { resolveMaterial: (guid) => materials[guid] ?? null });
  return { sync, materials, pool: sceneInstancePool(handle.scene) };
}

const sceneWith = (actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene(), actors });

function crate(id: string, materialGuid?: string, x = 0): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, "box");
  if (materialGuid) mesh.properties.materialGuid = materialGuid;
  const actor = createActor(id, id, { components: [mesh] });
  actor.transform.position = [x, 0, 0];
  return actor;
}

/** The leaf an actor's primitive draws through. */
function leafOf(sync: EditorSceneSync, actorId: string): InstancedMesh {
  const leaf = pooledLeafOf(sync.meshForActor(actorId)!);
  if (!leaf) throw new Error(`${actorId} is not pooled`);
  return leaf;
}

describe("editor primitives drawn through the instance pool", () => {
  it("draws crates that share a Material in one group, and a tap on a crate's batch names its actor", () => {
    const { sync, pool } = pooledEditor();
    sync.apply(sceneWith([crate("a"), crate("b", undefined, 2), crate("c", undefined, 4)]));
    const leaves = ["a", "b", "c"].map((id) => leafOf(sync, id));
    expect(new Set(leaves.map((leaf) => leaf.sourceMesh)).size).toBe(1);
    expect(pool.diagnostics()).toMatchObject({ groups: 1, pooled: 3 });
    expect(leaves.map((leaf) => sync.actorForMesh(leaf.name))).toEqual(["a", "b", "c"]);
    expect(sync.visualMeshesForActor("b")).toEqual([leaves[1]]);
  });

  it("pools each primitive part of a multi-component actor, and a tap on any part names the actor", () => {
    const { sync, pool } = pooledEditor();
    const actor = createActor("pair", "Pair", { components: [createMeshComponent("left", "box"), createMeshComponent("right", "sphere")] });
    sync.apply(sceneWith([actor]));
    const drawn = sync.visualMeshesForActor("pair");
    expect(drawn.map((mesh) => mesh instanceof InstancedMesh)).toEqual([true, true]);
    expect(drawn.map((mesh) => sync.actorForMesh(mesh.name))).toEqual(["pair", "pair"]);
    expect(pool.diagnostics()).toMatchObject({ groups: 2, pooled: 2 });
    sync.apply(sceneWith([{ ...actor, visible: false }]));
    expect(drawn.map((mesh) => mesh.isVisible)).toEqual([false, false]);
  });

  it("hides and locks what draws: the crate's leaf", () => {
    const { sync } = pooledEditor();
    const actor = crate("a");
    sync.apply(sceneWith([actor]));
    expect([leafOf(sync, "a").isVisible, leafOf(sync, "a").isPickable]).toEqual([true, true]);
    sync.apply(sceneWith([{ ...actor, visible: false }]));
    expect(leafOf(sync, "a").isVisible).toBe(false);
    sync.apply(sceneWith([{ ...actor, visible: true, locked: true }]));
    expect([leafOf(sync, "a").isVisible, leafOf(sync, "a").isPickable]).toEqual([true, false]);
  });

  it("hides and locks a crate drawn by a mesh of its own, whichever way it loaded", () => {
    const { sync } = pooledEditor((scene) => {
      const glass = new StandardMaterial("glass", scene);
      glass.alpha = 0.5;
      return { glass };
    });
    const flags = () => ["loaded-off", "loaded-on"].map((id) => {
      const own = sync.meshForActor(id)!.getChildMeshes().find((mesh) => mesh.getTotalVertices() > 0)!;
      return [own instanceof InstancedMesh, own.isVisible, own.isPickable];
    });
    const crates = (first: Partial<SerializedActor>, second: Partial<SerializedActor>) =>
      sync.apply(sceneWith([{ ...crate("loaded-off", "glass"), ...first }, { ...crate("loaded-on", "glass", 2), ...second }]));
    crates({ visible: false, locked: true }, {});
    expect(flags()).toEqual([[false, false, false], [false, true, true]]);
    crates({}, { visible: false, locked: true });
    expect(flags()).toEqual([[false, true, true], [false, false, false]]);
    crates({}, {});
    expect(flags()).toEqual([[false, true, true], [false, true, true]]);
  });

  it("moves a crate to the group of its assigned Material and back when the assignment clears", () => {
    const { sync, pool, materials } = pooledEditor((scene) => ({ rock: new StandardMaterial("rock", scene) }));
    sync.apply(sceneWith([crate("a"), crate("b", "rock", 2)]));
    const [plain, rocky] = [leafOf(sync, "a"), leafOf(sync, "b")];
    expect(rocky.material).toBe(materials.rock);
    expect(rocky.sourceMesh).not.toBe(plain.sourceMesh);
    sync.apply(sceneWith([crate("a"), crate("b", undefined, 2)]));
    expect(leafOf(sync, "b")).toBe(rocky);
    expect(rocky.sourceMesh).toBe(plain.sourceMesh);
    expect(pool.diagnostics().pooled).toBe(2);
  });

  it("gives a crate with a Material no group draws a mesh of its own, which the construction Material restores", () => {
    const { sync, materials: { glass } } = pooledEditor((scene) => {
      const glass = new StandardMaterial("glass", scene);
      glass.alpha = 0.5;
      return { glass };
    });
    sync.apply(sceneWith([crate("a", "glass")]));
    const root = sync.meshForActor("a")!;
    expect(pooledLeafOf(root)).toBeUndefined();
    const own = root.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() > 0)!;
    expect(own.material).toBe(glass);
    expect(sync.actorForMesh(own.name)).toBe("a");
    sync.apply(sceneWith([crate("a")]));
    expect(own.material).not.toBe(glass);
  });

  it("lets a reflection probe capture a static crate through its leaf", () => {
    const { sync } = pooledEditor();
    sync.apply(sceneWith([crate("wall"), crate("mover", undefined, 2)]));
    const statics = new Set(["wall"]);
    expect([isEditorStaticMesh(leafOf(sync, "wall"), statics), isEditorStaticMesh(leafOf(sync, "mover"), statics)]).toEqual([true, false]);
  });

  it("draws a crate's saved per-instance Tint from its leaf, still in its group, and the Material's once cleared", () => {
    const handle = createTestEngine();
    handles.push(handle);
    handle.engine.getCaps().instancedArrays = true;
    setSceneInstancing(handle.scene, true);
    const doc = createDefaultMaterialDocument("tinted");
    const tint = doc.nodes.find((node) => node.id === "baseColor")!;
    tint.type = "param.color";
    tint.properties = { name: "Tint", value: [0.8, 0.8, 0.8, 1], perInstance: true };
    doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene: handle.scene, name: "tinted" });
    if (!compiled.ok) throw new Error("did not compile");
    const resolved: Array<string | undefined> = [];
    const sync = new EditorSceneSync(handle.scene, undefined, {
      resolveMaterial: (guid, options) => { resolved.push(options?.instanceKey); return guid === "tinted" ? compiled.material : null; },
      releaseMaterialInstance: () => {},
    });
    const red = crate("red", "tinted");
    red.components[0]!.materialInstance = { materialGuid: "tinted", parameters: { Tint: { kind: "color", value: [1, 0, 0, 1] } } };
    sync.apply(sceneWith([red, crate("plain", "tinted", 2)]));
    const attribute = instanceParameterOf(compiled.material, "Tint")!.attribute;
    const tintOf = (id: string) => leafOf(sync, id).instancedBuffers[attribute] as Color4;
    expect({
      shared: leafOf(sync, "red").sourceMesh === leafOf(sync, "plain").sourceMesh,
      privateMaterials: resolved.filter(Boolean).length,
      red: tintOf("red").equalsWithEpsilon(new Color4(1, 0, 0, 1).toLinearSpace()),
      plain: tintOf("plain").equalsWithEpsilon(new Color4(0.8, 0.8, 0.8, 1).toLinearSpace()),
    }).toEqual({ shared: true, privateMaterials: 0, red: true, plain: true });
    delete red.components[0]!.materialInstance;
    sync.apply(sceneWith([red, crate("plain", "tinted", 2)]));
    expect(tintOf("red").equalsWithEpsilon(new Color4(0.8, 0.8, 0.8, 1).toLinearSpace())).toBe(true);
  });

  it("draws a static model's leaf pooled with its slot, the actor's override and the slot again", async () => {
    const { sync, materials } = pooledEditor((scene) => ({ slot: new StandardMaterial("slot", scene), override: new StandardMaterial("override", scene) }));
    sync.setMeshAssets({
      modelBytes: new Map([["statue", encodeTriangleGlb()]]),
      modelPayloads: new Map([["statue", { skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true,
        materialSlots: [{ index: 0, name: "Stone", materialGuid: "slot" }] }]]),
    });
    const mesh = createMeshComponent("statue-mesh", "box");
    mesh.properties.assetGuid = "statue";
    const statue = () => sceneWith([createActor("statue", "Statue", { components: [mesh] })]);
    sync.apply(statue());
    const leaf = () => sync.meshForActor("statue")!.getChildMeshes(false).find((child) => child.getTotalVertices() > 0);
    await vi.waitFor(() => expect(leaf()).toBeInstanceOf(InstancedMesh));
    expect(leaf()!.material).toBe(materials.slot);
    mesh.properties.materialGuid = "override";
    sync.apply(statue());
    expect([leaf()!.material, leaf() instanceof InstancedMesh]).toEqual([materials.override, true]);
    mesh.properties.materialGuid = null;
    mesh.properties.materialSource = "model";
    sync.apply(statue());
    expect(leaf()!.material).toBe(materials.slot);
  });

  it("bakes a pooled crate's triangles into the nav mesh", () => {
    const { sync } = pooledEditor();
    const data = sceneWith([crate("a")]);
    sync.apply(data);
    const pooled = collectNavBakeGeometry(sync, data, "xz");
    const unpooled = (() => {
      const handle = createTestEngine();
      handles.push(handle);
      const plain = new EditorSceneSync(handle.scene);
      plain.apply(data);
      return collectNavBakeGeometry(plain, data, "xz");
    })();
    expect(pooled.indices.length).toBeGreaterThan(0);
    expect(pooled).toEqual(unpooled);
  });
});
