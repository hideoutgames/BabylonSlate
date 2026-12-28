import { afterEach, expect, it } from "vitest";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { acquireAuthoredMaterialVariant, acquireAuthoredOutlineVariant, compileMaterialPlan, ensureAuthoredShadowDepthWrapper } from "./material-compiler";
import { isDisposedNodeMaterial } from "./gpu-resource-live";
import { ensureLatticeShadowAdapter, releaseLatticeShadowAdapter } from "./lattice-deformer-binding";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

it.each(["outlineMask", "captureDepth", "captureNormal", "objectId"] as const)("shares authored %s coverage and keeps parameter edits and reset synchronized until the last consumer releases", async (kind) => {
  const engine = new NullEngine(); engines.push(engine);
  const scene = new Scene(engine);
  const doc = createDefaultMaterialDocument();
  doc.blendMode = "masked";
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  output.properties = { ...output.properties, "default:worldPositionOffset": [0, 1, 0] };
  doc.nodes.push({ id: "cutout", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Cutout", value: [0.4] } });
  doc.edges.push({ id: "cutout-output", sourceNodeId: "cutout", sourcePinId: "out", targetNodeId: output.id, targetPinId: "alphaClip" });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const source = compileMaterialPlan(lowered.plan, { scene, name: "authored-outline" });
  if (!source.ok) throw new Error(JSON.stringify(source.diagnostics));
  expect(await source.ready).toEqual([]);
  source.setParameter("Cutout", { kind: "float", value: 0.2 });
  const first = acquireAuthoredMaterialVariant(source.material, kind)!;
  const second = acquireAuthoredMaterialVariant(source.material, kind)!;
  expect(await first.compiled.ready).toEqual([]);
  expect(second.compiled.material).toBe(first.compiled.material);
  expect(first.compiled.getParameter("Cutout")).toEqual({ kind: "float", value: 0.2 });
  source.setParameter("Cutout", { kind: "float", value: 0.8 });
  expect(first.compiled.getParameter("Cutout")).toEqual({ kind: "float", value: 0.8 });
  source.resetParameter("Cutout");
  expect(first.compiled.getParameter("Cutout")).toEqual({ kind: "float", value: 0.4 });
  await first.release();
  expect(isDisposedNodeMaterial(second.compiled.material, scene)).toBe(false);
  await second.release();
  expect(isDisposedNodeMaterial(second.compiled.material, scene)).toBe(true);
  expect(isDisposedNodeMaterial(source.material, scene)).toBe(false);
  await source.whenReleased();
  expect(acquireAuthoredOutlineVariant(source.material)).toBeUndefined();
});

/** The fragment code of the pick variant of the default Material as `edit` leaves it, or null where a pick draws the Material itself. */
async function objectIdCode(edit: (doc: ReturnType<typeof createDefaultMaterialDocument>) => void, options: { overlay?: boolean } = {}) {
  const engine = new NullEngine(); engines.push(engine);
  const scene = new Scene(engine), doc = createDefaultMaterialDocument();
  edit(doc);
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const source = compileMaterialPlan(lowered.plan, { scene, name: "picked", ...options });
  if (!source.ok) throw new Error(JSON.stringify(source.diagnostics));
  expect(await source.ready).toEqual([]);
  const variant = acquireAuthoredMaterialVariant(source.material, "objectId");
  if (!variant) return null;
  expect(await variant.compiled.ready).toEqual([]);
  const { _fragmentCompilationState: fragment } = variant.compiled.material as unknown as { _fragmentCompilationState: { compilationString: string } };
  return { fragment: fragment.compilationString, material: variant.compiled.material, source: source.material };
}

it("picks through the Material's own opacity, clip, vertices and blending, without its lighting", async () => {
  const translucent = (await objectIdCode((doc) => {
    doc.blendMode = "translucent";
    const output = doc.nodes.find((node) => node.type === "output.surface")!;
    output.properties = { ...output.properties, "default:worldPositionOffset": [0, 1, 0] };
    doc.nodes.push({ id: "fade", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Fade", value: [0.3] } });
    doc.edges.push({ id: "fade-output", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: output.id, targetPinId: "opacity" });
  }))!;
  // The object id is written by the alpha, so a pick must read the Opacity the surface draws with.
  const alpha = /gl_FragColor\s*= vec4\([^,]+, (\w+)\)/.exec(translucent.fragment)?.[1];
  expect(translucent.fragment).toMatch(new RegExp(`float ${alpha} = hapticMaterial`));
  expect(translucent.fragment).toContain("PREPASS_OBJECT_ID");
  expect(translucent.fragment).not.toContain("HapticLights");
  // The pass sorts and tests its draws as the Material's own.
  expect(translucent.material.needAlphaBlending()).toBe(true);
  expect(translucent.material.alphaMode).toBe(translucent.source.alphaMode);
  const masked = (await objectIdCode((doc) => { doc.blendMode = "masked"; }))!;
  expect(masked.fragment).toContain("discard");
  const opaque = (await objectIdCode(() => {}))!;
  expect(opaque.fragment).not.toContain("discard");
  expect(opaque.material.needAlphaBlending()).toBe(false);
});

it("lets a pick draw a Scene Layer's Multiply Material itself, whose alpha follows its colour", async () => {
  expect(await objectIdCode((doc) => { doc.blendMode = "multiply"; doc.shadingModel = "unlit"; }, { overlay: true })).toBeNull();
  expect(await objectIdCode((doc) => { doc.blendMode = "translucent"; doc.shadingModel = "unlit"; }, { overlay: true })).not.toBeNull();
});

it("retains an independent shadow variant while a pass still borrows it", async () => {
  const engine = new NullEngine(); engines.push(engine);
  const scene = new Scene(engine);
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const source = compileMaterialPlan(lowered.plan, { scene, name: "static-surface" });
  if (!source.ok) throw new Error(JSON.stringify(source.diagnostics));
  expect(await source.ready).toEqual([]);
  // Ordinary opaque identity-WPO surfaces keep the native cached shadow path.
  expect(source.material.shadowDepthWrapper).toBeNull();
  expect(ensureAuthoredShadowDepthWrapper(source.material)).toBe(true);
  const wrapper = source.material.shadowDepthWrapper!;
  const retained = acquireAuthoredMaterialVariant(source.material, "shadowDepth")!;
  expect(await retained.compiled.ready).toEqual([]);
  expect(wrapper.baseMaterial).toBe(retained.compiled.material);
  expect(ensureAuthoredShadowDepthWrapper(source.material)).toBe(true);
  expect(source.material.shadowDepthWrapper).toBe(wrapper);
  const normal = acquireAuthoredMaterialVariant(source.material, "captureNormal")!;
  expect(normal.compiled.material).not.toBe(wrapper.baseMaterial);
  await normal.release();
  await source.whenReleased();
  expect(isDisposedNodeMaterial(retained.compiled.material, scene)).toBe(false);
  expect(acquireAuthoredMaterialVariant(source.material, "shadowDepth")).toBeUndefined();
  await retained.release();
  expect(isDisposedNodeMaterial(retained.compiled.material, scene)).toBe(true);
});

it("gives every caster of one authored shadow graph the same depth Effect until its last caster leaves", async () => {
  const engine = new NullEngine(); engines.push(engine);
  const scene = new Scene(engine);
  const document = createDefaultMaterialDocument();
  document.nodes.find((node) => node.type === "output.surface")!.properties["default:worldPositionOffset"] = [0, 1, 0];
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  // A Material and a component's private instance compile the same graph under one name.
  const material = compileMaterialPlan(lowered.plan, { scene, name: "material:wpo" });
  const instance = compileMaterialPlan(lowered.plan, { scene, name: "material:wpo" });
  if (!material.ok || !instance.ok) throw new Error("WPO material did not compile");
  expect(await material.ready).toEqual([]);
  expect(await instance.ready).toEqual([]);
  const generator = new ShadowGenerator(256, new SpotLight("spot", new Vector3(0, 6, 0), Vector3.Down(), 1, 1, scene));
  const casters = [material, material, instance].map((compiled, index) => {
    const mesh = MeshBuilder.CreateBox(`caster-${index}`, {}, scene);
    mesh.material = compiled.material;
    generator.addShadowCaster(mesh);
    return mesh;
  });
  await generator.forceCompilationAsync();
  const depthEffect = (mesh: AbstractMesh): Effect | null | undefined =>
    mesh.material!.shadowDepthWrapper!.getEffect(mesh.subMeshes[0]!, generator, engine.currentRenderPassId)?.effect;
  const shared = depthEffect(casters[0]!)!;
  expect(shared).toBeTruthy();
  expect(depthEffect(casters[1]!)).toBe(shared);
  expect(depthEffect(casters[2]!)).toBe(shared);
  casters[0]!.dispose();
  casters[1]!.dispose();
  await material.whenReleased();
  expect(shared.isDisposed).toBe(false);
  expect(depthEffect(casters[2]!)).toBe(shared);
  casters[2]!.dispose();
  await instance.whenReleased();
  expect(shared.isDisposed).toBe(true);
});

it.each([false, true])("releases only cage-owned authored shadows after the last cage detaches (WPO=%s)", async (wpo) => {
  const engine = new NullEngine(); engines.push(engine);
  const scene = new Scene(engine);
  const document = createDefaultMaterialDocument();
  if (wpo) document.nodes.find((node) => node.type === "output.surface")!.properties["default:worldPositionOffset"] = [0, 1, 0];
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const source = compileMaterialPlan(lowered.plan, { scene, name: "shared-cage-source" });
  if (!source.ok) throw new Error(JSON.stringify(source.diagnostics));
  expect(await source.ready).toEqual([]);
  expect(ensureLatticeShadowAdapter(source.material)).toBe(true);
  expect(ensureLatticeShadowAdapter(source.material)).toBe(true);
  const wrapper = source.material.shadowDepthWrapper;
  releaseLatticeShadowAdapter(source.material);
  expect(source.material.shadowDepthWrapper).toBe(wrapper);
  releaseLatticeShadowAdapter(source.material);
  expect(source.material.shadowDepthWrapper).toBe(wpo ? wrapper : null);
  expect(isDisposedNodeMaterial(source.material, scene)).toBe(false);
  await source.whenReleased();
});
