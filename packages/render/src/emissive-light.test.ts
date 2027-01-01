import { afterEach, describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, DEFAULT_MATERIAL_EMIT_LIGHT, lowerMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { allowEmissiveLight, emissiveLightPrepared, emissiveLightStats, followEmissiveLightQuality, prepareEmissiveLight } from "./emissive-light";
import { texturesPastEmissiveLight } from "./haptic-lighting-block";
import { sceneInstancePool } from "./instance-pool";
import { compileMaterialPlan } from "./material-compiler";
import { renderChangeJournalStats } from "./render-change-journal";
import { updateSceneRenderingSettings } from "./render-settings";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function world(mode: "follow" | "load" | null) {
  const engine = new NullEngine();
  // The one driver call of the volume a NullEngine lacks.
  engine.createRawTexture3D = (data, width, height, _depth, ...rest) => engine.createRawTexture(data, width, height, rest[0], rest[1], rest[2], rest[3]);
  engines.push(engine);
  const scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 0, -500), scene);
  if (mode) allowEmissiveLight(scene, mode);
  return scene;
}
/** A lit Material whose Glow parameter is its Emissive. */
function lamp(over: Partial<MaterialDocument["emitLight"] & object> = {}): MaterialDocument {
  const document = createDefaultMaterialDocument();
  const output = document.nodes.find(({ type }) => type === "output.surface")!.id;
  document.nodes.push({ id: "glow", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Glow", value: [1, 0.5, 0, 1] } });
  document.edges.push({ id: "glow", sourceNodeId: "glow", sourcePinId: "rgb", targetNodeId: output, targetPinId: "emissive" });
  return { ...document, emitLight: { ...DEFAULT_MATERIAL_EMIT_LIGHT, enabled: true, ...over } };
}
async function compile(scene: Scene, document: MaterialDocument, overlay = false) {
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error("Invalid fixture");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "material", ...(overlay ? { overlay } : {}) });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  expect(await compiled.ready).toEqual([]);
  return compiled;
}
/** The fragment program a mesh draws with `compiled`. */
function program(scene: Scene, compiled: Awaited<ReturnType<typeof compile>>): { source: string; defines: string } {
  const mesh = MeshBuilder.CreateBox("surface", {}, scene);
  mesh.material = compiled.material;
  compiled.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!, false);
  const { effect } = mesh.subMeshes[0]!;
  mesh.dispose();
  return { source: preprocessed(effect!.fragmentSourceCode, effect!.defines), defines: effect!.defines };
}
/** What of a program's text its driver compiles: each `#ifdef HAPTIC_EMISSIVE_LIGHT` block is taken or dropped as its defines say. */
const preprocessed = (source: string, defines: string) => source.replace(/nodeMaterial\d+/g, "nodeMaterial")
  .replace(/#ifdef HAPTIC_EMISSIVE_LIGHT\n([^]*?)#endif\n/g, defines.includes("#define HAPTIC_EMISSIVE_LIGHT\n") ? "$1" : "");
function box(scene: Scene, material: AbstractMesh["material"], x = 0): AbstractMesh {
  const mesh = MeshBuilder.CreateBox("box", { size: 50 }, scene);
  mesh.position.x = x;
  mesh.material = material;
  mesh.computeWorldMatrix(true);
  return mesh;
}
/** One frame's update, as a render runs it. */
const frame = (scene: Scene) => { scene.onBeforeRenderObservable.notifyObservers(scene); return emissiveLightStats(scene)!; };

describe("Emit Light in a Scene", () => {
  it("leaves every program, texture unit and frame as it was where no Material has it on", async () => {
    const plain = world(null), game = world("load");
    const before = program(plain, await compile(plain, createDefaultMaterialDocument()));
    await prepareEmissiveLight(game, false);
    const after = program(game, await compile(game, createDefaultMaterialDocument()));
    expect(after).toEqual(before);
    expect(after.source + after.defines).not.toMatch(/emissiveLight|hapticEmissive|EMISSIVE_LIGHT/i);
    expect([emissiveLightPrepared(game), emissiveLightStats(game), game.textures.length]).toEqual([false, null, plain.textures.length]);
    expect(renderChangeJournalStats(game)).toBeNull();
    expect(game.onBeforeRenderObservable.observers).toHaveLength(plain.onBeforeRenderObservable.observers.length);
  });

  it("has every lit Material of a prepared Scene read the volume, and no unlit one", async () => {
    const scene = world("load");
    await prepareEmissiveLight(scene, true);
    const lit = program(scene, await compile(scene, createDefaultMaterialDocument()));
    expect(lit.source).toContain("vec4 hapticEmissiveLight(vec3 P, vec3 N)");
    expect(lit.source).toContain("uniform highp sampler3D hapticEmissiveSampler;");
    const unlit = program(scene, await compile(scene, { ...createDefaultMaterialDocument(), shadingModel: "unlit" }));
    expect(unlit.source).not.toContain("hapticEmissiveSampler");
  });

  it("draws the light in CEL through its bands", async () => {
    const scene = world("load");
    updateSceneRenderingSettings(scene, { mode: "cel" } as never);
    await prepareEmissiveLight(scene, true);
    expect(program(scene, await compile(scene, createDefaultMaterialDocument())).source).toMatch(/hapticCelAdd\(result, hapticCelRadiance\(glow/);
  });

  it("switches a game only at a load, and the editor's view with the first such Material", async () => {
    const game = world("load"), editor = world("follow");
    await compile(game, lamp());
    await compile(editor, lamp());
    await prepareEmissiveLight(editor, false);
    expect([emissiveLightPrepared(game), emissiveLightPrepared(editor)]).toEqual([false, true]);
    await prepareEmissiveLight(game, false);
    expect(emissiveLightPrepared(game)).toBe(true);
  });

  it("gives each object that uses the Material a light where it is, and follows it", async () => {
    const scene = world("load"), { material, setParameter } = await compile(scene, lamp());
    await prepareEmissiveLight(scene, true);
    const parent = new TransformNode("parent", scene), mesh = box(scene, material), other = box(scene, material, 300);
    box(scene, (await compile(scene, createDefaultMaterialDocument())).material, 100);
    expect(frame(scene).lights).toBe(2);
    const still = frame(scene).work;
    expect(frame(scene).work).toBe(still);
    mesh.position.y = 200;
    mesh.computeWorldMatrix(true);
    const moved = frame(scene).work;
    expect(moved).toBeGreaterThan(still);
    setParameter("Glow", { kind: "color", value: [0, 0, 1, 1] });
    const recolored = frame(scene).work;
    expect(recolored).toBeGreaterThan(moved);
    mesh.parent = parent;
    parent.setEnabled(false);
    expect(frame(scene).lights).toBe(1);
    parent.setEnabled(true);
    other.isVisible = false;
    expect(frame(scene).lights).toBe(1);
    mesh.dispose();
    expect(frame(scene).lights).toBe(0);
  });

  it("follows an object the instance pool draws to the Material it is given, and back to one without light", async () => {
    const scene = world("load"), pool = sceneInstancePool(scene), template = MeshBuilder.CreateBox("template", { size: 50 }, scene);
    template.setEnabled(false);
    const geometry = { key: "box", build: (_scene: Scene, name: string) => { const source = template.clone(name, null, true)!; source.setEnabled(true); return source; }, retain: () => () => {} };
    const key = async (document: MaterialDocument) => ({ geometry, material: (await compile(scene, document)).material, receiveShadows: true, renderingGroupId: 1 });
    await prepareEmissiveLight(scene, true);
    const member = pool.join(await key(lamp()), "pooled");
    member.computeWorldMatrix(true);
    expect(frame(scene).lights).toBe(1);
    const { work } = frame(scene);
    pool.rekey(member, await key(lamp({ source: "custom", color: [0, 0, 1] })));
    expect(frame(scene).work).toBeGreaterThan(work);
    expect(frame(scene).lights).toBe(1);
    pool.rekey(member, await key(createDefaultMaterialDocument()));
    expect(frame(scene).lights).toBe(0);
  });

  it("lights the parts of a Model that glow, each on its own", async () => {
    const scene = world("load"), { material } = await compile(scene, lamp());
    await prepareEmissiveLight(scene, true);
    const mesh = MeshBuilder.CreateBox("model", { size: 50 }, scene), several = new MultiMaterial("several", scene);
    several.subMaterials = [(await compile(scene, createDefaultMaterialDocument())).material, material, material];
    mesh.subMeshes = [];
    for (let part = 0; part < 3; part++) new SubMesh(part, part * 8, 8, part * 12, 12, mesh);
    mesh.material = several;
    expect(frame(scene).lights).toBe(2);
  });

  it("gives no light to a Scene Layer's Material, and none where only the GPU knows the color", async () => {
    const scene = world("load");
    await compile(scene, lamp(), true);
    await prepareEmissiveLight(scene, false);
    expect(emissiveLightPrepared(scene)).toBe(false);
    const timed = lamp();
    timed.nodes.push({ id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} });
    timed.edges = timed.edges.map((edge) => edge.targetPinId === "emissive" ? { ...edge, sourceNodeId: "time", sourcePinId: "time" } : edge);
    const custom = { ...timed, emitLight: { ...timed.emitLight!, source: "custom" as const } };
    await prepareEmissiveLight(scene, true);
    box(scene, (await compile(scene, timed)).material);
    expect(frame(scene).lights).toBe(0);
    box(scene, (await compile(scene, custom)).material);
    expect(frame(scene).lights).toBe(1);
  });

  it("draws none at a quality level without it, and takes it up when the level changes", async () => {
    const scene = world("load"), level = (preset: "low" | "medium") => updateSceneRenderingSettings(scene, { quality: { lighting: { preset, profile: preset, emissiveLight: preset !== "low" } } } as never);
    level("low");
    await prepareEmissiveLight(scene, true);
    const surface = await compile(scene, createDefaultMaterialDocument());
    expect(program(scene, surface).source).not.toContain("hapticEmissiveSampler");
    level("medium");
    await followEmissiveLightQuality(scene);
    expect(program(scene, surface).source).toContain("hapticEmissiveSampler");
  });

  it("leaves the light out of a Material whose textures take its place, and says by how many", async () => {
    const scene = world("load");
    await prepareEmissiveLight(scene, true);
    const { material } = await compile(scene, createDefaultMaterialDocument());
    for (const [textures, past] of [[9, 0], [10, 1], [12, 3]] as const) {
      material.metadata.textureUnits = textures;
      expect(texturesPastEmissiveLight(material)).toBe(past);
      material.markDirty(true);
      expect(program(scene, { material } as never).source.includes("hapticEmissiveSampler")).toBe(past === 0);
    }
  });
});
