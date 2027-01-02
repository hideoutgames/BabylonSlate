import { describe, expect, it } from "vitest";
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
  const current = ctx.setMeshMaterialAsync(mesh, "second");
  loading.pending.get("second")!.resolve();
  await current;
  // The replaced set does not wait for its own asset.
  await stale;
  loading.pending.get("first")!.resolve();
  await Promise.resolve();
  expect(mesh.getVariable("materialGuid")).toBe("second");
});

describe("a set that comes to nothing while its asset loads", () => {
  /** A mesh of `hero` and the graph of another actor that sets its material or its material's texture; loads end as the test says, ticks as well. */
  function setup() {
    const [hero, other] = ["hero", "other"].map((guid) => new Actor({ classId: "Hero", guid })) as [Actor, Actor];
    const mesh = new ActorComponent({ classId: "MeshComponent", guid: "mesh" });
    hero.attachComponent(mesh);
    mesh.setVariable("materialGuid", "authored");
    const loads = new Map<string, (result: { success: boolean; errorMessage?: string }) => void>(), ticks: Array<() => void> = [], released: string[] = [], errors: string[] = [], bound: string[] = [];
    const ctx = new ScriptHost(services({
      prepareAssets: async () => {}, getAssetLoadState: () => "ready",
      acquireAssets: ([guid]) => new Promise((resolve) => loads.set(guid!, (result) => resolve({ progress: 1, preloadId: `preload:${guid}`, errorMessage: "", ...result }))),
      releaseAcquiredAssets: (id) => { released.push(id); },
      delayOneTick: () => ({ then: (resolve: () => void) => { ticks.push(resolve); } }) as PromiseLike<void>,
      reportError: (error) => { errors.push(error instanceof Error ? error.message : String(error)); },
      setMaterialParameter: (_material, name) => { bound.push(name); },
    })).createContext(other, 0, 0);
    const set = { material: (guid: string) => ctx.setMeshMaterialAsync(mesh, guid), texture: (guid: string) => ctx.setMaterialTextureParameterAsync(mesh.getVariable("materialObject"), "Diffuse", guid) };
    const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };
    const tick = async () => { for (const resume of ticks.splice(0)) resume(); await settle(); };
    return { ctx, hero, other, mesh, loads, released, errors, bound, set, settle, tick };
  }

  it("lets its graph go on in the next tick when a later texture replaces it, and releases what it loaded for nothing", async () => {
    const { loads, released, bound, set, settle, tick, errors } = setup();
    const order: string[] = [];
    void set.texture("first").then(() => order.push("first"));
    void set.texture("second").then(() => order.push("second"));
    await settle();
    expect(order).toEqual([]);
    await tick();
    expect(order).toEqual(["first"]);
    loads.get("first")!({ success: true });
    await settle();
    expect([released, bound]).toEqual([["preload:first"], []]);
    loads.get("second")!({ success: true });
    await settle();
    expect([order.at(-1), released, errors]).toEqual(["second", ["preload:first"], []]);
  });

  it("hands on the Material Object of the latest set when later materials replace it, one after another, and never an empty one", async () => {
    const { loads, released, mesh, set, settle, tick, errors } = setup();
    const order: unknown[] = [];
    const ask = (guid: string) => void set.material(guid).then((material) => order.push([guid, material === mesh.getVariable("materialObject") && material?.materialAssetGuid]));
    for (const guid of ["first", "second"]) ask(guid);
    await tick();
    ask("third");
    loads.get("first")!({ success: true });
    await tick();
    expect([order, released, mesh.getVariable("materialGuid")]).toEqual([[], ["preload:first"], "authored"]);
    loads.get("third")!({ success: true });
    await settle();
    expect(order).toEqual([["third", "third"]]);
    await tick();
    expect([order, errors]).toEqual([[["third", "third"], ["first", "third"], ["second", "third"]], []]);
  });

  it("hands on what the mesh has when the set that replaced it fails, and when something sets the Material at once", async () => {
    const { loads, errors, mesh, set, settle, tick, ctx } = setup();
    const order: unknown[] = [];
    void set.material("first").then((material) => order.push(material?.materialAssetGuid));
    void set.material("missing").then(() => order.push("on"), () => order.push("failed"));
    loads.get("missing")!({ success: false, errorMessage: "Missing material" });
    await settle();
    await tick();
    expect(order).toEqual(["failed", "authored"]);
    void set.material("first").then((material) => order.push(material?.materialAssetGuid));
    ctx.setMeshMaterial(mesh, "ready");
    await settle();
    await tick();
    expect([order.at(-1), errors]).toEqual(["ready", []]);
  });

  it.each(["material", "texture"] as const)("lets another object's graph go on in the next tick when the mesh is destroyed while the %s loads", async (what) => {
    for (const success of [true, false]) {
      const { hero, mesh, loads, released, errors, set, settle, tick } = setup();
      const order: string[] = [];
      void set[what]("first").then(() => order.push("on"), () => order.push("ended"));
      await settle();
      hero.destroyed = true;
      mesh.destroyed = true;
      // Its actor's loads end with it: cancelled, or done already.
      loads.get("first")!({ success, errorMessage: "cancelled" });
      await settle();
      expect(order).toEqual([]);
      await tick();
      expect([order, released, errors]).toEqual([["on"], success ? ["preload:first"] : [], []]);
    }
  });

  it("goes on once a Texture has loaded for nothing, when the mesh got another Material in between", async () => {
    const { ctx, loads, bound, mesh, released, set, settle, tick } = setup();
    const order: string[] = [];
    void set.texture("first").then(() => order.push("on"));
    ctx.setMeshMaterial(mesh, "another");
    await tick();
    expect(order).toEqual([]);
    loads.get("first")!({ success: true });
    await settle();
    await tick();
    expect([order, bound, released]).toEqual([["on"], [], ["preload:first"]]);
  });

  it("still ends the graph of a caller that was destroyed, and still tells of an asset that fails though a later one replaced it", async () => {
    const { other, loads, errors, released, set, settle } = setup();
    const order: string[] = [];
    void set.material("missing").then(() => order.push("on"), (error: Error) => order.push(error.name));
    void set.material("second").then(() => order.push("on"), (error: Error) => order.push(error.name));
    loads.get("missing")!({ success: false, errorMessage: "Missing material" });
    await settle();
    expect(errors).toEqual([expect.stringContaining("Missing material")]);
    other.destroyed = true;
    loads.get("second")!({ success: true });
    await settle();
    expect([order.at(-1), released]).toEqual(["AbortError", ["preload:second"]]);
  });

  it.each(["material", "texture"] as const)("goes on tick by tick when two graphs keep replacing each other's %s, with assets that load at once", async (what) => {
    const { set, settle, tick, loads } = setup();
    let passes = 0;
    const again = (guid: string): void => {
      void set[what](guid).then(() => { passes++; if (passes < 50) again(guid); });
      loads.get(guid)!({ success: true });
    };
    void set[what]("first");
    void set[what]("second").then(() => undefined);
    again("first");
    again("second");
    await settle();
    const before = passes;
    for (let count = 1; count <= 4; count++) await tick();
    expect(passes - before).toBeGreaterThan(2);
    expect(passes).toBeLessThan(50);
  });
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
