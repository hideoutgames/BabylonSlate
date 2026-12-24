import { afterEach, expect, it } from "vitest";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { MaterialLibrary, ownedMaterialPreparation } from "./material-library";
import { applyAssignMaterial, createSnapshotSceneBinding } from "./snapshot-apply";
import { RuntimeMaterialEditOwner, type RuntimeMaterialPreparationRequest } from "./runtime-material-edit";
import { drainFinalAuthoringResources, waitForFinalAuthoringPreparation } from "./final-authoring-drain";
import { applyUserInterfaceFallback } from "./overlay-texture-quad";
import { MATERIAL_BLOCK_PREFIX } from "./material-compiler";
import type { HapticLightingBlock } from "./haptic-lighting-block";

const disposers: (() => void)[] = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); });

it("releases a final-capture wait when native material preparation never settles", async () => {
  const abort = new AbortController();
  const pending = waitForFinalAuthoringPreparation(new Promise<void>(() => {}), abort.signal);
  const rejected = expect(pending).rejects.toThrow("Capture timed out");
  abort.abort(new Error("Capture timed out"));
  await rejected;
  // Releasing the wait is not native disposal, and does not poison a later owner.
  await expect(waitForFinalAuthoringPreparation(Promise.resolve("ready"), new AbortController().signal)).resolves.toBe("ready");
});
async function fixture(textureOptions?: ConstructorParameters<typeof MaterialLibrary>[0]) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const library = new MaterialLibrary(textureOptions);
  const binding = createSnapshotSceneBinding();
  const document = createDefaultMaterialDocument();
  document.nodes.push({ id: "roughness", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Roughness", value: [0.5] } });
  document.edges.push({ id: "roughness-output", sourceNodeId: "roughness", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
  if (textureOptions) {
    document.nodes.push(
      { id: "texture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "working" } },
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
    );
    document.edges = document.edges.filter(edge => edge.id !== "e-color-output");
    document.edges.push(
      { id: "texture-sample", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "uv-sample", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "sample", targetPinId: "uv" },
      { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    );
  }
  binding.resolveMaterial = (guid, options) => ["material", "replacement"].includes(guid) ? library.resolve(scene, guid, document, options) : null;
  binding.validateMaterialParameter = (_guid, name, value) => library.acceptsParameter(document, name, value);
  binding.releaseMaterialInstance = (key, guid) => library.releaseInstance(key, guid);
  const mesh = MeshBuilder.CreateBox("actor-1", {}, scene);
  const sibling = MeshBuilder.CreateBox("actor-2", {}, scene);
  binding.meshes.set(1, mesh);
  binding.primaryComponentIds.set(1, "body");
  binding.meshSorting.set(1, { actorGuid: "actor", sortingLayer: "Default", orderInLayer: 0 });
  applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 1, componentId: "body", materialAssetGuid: "material" });
  sibling.material = mesh.material;
  await ownedMaterialPreparation(mesh.material!);
  const owner = new RuntimeMaterialEditOwner(binding, library);
  disposers.push(() => { owner.dispose(); library.dispose(); scene.dispose(); engine.dispose(); });
  const request: RuntimeMaterialPreparationRequest = { sessionGeneration: 1, requestId: 1, editToken: "session-1:1",
    slotId: 1, actorGuid: "actor", componentId: "body", materialGuid: "material", parameterName: "Roughness", parameter: { kind: "float", value: 0.9 } };
  const commit = () => owner.commit({ type: "setMaterialParameter", slotId: 1, componentId: "body", materialAssetGuid: "material",
    parameterName: "Roughness", parameter: { kind: "float", value: 0.9 }, preparedEditToken: request.editToken });
  return { scene, mesh, sibling, library, binding, owner, request, commit };
}
/** The Roughness parameter's value: the uniform the light block's roughness reads. */
const roughness = (material: NodeMaterial) =>
  ((material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock).roughness.connectedPoint!.ownerBlock as InputBlock).value;

it("prepares a private candidate without changing the visual, then adopts its exact native owner", async () => {
  const f = await fixture();
  const previous = f.mesh.material;
  await f.owner.prepare(f.request);
  expect(f.mesh.material).toBe(previous);
  expect(f.commit()).toEqual({ success: true });
  const applied = f.mesh.material as NodeMaterial;
  expect(applied).not.toBe(previous);
  expect(roughness(applied)).toBe(0.9);
  expect(f.sibling.material).toBe(previous);
  expect(roughness(f.sibling.material as NodeMaterial)).toBe(0.5);
  expect(f.library.materialFor(f.scene, "material", { instanceKey: "1|body" })).toBe(applied);
  f.owner.release(f.request.editToken);
  expect(f.scene.materials).toContain(applied);
  expect(f.scene.materials).toContain(previous);
  await expect(drainFinalAuthoringResources(f.scene, f.binding, f.library,
    { signal: new AbortController().signal, assertCurrent: () => {} })).resolves.toBeUndefined();
});

it("rejects a final resource fence when gameplay assigned an unavailable material", async () => {
  const f = await fixture();
  const previous = f.mesh.material;
  applyAssignMaterial(f.scene, f.binding, { type: "assignMaterial", slotId: 1, componentId: "body", materialAssetGuid: "missing" });
  expect(f.mesh.material).toBe(previous);
  await expect(drainFinalAuthoringResources(f.scene, f.binding, f.library,
    { signal: new AbortController().signal, assertCurrent: () => {}, assetName: (guid) => (guid === "missing" ? "Rust" : undefined) }))
    .rejects.toThrow('Material "Rust" on actor slot 1 has no complete native owner');
  expect(f.mesh.material).toBe(previous);
});

it("keeps a 2D Material's look for a Surface Material, through a live edit and the final resource fence", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const library = new MaterialLibrary();
  disposers.push(() => { library.dispose(); scene.dispose(); engine.dispose(); });
  const binding = createSnapshotSceneBinding();
  const surface = createDefaultMaterialDocument();
  binding.resolveMaterial = (guid, options) => guid === "material" ? library.resolve(scene, guid, surface, options) : null;
  const mesh = MeshBuilder.CreatePlane("actor-1", {}, scene);
  applyUserInterfaceFallback(mesh);
  const look = mesh.material;
  binding.meshes.set(1, mesh);
  binding.meshKinds.set(1, "2dmaterial");
  binding.primaryComponentIds.set(1, "body");
  binding.meshSorting.set(1, { actorGuid: "actor", sortingLayer: "Default", orderInLayer: 0 });
  applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 1, componentId: "body", materialAssetGuid: "material" });
  expect(mesh.material).toBe(look);
  // The Surface Material is not this visual's to draw, so the fence does not wait for the plane to show it.
  await expect(drainFinalAuthoringResources(scene, binding, library,
    { signal: new AbortController().signal, assertCurrent: () => {} })).resolves.toBeUndefined();
  const edits = new RuntimeMaterialEditOwner(binding, library);
  disposers.push(() => edits.dispose());
  await expect(edits.prepare({ sessionGeneration: 1, requestId: 1, editToken: "session-1:1", slotId: 1, actorGuid: "actor",
    componentId: "body", materialGuid: "material" })).rejects.toThrow("unavailable");
  expect(mesh.material).toBe(look);
});

it("rejects missing material and stale gameplay ownership without disturbing the last valid owner", async () => {
  const f = await fixture();
  const previous = f.mesh.material;
  await expect(f.owner.prepare({ ...f.request, materialGuid: "missing", parameterName: undefined, parameter: undefined })).rejects.toThrow("unavailable");
  expect(f.mesh.material).toBe(previous);
  await f.owner.prepare(f.request);
  applyAssignMaterial(f.scene, f.binding, { type: "assignMaterial", slotId: 1, componentId: "body", materialAssetGuid: "replacement" });
  const gameplay = f.mesh.material;
  expect(f.commit()).toMatchObject({ success: false, reason: expect.stringContaining("changed") });
  expect(f.mesh.material).toBe(gameplay);
  f.owner.release(f.request.editToken);
  expect(f.library.materialFor(f.scene, "material", { instanceKey: `runtime-edit:${f.request.editToken}` })).toBeNull();
});

it("rejects recycled slots and cancellation, releasing only the pending private instance", async () => {
  const f = await fixture();
  await f.owner.prepare(f.request);
  f.binding.meshSorting.set(1, { actorGuid: "another-actor", sortingLayer: "Default", orderInLayer: 0 });
  expect(f.commit().success).toBe(false);
  f.owner.cancelAll();
  expect(f.commit().success).toBe(false);
  expect(f.sibling.material).toBe(f.mesh.material);
  expect(f.library.materialFor(f.scene, "material", { instanceKey: `runtime-edit:${f.request.editToken}` })).toBeNull();
});

it("retains the current visual and releases a rejected or cancelled texture candidate", async () => {
  let reject!: (reason: Error) => void;
  const failed = new Promise<void>((_resolve, no) => { reject = no; });
  const pending = new Promise<void>(() => {});
  const leases = new Map<string, number>();
  let texture: RawTexture | undefined;
  const f = await fixture({
    textureIdentity: guid => guid,
    acquireTexture: (guid, scene) => {
      texture ??= RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
      texture.getInternalTexture()!.isReady = true;
      leases.set(guid, (leases.get(guid) ?? 0) + 1);
      let released = false;
      return { key: guid, resource: texture, ready: guid === "failed" ? failed : guid === "pending" ? pending : Promise.resolve(),
        release: () => { if (!released) { released = true; leases.set(guid, leases.get(guid)! - 1); } } };
    },
  });
  const previous = f.mesh.material;
  const request = { ...f.request, parameterName: "Albedo", parameter: { kind: "texture" as const, textureAssetGuid: "failed" } };
  const preparation = f.owner.prepare(request);
  const rejected = expect(preparation).rejects.toThrow("Texture admission failed");
  reject(new Error("Texture admission failed"));
  await rejected;
  expect(f.mesh.material).toBe(previous);
  expect(leases.get("failed")).toBe(0);
  const cancelled = f.owner.prepare({ ...request, editToken: "pending", parameter: { kind: "texture", textureAssetGuid: "pending" } });
  f.owner.cancelAll();
  await expect(cancelled).rejects.toThrow();
  expect(leases.get("pending")).toBe(0);
  expect(f.mesh.material).toBe(previous);
});
