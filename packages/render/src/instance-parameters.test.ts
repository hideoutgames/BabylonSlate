import { afterEach, describe, expect, it, vi } from "vitest";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { installAssetBytes } from "@haptic/assets";
import { identitySerializedTransform, packFoliageTransforms } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { createFoliageMesh, foliagePreparation } from "./foliage-mesh";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { everyInstanceParameter, instanceParameterAttribute, instanceParameterOf, prepareInstanceParameters, setMeshInstanceParameters, shareThinInstanceValues } from "./instance-parameters";
import { sceneInstancePool, setSceneInstancing } from "./instance-pool";
import { acquireAuthoredMaterialVariant, compileMaterialPlan } from "./material-compiler";
import { PortalTravelerCopies } from "./portal-traveler-copies";
import { canCacheShadowMesh } from "./shadow-material-policy";
import { sharedVertexBuffer } from "./shared-vertex-buffer";
import { applyAssignMesh, createSnapshotSceneBinding } from "./snapshot-apply";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); });

/** A Material whose base colour is the Color parameter Tint, and whose Roughness is the Float parameter Grit. */
function tinted(tintPerInstance: boolean, gritPerInstance = false, into?: Scene, random = false) {
  const scene = into ?? (() => {
    const engine = new NullEngine();
    engine.getCaps().instancedArrays = true;
    const created = new Scene(engine);
    disposers.push(() => { created.dispose(); engine.dispose(); });
    return created;
  })();
  const doc = createDefaultMaterialDocument("tinted");
  const tint = doc.nodes.find((node) => node.id === "baseColor")!;
  tint.type = "param.color";
  tint.properties = { name: "Tint", value: [1, 0.5, 0.25, 1], perInstance: tintPerInstance };
  doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
  doc.nodes.push({ id: "grit", type: "param.float", position: { x: 0, y: 100 }, properties: { name: "Grit", value: [0.3], perInstance: gritPerInstance } });
  doc.edges.push({ id: "e-grit", sourceNodeId: "grit", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
  if (random) {
    doc.nodes.push({ id: "random", type: "input.perInstanceRandom", position: { x: 0, y: 200 }, properties: {} });
    doc.edges.push({ id: "e-random", sourceNodeId: "random", sourcePinId: "random", targetNodeId: "output", targetPinId: "metallic" });
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "tinted" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return { scene, compiled, material: compiled.material };
}

const linear = (r: number, g: number, b: number, a = 1) => new Color4(r, g, b, a).toLinearSpace();

describe("per-instance Material parameters", () => {
  it("reads a parameter marked Per Instance from an instanced attribute, the others from uniforms", () => {
    const { material } = tinted(true);
    const attributes = material.getInputBlocks().filter((block) => block.isAttribute).map((block) => block.name);
    const attribute = instanceParameterAttribute(0, "color");
    expect(attributes).toContain(attribute);
    expect(material.getInputBlocks().find((block) => block.name === attribute)?.isUniform).toBe(false);
    expect(instanceParameterOf(material, "Tint")).toEqual({ name: "Tint", attribute, kind: "color" });
    expect(instanceParameterOf(material, "Grit")).toBeUndefined();
    expect(tinted(false).material.getInputBlocks().some((block: InputBlock) => block.name.startsWith("instanceParameter"))).toBe(false);
  });

  it("names attributes with letters only, as Babylon strips digits, and by kind", () => {
    expect([0, 1, 25, 26, 27].map((index) => instanceParameterAttribute(index, "float"))).toEqual(
      ["instanceParameterFloat_a", "instanceParameterFloat_b", "instanceParameterFloat_z", "instanceParameterFloat_aa", "instanceParameterFloat_ab"]);
    expect(instanceParameterAttribute(0, "color")).toBe("instanceParameterColor_a");
  });

  it("keeps a Float and a Color apart on a mesh that draws one Material and then another", () => {
    const { scene, material } = tinted(true);
    // Each Material's first per-instance parameter: a Color in one, a Float in the other.
    const gritty = tinted(false, true, scene).material;
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = material;
    material.isReadyForSubMesh(box, box.subMeshes[0]!, true);
    box.material = gritty;
    gritty.isReadyForSubMesh(box, box.subMeshes[0]!, true);

    const [tint, grit] = [instanceParameterOf(material, "Tint")!.attribute, instanceParameterOf(gritty, "Grit")!.attribute];
    // A mesh registers an attribute's width once, so one name for both would keep the Color's four components.
    expect(grit).not.toBe(tint);
    expect(box.instancedBuffers[grit]).toBe(0.3);
    expect((box.instancedBuffers[tint] as Color4).equalsWithEpsilon(linear(1, 0.5, 0.25))).toBe(true);
  });

  it("registers the attribute on a mesh the Material draws, holding its value in linear space, and on a source's instances", () => {
    const { scene, material, compiled } = tinted(true, true);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = material;
    const copy = box.createInstance("copy");
    material.isReadyForSubMesh(box, box.subMeshes[0]!, true);
    const [tint, grit] = [instanceParameterOf(material, "Tint")!.attribute, instanceParameterOf(material, "Grit")!.attribute];
    expect((box.instancedBuffers[tint] as Color4).equalsWithEpsilon(linear(1, 0.5, 0.25))).toBe(true);
    expect([box.instancedBuffers[grit], copy.instancedBuffers[grit]]).toEqual([0.3, 0.3]);
    expect((copy.instancedBuffers[tint] as Color4).equalsWithEpsilon(linear(1, 0.5, 0.25))).toBe(true);
    const value = compiled.getParameter("Tint");
    expect(value?.kind === "color" && value.value.map((channel) => Math.round(channel * 1000) / 1000)).toEqual([1, 0.5, 0.25, 1]);
  });

  it("gives the Material's new value to every mesh holding its value, not to one carrying its own", () => {
    const { scene, material, compiled } = tinted(true);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = material;
    const [same, own] = [box.createInstance("same"), box.createInstance("own")];
    prepareInstanceParameters(box, material);
    const tint = instanceParameterOf(material, "Tint")!.attribute;
    setMeshInstanceParameters(own, material, new Map([["Tint", { kind: "color", value: [0, 1, 0, 1] }]]));
    expect(compiled.setParameter("Tint", { kind: "color", value: [0.2, 0.4, 0.6, 1] })).toBe(true);
    for (const holder of [box, same]) expect((holder.instancedBuffers[tint] as Color4).equalsWithEpsilon(linear(0.2, 0.4, 0.6))).toBe(true);
    expect((own.instancedBuffers[tint] as Color4).equalsWithEpsilon(linear(0, 1, 0))).toBe(true);
    expect(compiled.getParameter("Tint")).toEqual({ kind: "color", value: [0.2, 0.4, 0.6, 1] });
  });

  it("keeps a member's own value through a move to another group, and writes the next Material's over another's", () => {
    const { scene, material } = tinted(true);
    // Its first per-instance attribute is the Float Grit.
    const gritty = tinted(false, true, scene).material;
    const pool = sceneInstancePool(scene);
    const geometry = { key: "box", build: (_scene: Scene, name: string) => MeshBuilder.CreateBox(name, {}, scene) };
    const key = (drawn: typeof material, receiveShadows = true) => ({ geometry, material: drawn, receiveShadows, renderingGroupId: 1 });
    const [mine, plain] = [pool.join(key(material), "mine"), pool.join(key(material), "plain")];
    material.isReadyForSubMesh(mine.sourceMesh, mine.sourceMesh.subMeshes[0]!, true);
    const attribute = instanceParameterOf(material, "Tint")!.attribute;
    const grit = instanceParameterOf(gritty, "Grit")!.attribute;
    setMeshInstanceParameters(mine, material, new Map([["Tint", { kind: "color", value: [0, 1, 0, 1] }]]));
    // Another group of the same Material (a receive change), and one of the gritty Material, each prepared first.
    const unreceived = pool.join(key(material, false), "unreceived");
    material.isReadyForSubMesh(unreceived.sourceMesh, unreceived.sourceMesh.subMeshes[0]!, true);
    const rough = pool.join(key(gritty), "rough");
    gritty.isReadyForSubMesh(rough.sourceMesh, rough.sourceMesh.subMeshes[0]!, true);
    pool.rekey(mine, key(material, false));
    pool.rekey(plain, key(gritty));
    expect((mine.instancedBuffers[attribute] as Color4).equalsWithEpsilon(linear(0, 1, 0))).toBe(true);
    expect(plain.instancedBuffers[grit]).toBe(0.3);
  });

  it("keeps a member's own value on the mesh that replaces it when it leaves its group", () => {
    const { scene, material } = tinted(true);
    const pool = sceneInstancePool(scene);
    const geometry = { key: "box", build: (_scene: Scene, name: string) => MeshBuilder.CreateBox(name, {}, scene) };
    const member = pool.join({ geometry, material, receiveShadows: true, renderingGroupId: 1 }, "crate");
    material.isReadyForSubMesh(member.sourceMesh, member.sourceMesh.subMeshes[0]!, true);
    setMeshInstanceParameters(member, material, new Map([["Tint", { kind: "color", value: [0, 1, 0, 1] }]]));

    const own = pool.eject(member);
    material.isReadyForSubMesh(own, own.subMeshes[0]!, false);
    expect((own.instancedBuffers[instanceParameterOf(material, "Tint")!.attribute] as Color4).equalsWithEpsilon(linear(0, 1, 0))).toBe(true);
  });

  it("gives every plant of Foliage the Material's value, and its new one when that changes", async () => {
    const { scene, material, compiled } = tinted(true, true);
    const root = createFoliageMesh(scene, "stroke", { batches: [{ modelGuid: "bush", materialGuid: "tinted", transforms: packFoliageTransforms([0, 100, 200].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] }))) }] },
      { modelSources: new Map([["bush", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]), resolveMaterial: () => material });
    await foliagePreparation(root);
    const cell = root.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
    prepareInstanceParameters(cell, material);
    // What the plants are drawn from: the geometry's own buffers, which Babylon's instanced attributes are not.
    const drawn = (name: string) => [...cell.geometry!.getVertexBuffer(instanceParameterOf(material, name)!.attribute)!.getFloatData(3)!];
    const thrice = (color: Color4) => [0, 1, 2].flatMap(() => color.asArray().map(Math.fround));
    expect(drawn("Grit")).toEqual([0.3, 0.3, 0.3].map(Math.fround));
    expect(drawn("Tint")).toEqual(thrice(linear(1, 0.5, 0.25)));
    // A level of detail drawn before, from a geometry of its own, which comes back after the change.
    const far = new Geometry("far", scene), full = cell.geometry!;
    for (const buffer of Object.values(full.getVertexBuffers()!)) far.setVerticesBuffer(sharedVertexBuffer(buffer), 3);
    expect(compiled.setParameter("Tint", { kind: "color", value: [0.2, 0.4, 0.6, 1] })).toBe(true);
    expect(drawn("Tint")).toEqual(thrice(linear(0.2, 0.4, 0.6)));
    far.applyToMesh(cell);
    shareThinInstanceValues(cell);
    expect(cell.geometry).toBe(far);
    expect(far.getVertexBuffer(instanceParameterOf(material, "Tint")!.attribute)!.getWrapperBuffer()).toBe(full.getVertexBuffer(instanceParameterOf(material, "Tint")!.attribute)!.getWrapperBuffer());
  });

  it("writes the plants' values once, whichever of the Material and its shadow variant asks, and again only as one changes", async () => {
    const { scene, material, compiled } = tinted(true, true, undefined, true);
    const root = createFoliageMesh(scene, "stroke", { batches: [{ modelGuid: "bush", materialGuid: "tinted", transforms: packFoliageTransforms([0, 100, 200].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] }))) }] },
      { modelSources: new Map([["bush", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]), resolveMaterial: () => material });
    await foliagePreparation(root);
    const cell = root.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
    const engine = scene.getEngine(), made = vi.spyOn(engine, "createVertexBuffer"), rewritten = vi.spyOn(engine, "updateDynamicVertexBuffer"), madeUpdatable = vi.spyOn(engine, "createDynamicVertexBuffer");
    const writes = () => made.mock.calls.length + madeUpdatable.mock.calls.length + rewritten.mock.calls.length;
    const shadow = acquireAuthoredMaterialVariant(material, "captureDepth")!;
    const frame = () => { for (const drawn of [shadow.compiled.material, material]) prepareInstanceParameters(cell, drawn); };
    // Grit, Tint and each plant's own number were written as the plants were prepared for their first draw.
    frame(); frame();
    expect(writes()).toBe(0);
    compiled.setParameter("Tint", { kind: "color", value: [0.2, 0.4, 0.6, 1] });
    frame(); frame();
    expect(writes()).toBe(1);
    expect(compiled.setParameter("Tint", { kind: "color", value: [0.2, 0.4, 0.6, 1] })).toBe(true);
    frame();
    expect(writes()).toBe(1);
    // Buffers that never change in place: shadow maps and reflections that hold the plants are kept.
    expect(canCacheShadowMesh(cell)).toBe(true);
    await shadow.release();
  });

  it("writes a group's members once too while the Material and its shadow variant take turns", () => {
    const { scene, material, compiled } = tinted(true, true);
    const source = MeshBuilder.CreateBox("source", {}, scene), member = source.createInstance("member");
    const shadow = acquireAuthoredMaterialVariant(material, "captureDepth")!;
    prepareInstanceParameters(source, material);
    const attribute = instanceParameterOf(material, "Tint")!.attribute, held = member.instancedBuffers[attribute] as Color4;
    prepareInstanceParameters(source, shadow.compiled.material);
    prepareInstanceParameters(source, material);
    expect(member.instancedBuffers[attribute]).toBe(held);
    compiled.setParameter("Tint", { kind: "color", value: [0, 1, 0, 1] });
    prepareInstanceParameters(source, shadow.compiled.material);
    expect((member.instancedBuffers[attribute] as Color4).equalsWithEpsilon(linear(0, 1, 0))).toBe(true);
    void shadow.release();
  });

  it("keeps an actor's own value on its copy beyond a Portal, also one it takes or loses while it stands there", () => {
    const { scene, material } = tinted(true), binding = Object.assign(createSnapshotSceneBinding(), { resolveMaterial: () => material });
    setSceneInstancing(scene, true);
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, actorGuid: "traveler", meshKind: "box", meshAssetGuid: null, materialAssetGuid: "tinted", primaryComponentId: "body" } as never);
    const leaf = binding.meshes.get(1)!.getChildMeshes()[0]!, attribute = instanceParameterOf(material, "Tint")!.attribute;
    prepareInstanceParameters(leaf, material);
    setMeshInstanceParameters(leaf, material, new Map([["Tint", { kind: "color", value: [0, 1, 0, 1] }]]));
    const copies = new PortalTravelerCopies(scene, binding);
    copies.setTravelers([{ slotId: 1, slots: [1] }]);
    copies.update();
    const copy = scene.meshes.find(({ name }) => name.startsWith("portalCopy:"))!;
    const shown = () => (copy.instancedBuffers[attribute] as Color4).asArray().map((channel) => Math.round(channel * 1000) / 1000);
    const rounded = (color: Color4) => color.asArray().map((channel) => Math.round(channel * 1000) / 1000);
    expect(shown()).toEqual(rounded(linear(0, 1, 0)));
    setMeshInstanceParameters(leaf, material, new Map([["Tint", { kind: "color", value: [1, 0, 0, 1] }]]));
    copies.update();
    expect(shown()).toEqual(rounded(linear(1, 0, 0)));
    setMeshInstanceParameters(leaf, material);
    copies.update();
    expect(shown()).toEqual(rounded(linear(1, 0.5, 0.25)));
  });

  it("names per-instance parameters as such only when every one is", () => {
    const { material } = tinted(true);
    expect([everyInstanceParameter(material, ["Tint"]), everyInstanceParameter(material, ["Tint", "Grit"]), everyInstanceParameter(material, [])])
      .toEqual([true, false, false]);
  });

  it("refuses a value of the wrong kind for a per-instance parameter", () => {
    const { compiled } = tinted(true);
    expect(compiled.setParameter("Tint", { kind: "float", value: 1 })).toBe(false);
  });
});
