import { expect, it } from "vitest";
import { Actor, ActorComponent, MaterialObject, Scene, getPostProcessMaterialObject } from "@haptic/object-model";
import { ScriptHost, type ScriptHostServices } from "./script-host";
import type { MaterialParameterValue } from "@haptic/bridge";

function services(extra: Partial<ScriptHostServices>): ScriptHostServices {
  return { log() {}, print() {}, destroyActor() {}, executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {}, reportError() {}, ...extra };
}

function preparation() {
  const ready = new Set<string>();
  const pending = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  return {
    pending,
    services: {
      prepareAssets: (guids: readonly string[]) => new Promise<void>((resolve, reject) => {
        pending.set(guids[0]!, { resolve: () => { ready.add(guids[0]!); resolve(); }, reject });
      }),
      getAssetLoadState: (guid: string) => ready.has(guid) ? "ready" as const : "unloaded" as const,
    },
  };
}

it("preserves the previous material on cold failure and publishes only the latest replacement", async () => {
  const loading = preparation();
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh", variables: { materialGuid: "previous" } });
  const ctx = new ScriptHost(services(loading.services)).createContext(actor, 0, 0);
  expect(() => ctx.setMeshMaterial(mesh, "cold")).toThrow("setMeshMaterialAsync");
  const failed = ctx.setMeshMaterialAsync(mesh, "missing");
  const rejection = expect(failed).rejects.toThrow("Missing material");
  expect(mesh.getVariable("materialGuid")).toBe("previous");
  loading.pending.get("missing")!.reject(new Error("Missing material"));
  await rejection;
  expect(mesh.getVariable("materialGuid")).toBe("previous");
  const stale = ctx.setMeshMaterialAsync(mesh, "first");
  const cancelled = expect(stale).rejects.toMatchObject({ name: "AbortError" });
  const current = ctx.setMeshMaterialAsync(mesh, "second");
  loading.pending.get("second")!.resolve();
  await current;
  loading.pending.get("first")!.resolve();
  await cancelled;
  expect(mesh.getVariable("materialGuid")).toBe("second");
});

it("keeps texture parameters unchanged until ready and rejects completion after caller destruction", async () => {
  const loading = preparation();
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
  actor.attachComponent(mesh);
  mesh.setVariable("materialGuid", "material");
  const material = mesh.getVariable("materialObject") as MaterialObject;
  const published: unknown[] = [];
  const ctx = new ScriptHost(services({ ...loading.services, setMaterialParameter: (_material, _name, value) => published.push(value) })).createContext(actor, 0, 0);
  const operation = ctx.setMaterialTextureParameterAsync(material, "Diffuse", "texture");
  const cancelled = expect(operation).rejects.toMatchObject({ name: "AbortError" });
  expect(published).toEqual([]);
  actor.destroyed = true;
  loading.pending.get("texture")!.resolve();
  await cancelled;
  expect(published).toEqual([]);
});

it("hands material ownership to the replacement and releases superseded source preloads", async () => {
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
  const released: string[] = [];
  const ctx = new ScriptHost(services({
    prepareAssets: async () => {},
    acquireAssets: async (guids, owner) => {
      expect(owner).toBe(mesh);
      return { success: true, progress: 1, preloadId: `preload:${guids[0]}`, errorMessage: "" };
    },
    releaseAcquiredAssets: id => { released.push(id); },
    getAssetLoadState: () => "ready",
  })).createContext(actor, 0, 0);
  await ctx.setMeshMaterialAsync(mesh, "first");
  expect(released).toEqual([]);
  // Setting the material it already shows keeps the preload that holds it.
  ctx.setMeshMaterial(mesh, "first");
  expect(released).toEqual([]);
  await ctx.setMeshMaterialAsync(mesh, "second");
  expect(released).toEqual(["preload:first"]);
  ctx.setMeshMaterial(mesh, null);
  expect(released).toEqual(["preload:first", "preload:second"]);
});

it("keeps a texture's preload when the same texture is bound again", async () => {
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
  actor.attachComponent(mesh);
  mesh.setVariable("materialGuid", "material");
  const material = mesh.getVariable("materialObject") as MaterialObject;
  const released: string[] = [];
  const bound = new Map<string, MaterialParameterValue>();
  const ctx = new ScriptHost(services({
    prepareAssets: async () => {},
    acquireAssets: async (guids) => ({ success: true, progress: 1, preloadId: `preload:${guids[0]}`, errorMessage: "" }),
    releaseAcquiredAssets: id => { released.push(id); },
    getAssetLoadState: () => "ready",
    setMaterialParameter: (_material, name, value) => { bound.set(name, value); },
    getMaterialParameter: (_material, name) => bound.get(name) ?? null,
  })).createContext(actor, 0, 0);
  await ctx.setMaterialTextureParameterAsync(material, "Diffuse", "texture");
  ctx.setMaterialTextureParameter(material, "Diffuse", "texture");
  expect(released).toEqual([]);
});

it("releases a material preload once the mesh shows another asset, even one bound without it", async () => {
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
  actor.attachComponent(mesh);
  const released: string[] = [];
  const ctx = new ScriptHost(services({
    prepareAssets: async () => {},
    acquireAssets: async (guids) => ({ success: true, progress: 1, preloadId: `preload:${guids[0]}`, errorMessage: "" }),
    releaseAcquiredAssets: id => { released.push(id); },
    getAssetLoadState: () => "ready",
  })).createContext(actor, 0, 0);
  await ctx.setMeshMaterialAsync(mesh, "first");
  ctx.$setVariableOn(mesh, "materialGuid", "second");
  ctx.setMeshMaterial(mesh, "second");
  expect(released).toEqual(["preload:first"]);
});

it("releases a texture's preload when the parameter resets to its default", async () => {
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
  actor.attachComponent(mesh);
  mesh.setVariable("materialGuid", "material");
  const material = mesh.getVariable("materialObject") as MaterialObject;
  const released: string[] = [];
  const bound = new Map<string, MaterialParameterValue>();
  const ctx = new ScriptHost(services({
    prepareAssets: async () => {},
    acquireAssets: async (guids) => ({ success: true, progress: 1, preloadId: `preload:${guids[0]}`, errorMessage: "" }),
    releaseAcquiredAssets: id => { released.push(id); },
    getAssetLoadState: () => "ready",
    setMaterialParameter: (_material, name, value) => { bound.set(name, value); },
    getMaterialParameter: (_material, name) => bound.get(name) ?? null,
    resetMaterialParameter: (_material, name) => bound.delete(name),
  })).createContext(actor, 0, 0);
  await ctx.setMaterialTextureParameterAsync(material, "Diffuse", "texture");
  expect(ctx.resetMaterialTextureParameter(material, "Diffuse")).toBe(true);
  expect(released).toEqual(["preload:texture"]);
});

it("releases a post-process pass's texture preload once the pass is unregistered or its Scene is gone", async () => {
  const actor = new Actor({ classId: "Hero", guid: "hero" });
  const scene = new Scene({ assetGuid: "level", sceneName: "Level", postProcessStack: [] });
  const released: string[] = [];
  const bound = new Map<string, MaterialParameterValue>();
  const host = new ScriptHost(services({
    prepareAssets: async () => {},
    acquireAssets: async (guids) => ({ success: true, progress: 1, preloadId: `preload:${guids[0]}`, errorMessage: "" }),
    releaseAcquiredAssets: id => { released.push(id); },
    getAssetLoadState: () => "ready",
    setMaterialParameter: (_material, name, value) => { bound.set(name, value); },
    getMaterialParameter: (_material, name) => bound.get(name) ?? null,
    unregisterScenePostProcess: (guid) => { scene.postProcessStack = scene.postProcessStack.filter((entry) => entry.materialGuid !== guid); },
  }));
  const ctx = host.createContext(actor, 0, 0);
  scene.postProcessStack.push({ id: "grain", materialGuid: "grain", enabled: true }, { id: "tint", materialGuid: "tint", enabled: true });
  const [grain, tint] = ["grain", "tint"].map((id) => getPostProcessMaterialObject(scene, id)!);
  await ctx.setMaterialTextureParameterAsync(grain, "Noise", "noise");
  await ctx.setMaterialTextureParameterAsync(tint, "Ramp", "ramp");
  expect(ctx.getMaterialAsset(grain)).toBe("grain");
  ctx.unregisterScenePostProcess("grain");
  // The removed pass's Material Object is no longer valid.
  expect([ctx.getMaterialAsset(grain), ctx.getMaterialAsset(tint)]).toEqual([null, "tint"]);
  expect(released).toEqual(["preload:noise"]);
  // A Scene change destroys the Scene that owned the rest.
  scene.destroyed = true;
  host.releaseRetiredPostProcessPreloads();
  expect(released).toEqual(["preload:noise", "preload:ramp"]);
});
