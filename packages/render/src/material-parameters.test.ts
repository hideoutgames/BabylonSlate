import { afterEach, describe, expect, it, vi } from "vitest";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import {
  createDefaultMaterialDocument,
  lowerMaterialDocument,
} from "@haptic/shader-graph";
import { compileMaterialPlan, MATERIAL_BLOCK_PREFIX } from "./material-compiler";
import { MaterialRecordReadBlock } from "./material-record";
import { nodeBlockName } from "./test-support/material-node-blocks";
import { materialParameterRevision } from "./material-parameters";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary } from "./material-library";
import * as snapshots from "./snapshot-apply";

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

function host() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  disposers.push(() => {
    scene.dispose();
    engine.dispose();
  });
  return scene;
}

function parameterDocument() {
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({
    id: "roughness",
    type: "param.float",
    position: { x: 0, y: 0 },
    properties: { name: "Roughness", value: [0.5] },
  });
  doc.edges.push({
    id: "roughness-out",
    sourceNodeId: "roughness",
    sourcePinId: "out",
    targetNodeId: "output",
    targetPinId: "roughness",
  });
  return doc;
}

/** The block of `parameterDocument`'s Roughness parameter. */
const ROUGHNESS = nodeBlockName(parameterDocument(), "roughness");

describe("material parameter bindings", () => {
  it("validates pending writes against authored parameter names and types", () => {
    const library = new MaterialLibrary();
    const doc = parameterDocument();
    expect(
      library.acceptsParameter(doc, "Roughness", {
        kind: "float",
        value: 0.8,
      }),
    ).toBe(true);
    expect(
      library.acceptsParameter(doc, "Roughness", {
        kind: "color",
        value: [1, 0, 0, 1],
      }),
    ).toBe(false);
    expect(
      library.acceptsParameter(doc, "Roughness", {
        kind: "float",
        value: Infinity,
      }),
    ).toBe(false);
    expect(
      library.acceptsParameter(doc, "Missing", { kind: "float", value: 0.8 }),
    ).toBe(false);
  });
  it("recompiles saved values for the same asset and draws the checkerboard on invalid edits", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const doc = parameterDocument();
    const before = library.resolve(scene, "mat", doc)!;
    const edited = parameterDocument();
    edited.nodes.find((node) => node.id === "roughness")!.properties.value = [
      0.8,
    ];
    const after = library.resolve(scene, "mat", edited)!;
    expect(after).not.toBe(before);
    expect(after.getBlockByName(ROUGHNESS)).toMatchObject({ value: 0.8 });
    const invalid = { ...edited, nodes: [] };
    expect(isMaterialFallback(library.resolve(scene, "mat", invalid))).toBe(true);
  });
  it("keeps RGBA color values mutable while exposing RGB to the surface shader", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes[0] = {
      ...doc.nodes[0]!,
      type: "param.color",
      properties: { name: "Tint", value: [1, 0, 0, 0.4] },
    };
    doc.edges[0]!.sourcePinId = "rgb";
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("Invalid fixture");
    const compiled = compileMaterialPlan(lowered.plan, {
      scene,
      name: "color",
    });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    const lighting = compiled.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as import("./haptic-lighting-block").HapticLightingBlock;
    expect(lighting.baseColor.connectedPoint?.ownerBlock.getClassName()).toBe(
      "VectorSplitterBlock",
    );
    expect(
      compiled.setParameter("Tint", {
        kind: "color",
        value: [0.1, 0.2, 0.3, 0.6],
      }),
    ).toBe(true);
    const input = compiled.material.getBlockByName(nodeBlockName(doc, "baseColor")) as InputBlock;
    expect(input.value.asArray()).toEqual([0.1, 0.2, 0.3, 0.6]);
    const value = compiled.getParameter("Tint");
    expect(value).toEqual({ kind: "color", value: [0.1, 0.2, 0.3, 0.6] });
    if (value?.kind === "color") value.value[0] = 9;
    expect(compiled.getParameter("Tint")).toEqual({ kind: "color", value: [0.1, 0.2, 0.3, 0.6] });
    expect(compiled.resetParameter("Tint")).toBe(true);
    expect(input.value.asArray()).toEqual([1, 0, 0, 0.4]);
  });
  it("updates a named float uniform and rejects missing names and mismatched types", () => {
    const scene = host();
    const lowered = lowerMaterialDocument(parameterDocument());
    if (!lowered.ok) throw new Error("Invalid fixture");
    const compiled = compileMaterialPlan(lowered.plan, {
      scene,
      name: "parameters",
    });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    expect(
      compiled.setParameter("Roughness", { kind: "float", value: 0.8 }),
    ).toBe(true);
    const input = compiled.material.getBlockByName(ROUGHNESS) as InputBlock;
    expect(input.value).toBe(0.8);
    expect(
      compiled.setParameter("Missing", { kind: "float", value: 0.1 }),
    ).toBe(false);
    expect(
      compiled.setParameter("Roughness", {
        kind: "texture",
        textureAssetGuid: null,
      }),
    ).toBe(false);
    expect(
      compiled.setParameter("Roughness", { kind: "float", value: NaN }),
    ).toBe(false);
    expect(input.value).toBe(0.8);
    compiled.dispose();
    expect(compiled.getParameter("Roughness")).toBeNull();
    expect(compiled.resetParameter("Roughness")).toBe(false);
    expect(
      compiled.setParameter("Roughness", { kind: "float", value: 0.1 }),
    ).toBe(false);
  });

  it("makes the next bind upload a changed value without marking any submesh dirty", () => {
    const scene = host();
    const lowered = lowerMaterialDocument(parameterDocument());
    if (!lowered.ok) throw new Error("Invalid fixture");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "parameters" });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    // `markDirty` walks every mesh of the Scene; a script may write a parameter every tick.
    const walked = vi.spyOn(compiled.material, "markDirty");
    const forgotten = vi.spyOn(scene, "resetCachedMaterial");
    const revision = materialParameterRevision(compiled.material)!;

    expect(compiled.setParameter("Roughness", { kind: "float", value: 0.8 })).toBe(true);

    expect(walked).not.toHaveBeenCalled();
    expect(forgotten).toHaveBeenCalledTimes(1);
    expect(materialParameterRevision(compiled.material)).toBe(revision + 1);
    // Writing the value it already has changes nothing.
    expect(compiled.setParameter("Roughness", { kind: "float", value: 0.8 })).toBe(true);
    expect(forgotten).toHaveBeenCalledTimes(1);
  });

  it("binds Vector2 and Vector3 parameters as linear vector uniforms", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "glow", type: "param.vec3", position: { x: 0, y: 0 }, properties: { name: "Glow", value: [0.1, 0.2, 0.3] } },
      { id: "tiling", type: "param.vec2", position: { x: 0, y: 0 }, properties: { name: "Tiling", value: [2, 4] } },
      { id: "length", type: "vector.length", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges.push(
      { id: "glow-out", sourceNodeId: "glow", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" },
      { id: "tiling-length", sourceNodeId: "tiling", sourcePinId: "out", targetNodeId: "length", targetPinId: "value" },
      { id: "length-out", sourceNodeId: "length", sourcePinId: "out", targetNodeId: "output", targetPinId: "metallic" },
    );
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("Invalid fixture");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "vectors" });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    expect(compiled.getParameter("Glow")).toEqual({ kind: "vec3", value: [0.1, 0.2, 0.3] });
    expect(compiled.getParameter("Tiling")).toEqual({ kind: "vec2", value: [2, 4] });
    expect(compiled.setParameter("Glow", { kind: "vec3", value: [1, 0.5, 0] })).toBe(true);
    expect(compiled.setParameter("Tiling", { kind: "vec2", value: [8, 1] })).toBe(true);
    const glow = compiled.material.getBlockByName(nodeBlockName(doc, "glow")) as InputBlock;
    const tiling = compiled.material.getBlockByName(nodeBlockName(doc, "tiling")) as InputBlock;
    expect(glow.value).toBeInstanceOf(Vector3);
    expect((glow.value as Vector3).asArray()).toEqual([1, 0.5, 0]);
    expect((tiling.value as Vector2).asArray()).toEqual([8, 1]);
    // Widths never mix, and a value outside its width is refused.
    expect(compiled.setParameter("Tiling", { kind: "vec3", value: [1, 1, 1] })).toBe(false);
    expect(compiled.setParameter("Glow", { kind: "vec3", value: [1, NaN, 0] })).toBe(false);
    expect(compiled.resetParameter("Glow")).toBe(true);
    expect(compiled.getParameter("Glow")).toEqual({ kind: "vec3", value: [0.1, 0.2, 0.3] });
  });

  it("binds a Vector4 parameter as four raw numbers, where a Color parameter's RGB goes to linear space", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "rect", type: "param.vec4", position: { x: 0, y: 0 }, properties: { name: "Rect", value: [0.5, 0.5, 0.5, 0.5] } },
      { id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [0.5, 0.5, 0.5, 0.5] } },
      { id: "sum", type: "math.add", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges.push(
      { id: "rect-sum", sourceNodeId: "rect", sourcePinId: "out", targetNodeId: "sum", targetPinId: "a" },
      { id: "tint-sum", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "sum", targetPinId: "b" },
      { id: "sum-out", sourceNodeId: "sum", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" },
    );
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "raw" });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    const rect = compiled.material.getBlockByName(nodeBlockName(doc, "rect")) as MaterialRecordReadBlock;
    const tint = compiled.material.getBlockByName(nodeBlockName(doc, "tint")) as MaterialRecordReadBlock;
    expect(rect).toBeInstanceOf(MaterialRecordReadBlock);
    expect(rect.value).toBeInstanceOf(Vector4);
    expect(rect.convertToLinearSpace).toBe(false);
    expect(tint.convertToLinearSpace).toBe(true);
    expect(compiled.getParameter("Rect")).toEqual({ kind: "vec4", value: [0.5, 0.5, 0.5, 0.5] });
    expect(compiled.setParameter("Rect", { kind: "vec4", value: [1, 2, 3, 4] })).toBe(true);
    expect((rect.value as Vector4).asArray()).toEqual([1, 2, 3, 4]);
    // A Vector4 and a Color never stand in for each other.
    expect(compiled.setParameter("Rect", { kind: "color", value: [1, 1, 1, 1] })).toBe(false);
    expect(compiled.setParameter("Tint", { kind: "vec4", value: [1, 1, 1, 1] })).toBe(false);
    expect(compiled.resetParameter("Rect")).toBe(true);
    expect(compiled.getParameter("Rect")).toEqual({ kind: "vec4", value: [0.5, 0.5, 0.5, 0.5] });
  });

  it("isolates parameter changes by material instance while preserving shared defaults", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const doc = parameterDocument();
    const shared = library.acquire(scene, "mat", doc);
    const first = library.acquire(scene, "mat", doc, { instanceKey: "1|body" });
    const second = library.acquire(scene, "mat", doc, {
      instanceKey: "2|body",
    });
    if (!shared.ok || !first.ok || !second.ok)
      throw new Error("Compile failed");
    expect(first.material).not.toBe(shared.material);
    expect(
      library.setParameter(
        scene,
        "mat",
        "Roughness",
        { kind: "float", value: 0.9 },
        { instanceKey: "1|body" },
      ),
    ).toBe(true);
    expect(
      (first.material.getBlockByName(ROUGHNESS) as InputBlock).value,
    ).toBe(0.9);
    expect(
      (second.material.getBlockByName(ROUGHNESS) as InputBlock).value,
    ).toBe(0.5);
    expect(
      (shared.material.getBlockByName(ROUGHNESS) as InputBlock).value,
    ).toBe(0.5);
    expect(library.getParameter(scene, "mat", "Roughness", { instanceKey: "1|body" })).toEqual({ kind: "float", value: 0.9 });
    expect(library.resetParameter(scene, "mat", "Roughness", { instanceKey: "1|body" })).toBe(true);
    expect((first.material.getBlockByName(ROUGHNESS) as InputBlock).value).toBe(0.5);
    expect(library.resetParameter(scene, "mat", "Missing", { instanceKey: "1|body" })).toBe(false);
    library.releaseInstance("1|body");
    expect(
      library.materialFor(scene, "mat", { instanceKey: "1|body" }),
    ).toBeNull();
    expect(library.materialFor(scene, "mat")).toBe(shared.material);
  });

  it("rebinds texture samples by parameter name without disposing cached textures", () => {
    const scene = host();
    const first = new Texture(null, scene);
    const second = new Texture(null, scene);
    const sibling = new ShaderMaterial("sibling", scene, "color", {});
    sibling.setTexture("shared", second);
    let borrowedDisposals = 0;
    first.onDisposeObservable.add(() => { borrowedDisposals++; });
    second.onDisposeObservable.add(() => { borrowedDisposals++; });
    const doc = parameterDocument();
    doc.nodes.push(
      {
        id: "texture",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "first" },
      },
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "texture-sample",
        sourceNodeId: "texture",
        sourcePinId: "out",
        targetNodeId: "sample",
        targetPinId: "texture",
      },
      {
        id: "sample-output",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("Invalid fixture");
    const compiled = compileMaterialPlan(lowered.plan, {
      scene,
      name: "textures",
      resolveTexture: (guid) =>
        guid === "first" ? first : guid === "second" ? second : null,
    });
    if (!compiled.ok) throw new Error("Compile failed");
    disposers.push(compiled.dispose);
    expect(
      compiled.setParameter("Albedo", {
        kind: "texture",
        textureAssetGuid: "second",
      }),
    ).toBe(true);
    const sample = compiled.material.getBlockByName(nodeBlockName(doc, "sample")) as TextureBlock;
    expect(sample.texture).toBe(second);
    expect(compiled.getParameter("Albedo")).toEqual({ kind: "texture", textureAssetGuid: "second" });
    expect(compiled.resetParameter("Albedo")).toBe(true);
    expect(sample.texture).toBe(first);
    expect(compiled.setParameter("Albedo", { kind: "texture", textureAssetGuid: "second" })).toBe(true);
    expect(
      compiled.setParameter("Albedo", {
        kind: "texture",
        textureAssetGuid: "missing",
      }),
    ).toBe(false);
    expect(sample.texture).toBe(second);
    expect(
      compiled.setParameter("Albedo", {
        kind: "texture",
        textureAssetGuid: null,
      }),
    ).toBe(true);
    // On WebGL a null TextureBlock skips binding and can leave the prior sampler active.
    let bound: Texture | null = second;
    sample.source.connectedPoint!.ownerBlock.bind({
      getEngine: () => scene.getEngine(),
      setFloat: () => undefined,
      setMatrix: () => undefined,
      setTexture: (_name: string, value: Texture) => {
        bound = value;
      },
    } as unknown as import("@babylonjs/core").Effect, compiled.material);
    expect(bound).not.toBe(second);
    expect(bound).not.toBeNull();
    expect(bound!.getSize()).toMatchObject({ width: 1, height: 1 });
    let emptyDisposals = 0;
    bound!.onDisposeObservable.add(() => { emptyDisposals++; });
    expect(() => compiled.dispose()).not.toThrow();
    compiled.dispose();
    expect(emptyDisposals).toBe(1);
    expect(borrowedDisposals).toBe(0);
    expect(sibling.hasTexture(second)).toBe(true);
  });
});

describe("runtime material parameters", () => {
  function setup() {
    const scene = host();
    const library = new MaterialLibrary();
    const binding = snapshots.createSnapshotSceneBinding();
    const doc = parameterDocument();
    binding.resolveMaterial = (guid, options) =>
      library.resolve(options?.scene ?? scene, guid, doc, options);
    binding.releaseMaterialInstance = (key) => library.releaseInstance(key);
    binding.validateMaterialParameter = (_guid, name, value) =>
      library.acceptsParameter(doc, name, value);
    binding.setMaterialInstanceParameter = (guid, options, name, value) =>
      library.setParameter(options.scene, guid, name, value, options);
    disposers.push(() => library.dispose());
    return { scene, binding, library };
  }

  it("replays values set before spawning and rebuilding a mesh without changing a sibling", () => {
    const { scene, binding } = setup();
    for (const slotId of [1, 2])
      snapshots.applyAssignMaterial(scene, binding, {
        type: "assignMaterial",
        slotId,
        materialAssetGuid: "mat",
      });
    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.7 },
    });
    for (const slotId of [1, 2]) {
      snapshots.applyAssignMesh(scene, binding, {
        type: "assignMesh",
        slotId,
        meshKind: "box",
        meshAssetGuid: null,
      });
    }
    const first = binding.meshes.get(1)!.material!;
    const second = binding.meshes.get(2)!.material!;
    expect(first).not.toBe(second);
    expect(
      (first as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS),
    ).toMatchObject({ value: 0.7 });
    expect(
      (second as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS),
    ).toMatchObject({ value: 0.5 });
    snapshots.applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshKind: "sphere",
      meshAssetGuid: null,
    });
    expect(binding.meshes.get(1)!.material).toBe(first);
    snapshots.retirePlaySlot(binding, 1);
    expect(binding.materialParameters.size).toBe(0);
  });

  it("sets a later value on the actor's own Material in place, without resolving or binding it again", () => {
    const { scene, binding, library } = setup();
    snapshots.applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 1, materialAssetGuid: "mat" });
    snapshots.applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: null });
    const write = (value: number) => snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter", slotId: 1, materialAssetGuid: "mat", parameterName: "Roughness", parameter: { kind: "float", value },
    });
    const roughness = () => (binding.meshes.get(1)!.material as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS);
    // The first write gives the actor a Material of its own.
    write(0.7);
    const own = binding.meshes.get(1)!.material!;
    expect(roughness()).toMatchObject({ value: 0.7 });
    const resolved = vi.spyOn(library, "resolve");

    // A script writing every tick: each later value lands on that Material directly.
    write(0.2);
    write(0.9);

    expect(resolved).not.toHaveBeenCalled();
    expect(binding.meshes.get(1)!.material).toBe(own);
    expect(roughness()).toMatchObject({ value: 0.9 });
    // The recorded value, which a rebuilt mesh replays, follows too.
    expect([...binding.materialParameters.values()].map((entry) => entry.values.get("Roughness"))).toEqual([{ kind: "float", value: 0.9 }]);
  });

  it("retires only the despawned slot's assignments and private instances, not a slot whose id starts the same", () => {
    const { scene, binding } = setup();
    for (const slotId of [1, 12])
      for (const componentId of ["body", "hat"]) {
        snapshots.applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId, componentId, materialAssetGuid: "mat" });
        snapshots.applySetMaterialParameter(binding, {
          type: "setMaterialParameter", slotId, componentId, materialAssetGuid: "mat",
          parameterName: "Roughness", parameter: { kind: "float", value: 0.2 },
        });
      }
    // Reassigning drops one private instance and re-adds the assignment under the same key.
    snapshots.applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 1, componentId: "body", materialAssetGuid: "other" });
    const released: string[] = [];
    const release = binding.releaseMaterialInstance!;
    binding.releaseMaterialInstance = (key, guid) => { released.push(key); release(key, guid); };

    snapshots.retirePlaySlot(binding, 1);
    expect(released).toEqual(["1|hat"]);
    expect([...binding.materialParameters.keys()]).toEqual(["12|body", "12|hat"]);
    expect([...binding.componentMaterialGuids.keys()]).toEqual(["12|body", "12|hat"]);
    // A slot reusing the id starts clean, then retires cleanly again.
    snapshots.applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 1, componentId: "hat", materialAssetGuid: "mat" });
    snapshots.retirePlaySlot(binding, 1);
    expect([...binding.componentMaterialGuids.keys()]).toEqual(["12|body", "12|hat"]);
    snapshots.retirePlaySlot(binding, 12);
    expect(binding.componentMaterialGuids.size).toBe(0);
    expect(binding.materialParameters.size).toBe(0);
  });

  it("targets imported descendants of one component and discards updates for replaced materials", () => {
    const { scene, binding, library } = setup();
    const root = new Mesh("actor-1", scene);
    const body = new Mesh("actor-1|body", scene);
    const imported = new Mesh("Imported Model Mesh", scene);
    const hat = new Mesh("actor-1|hat", scene);
    body.parent = root;
    imported.parent = body;
    hat.parent = root;
    binding.meshes.set(1, root);
    for (const componentId of ["body", "hat"])
      snapshots.applyAssignMaterial(scene, binding, {
        type: "assignMaterial",
        slotId: 1,
        componentId,
        materialAssetGuid: "mat",
      });
    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      componentId: "body",
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.2 },
    });
    expect(imported.material).toBe(body.material);
    expect(body.material).not.toBe(hat.material);
    snapshots.applyAssignMaterial(scene, binding, {
      type: "assignMaterial",
      slotId: 1,
      componentId: "body",
      materialAssetGuid: "replacement",
    });
    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      componentId: "body",
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.9 },
    });
    expect(binding.materialParameters.size).toBe(0);
    expect(
      library.materialFor(scene, "mat", { instanceKey: "1|body" }),
    ).toBeNull();
    expect(
      (body.material as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS),
    ).toMatchObject({ value: 0.5 });
  });

  it("re-resolves only the written component's meshes and leaves the rest as a whole-actor pass would", () => {
    const { scene, binding } = setup();
    const root = new Mesh("actor-1", scene);
    const body = new Mesh("actor-1|body", scene);
    const imported = new Mesh("Imported Model Mesh", scene);
    const hat = new Mesh("actor-1|hat", scene);
    const stray = new Mesh("Stray", scene);
    body.parent = root;
    imported.parent = body;
    hat.parent = root;
    stray.parent = root;
    binding.meshes.set(1, root);
    const assign = (componentId?: string) =>
      snapshots.applyAssignMaterial(scene, binding, {
        type: "assignMaterial",
        slotId: 1,
        materialAssetGuid: "mat",
        ...(componentId ? { componentId } : {}),
      });
    assign();
    assign("body");
    assign("hat");
    const meshes = [root, body, imported, hat, stray];
    const roughness = (mesh: Mesh) =>
      (mesh.material as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS);
    const resolved: Array<string | undefined> = [];
    const resolve = binding.resolveMaterial!;
    binding.resolveMaterial = (guid, options) => {
      resolved.push(options?.instanceKey);
      return resolve(guid, options);
    };

    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      componentId: "body",
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.2 },
    });

    // Only the body and its imported child resolve, both against the private instance, each after asking for the
    // shared Material, whose parameters say a value of Roughness needs a Material of its own (none is per-instance).
    expect(resolved).toEqual([undefined, "1|body", undefined, "1|body"]);
    expect(imported.material).toBe(body.material);
    expect(roughness(body)).toMatchObject({ value: 0.2 });
    for (const other of [root, hat, stray]) {
      expect(other.material).not.toBe(body.material);
      expect(roughness(other)).toMatchObject({ value: 0.5 });
    }

    // Re-applying the whole slot, as an unscoped write would, changes nothing.
    const scoped = meshes.map((mesh) => mesh.material);
    resolved.length = 0;
    snapshots.applyMaterialToActorMeshes(binding, 1, root);
    // One resolve per mesh, and the shared Material asked for first by the two with the body's values.
    expect(resolved).toHaveLength(meshes.length + 2);
    meshes.forEach((mesh, index) => expect(mesh.material).toBe(scoped[index]));
  });

  it("reaches every imported mesh of a single-component actor, including ones added after realization", () => {
    const { scene, binding } = setup();
    snapshots.applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshKind: "box",
      meshAssetGuid: null,
      primaryComponentId: "visual",
    });
    const root = binding.meshes.get(1)!;
    const hull = new Mesh("Hull", scene);
    const turret = new Mesh("Turret", scene);
    hull.parent = root;
    turret.parent = hull;
    snapshots.applyAssignMaterial(scene, binding, {
      type: "assignMaterial",
      slotId: 1,
      componentId: "visual",
      materialAssetGuid: "mat",
    });
    const late = new Mesh("LateWeapon", scene);
    late.parent = turret;

    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      componentId: "visual",
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.3 },
    });

    for (const mesh of [root, hull, turret, late]) {
      expect(mesh.material).toBe(root.material);
      expect(
        (mesh.material as import("@babylonjs/core").NodeMaterial).getBlockByName(ROUGHNESS),
      ).toMatchObject({ value: 0.3 });
    }
  });

  it("clears a private instance from the mesh when its material assignment is removed", () => {
    const { scene, binding } = setup();
    snapshots.applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshKind: "box",
      meshAssetGuid: null,
    });
    snapshots.applyAssignMaterial(scene, binding, {
      type: "assignMaterial",
      slotId: 1,
      materialAssetGuid: "mat",
    });
    snapshots.applySetMaterialParameter(binding, {
      type: "setMaterialParameter",
      slotId: 1,
      materialAssetGuid: "mat",
      parameterName: "Roughness",
      parameter: { kind: "float", value: 0.2 },
    });
    snapshots.applyAssignMaterial(scene, binding, {
      type: "assignMaterial",
      slotId: 1,
      materialAssetGuid: null,
    });
    expect(binding.meshes.get(1)!.material).toBeNull();
    expect(binding.materialParameters.size).toBe(0);
  });

  it("retains the last valid value after a rejected write and material recompilation", () => {
    const { scene, binding, library } = setup();
    snapshots.applyAssignMesh(scene, binding, {
      type: "assignMesh",
      slotId: 1,
      meshKind: "box",
      meshAssetGuid: null,
    });
    snapshots.applyAssignMaterial(scene, binding, {
      type: "assignMaterial",
      slotId: 1,
      materialAssetGuid: "mat",
    });
    const command = {
      type: "setMaterialParameter" as const,
      slotId: 1,
      materialAssetGuid: "mat",
      parameterName: "Roughness",
    };
    snapshots.applySetMaterialParameter(binding, {
      ...command,
      parameter: { kind: "float", value: 0.8 },
    });
    snapshots.applySetMaterialParameter(binding, {
      ...command,
      parameter: { kind: "color", value: [1, 0, 0, 1] },
    });
    library.invalidate();
    snapshots.applyMaterialToActorMeshes(binding, 1, binding.meshes.get(1)!);
    expect(
      (
        binding.meshes.get(1)!
          .material as import("@babylonjs/core").NodeMaterial
      ).getBlockByName(ROUGHNESS),
    ).toMatchObject({ value: 0.8 });
  });
});
