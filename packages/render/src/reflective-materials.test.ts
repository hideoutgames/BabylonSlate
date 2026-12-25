import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { DEFAULT_RENDER_EFFECTS } from "@haptic/core";
import {
  createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialDocument,
} from "@haptic/shader-graph";
import { engineDefaultMaterialDocument } from "./default-material";
import { compileMaterialPlan, copyCompiledMaterial } from "./material-compiler";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { couldReflect, mayReflectNow, noteReflectiveMaterial, planCouldReflect, REFLECTIVE_RELEASE_MS } from "./reflective-materials";

type Wire = { type: string; properties?: Record<string, unknown> };

/** A Surface document with literals on its output and nodes wired to its pins. */
function surface(literals: Record<string, number>, wires: Record<string, Wire> = {}, edit?: (doc: MaterialDocument) => void): MaterialDocument {
  const doc = createDefaultMaterialDocument("surface");
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  doc.edges = doc.edges.filter((edge) => !(edge.targetNodeId === output.id && edge.targetPinId in { ...literals, ...wires }));
  for (const [pin, value] of Object.entries(literals)) output.properties[materialPinDefaultPropertyKey(pin)] = [value];
  for (const [pin, { type, properties = {} }] of Object.entries(wires)) {
    doc.nodes.push({ id: `${pin}-source`, type, position: { x: 0, y: 0 }, properties });
    doc.edges.push({ id: `${pin}-edge`, sourceNodeId: `${pin}-source`, sourcePinId: "out", targetNodeId: output.id, targetPinId: pin });
  }
  edit?.(doc);
  return doc;
}

function planOf(doc: MaterialDocument) {
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.message).join("; "));
  return lowered.plan;
}

/** An imported glTF Material's Metallic: its factor times its texture's channel (a parameter stands in for it). */
const importedMetallic = (factor: number) => surface({}, {}, (doc) => {
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  doc.nodes.push(
    { id: "factor", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [factor] } },
    { id: "map", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Map", value: [1] } },
    { id: "product", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
  );
  doc.edges.push(
    { id: "a", sourceNodeId: "factor", sourcePinId: "out", targetNodeId: "product", targetPinId: "a" },
    { id: "b", sourceNodeId: "map", sourcePinId: "out", targetNodeId: "product", targetPinId: "b" },
    { id: "out", sourceNodeId: "product", sourcePinId: "out", targetNodeId: output.id, targetPinId: "metallic" },
  );
});

describe("which plans could reflect", () => {
  it.each<[string, MaterialDocument, boolean]>([
    ["a new surface Material", createDefaultMaterialDocument("new"), false],
    ["the engine's default", engineDefaultMaterialDocument(), false],
    ["a metal", surface({ metallic: 1 }), true],
    ["a faint metal", surface({ metallic: 0.1 }), true],
    ["the default Specular", surface({ specular: 0.5 }), false],
    ["a low Specular", surface({ specular: 0.2 }), false],
    ["a high Specular", surface({ specular: 0.8 }), true],
    // What a script, an override or an instance may raise counts, whatever it holds now.
    ["a Metallic parameter at 0", surface({}, { metallic: { type: "param.float", properties: { name: "Metallic", value: [0] } } }), true],
    ["a Specular parameter at 0.5", surface({}, { specular: { type: "param.float", properties: { name: "Specular", value: [0.5] } } }), true],
    ["a per-instance Metallic", surface({}, { metallic: { type: "param.float", properties: { name: "Metallic", value: [0], perInstance: true } } }), true],
    // A constant node is compiled in: only an edit changes it, and an edit compiles a new plan.
    ["a Metallic constant node of 0", surface({}, { metallic: { type: "const.float", properties: { value: [0] } } }), false],
    ["a Metallic constant node of 1", surface({}, { metallic: { type: "const.float", properties: { value: [1] } } }), true],
    ["a Specular constant node of 0.255", surface({}, { specular: { type: "const.float", properties: { value: [0.255] } } }), false],
    ["an imported non-metal with a metalness map", importedMetallic(0), false],
    ["an imported metal with a metalness map", importedMetallic(1), true],
    ["an unlit metal", surface({ metallic: 1 }, {}, (doc) => { doc.shadingModel = "unlit"; }), false],
  ])("%s: %s", (_name, doc, expected) => {
    expect(planCouldReflect(planOf(doc))).toBe(expected);
  });

  it("asks only Materials the geometry pass draws", () => {
    expect(planCouldReflect(planOf(createDefaultMaterialDocument("particle", "particle")))).toBe(false);
    expect(planCouldReflect(planOf(createDefaultMaterialDocument("decal", "decal")))).toBe(false);
  });
});

describe("a Scene's reflective Materials", () => {
  let engine: NullEngine, scene: Scene;
  const planned = () => sceneRenderingSettings(scene).effectsPlan?.reflections != null;
  beforeEach(() => {
    vi.useFakeTimers();
    engine = new NullEngine();
    scene = new Scene(engine);
    updateSceneRenderingSettings(scene, { effects: { ...DEFAULT_RENDER_EFFECTS, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true } } });
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  });
  const compile = (doc: MaterialDocument) => {
    const compiled = compileMaterialPlan(planOf(doc), { scene, name: "compiled" });
    if (!compiled.ok) throw new Error(compiled.diagnostics.map((row) => row.message).join("; "));
    return compiled.material;
  };

  it("plans reflections from the first Material compiled that could reflect until some time after the last is gone", () => {
    compile(surface({ metallic: 0 }));
    expect(planned()).toBe(false);
    const metal = compile(surface({ metallic: 1 }));
    expect(planned()).toBe(true);
    const parameter = compile(surface({}, { metallic: { type: "param.float", properties: { name: "Metallic", value: [0] } } }));
    metal.dispose();
    vi.advanceTimersByTime(REFLECTIVE_RELEASE_MS * 2);
    expect(planned()).toBe(true);
    parameter.dispose();
    vi.advanceTimersByTime(REFLECTIVE_RELEASE_MS - 1);
    expect(planned()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(planned()).toBe(false);
  });

  it("keeps the plan through a despawn and respawn of the one actor whose Material reflects", () => {
    const changes: string[] = [sceneRenderingSettings(scene).effectsKey];
    const note = () => { const key = sceneRenderingSettings(scene).effectsKey; if (changes.at(-1) !== key) changes.push(key); };
    for (let spawn = 0; spawn < 4; spawn++) {
      const metal = compile(surface({ metallic: 1 }));
      note();
      vi.advanceTimersByTime(REFLECTIVE_RELEASE_MS / 2);
      metal.dispose();
      vi.advanceTimersByTime(REFLECTIVE_RELEASE_MS / 2);
      note();
    }
    expect(changes).toHaveLength(2);
  });

  it("follows a plain Metallic parameter: it may reflect only while the parameter holds more than 0", () => {
    const compiled = (doc: MaterialDocument) => {
      const result = compileMaterialPlan(planOf(doc), { scene, name: "compiled" });
      if (!result.ok) throw new Error("It does not compile.");
      const mesh = MeshBuilder.CreateBox("box", {}, scene);
      mesh.material = result.material;
      return { result, mesh };
    };
    const metallic = (properties: Record<string, unknown>) =>
      ({ metallic: { type: "param.float", properties: { name: "Metallic", value: [0], ...properties } } });
    const { result, mesh } = compiled(surface({}, metallic({})));
    expect([couldReflect(mesh), mayReflectNow(mesh)]).toEqual([true, false]);
    result.setParameter("Metallic", { kind: "float", value: 0.3 });
    expect(mayReflectNow(mesh)).toBe(true);
    result.resetParameter("Metallic");
    expect(mayReflectNow(mesh)).toBe(false);
    // A copy of the Material holds a value of its own.
    const copy = copyCompiledMaterial(result, { name: "copy" })!;
    const other = MeshBuilder.CreateBox("other", {}, scene);
    other.material = copy.material;
    copy.setParameter("Metallic", { kind: "float", value: 1 });
    expect([mayReflectNow(mesh), mayReflectNow(other)]).toEqual([false, true]);
    // Each instance's own value, a high constant Specular, and a computed Metallic are not the parameter's to answer.
    expect(mayReflectNow(compiled(surface({}, metallic({ perInstance: true }))).mesh)).toBe(true);
    expect(mayReflectNow(compiled(surface({ specular: 0.9 }, metallic({}))).mesh)).toBe(true);
    expect(mayReflectNow(compiled(importedMetallic(1)).mesh)).toBe(true);
  });

  it("leaves no wait behind when the Scene goes", () => {
    const metal = new StandardMaterial("metal", scene);
    noteReflectiveMaterial(metal);
    const waits = vi.spyOn(globalThis, "setTimeout");
    metal.dispose();
    const wait = waits.mock.results[waits.mock.calls.findIndex(([, delay]) => delay === REFLECTIVE_RELEASE_MS)]!.value as unknown;
    const cleared = vi.spyOn(globalThis, "clearTimeout");
    scene.dispose();
    expect(cleared).toHaveBeenCalledWith(wait);
  });

  it("knows a mesh by any Material it draws with, and one without a Material as the default's", () => {
    const metal = new StandardMaterial("metal", scene), plain = new StandardMaterial("plain", scene);
    noteReflectiveMaterial(metal);
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    expect(couldReflect(mesh)).toBe(false);
    mesh.material = plain;
    expect(couldReflect(mesh)).toBe(false);
    const slots = new MultiMaterial("slots", scene);
    slots.subMaterials = [plain, null];
    mesh.material = slots;
    expect(couldReflect(mesh)).toBe(false);
    slots.subMaterials[1] = metal;
    expect(couldReflect(mesh)).toBe(true);
    const placed = MeshBuilder.CreateBox("source", {}, scene);
    placed.material = metal;
    expect(couldReflect(placed.createInstance("instance"))).toBe(true);
  });
});
