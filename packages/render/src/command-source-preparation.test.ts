import { describe, expect, it } from "vitest";
import { parseSkyboxProperties, parseUIControl2DProperties } from "@haptic/core";
import { AssetLoadError } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { CommandSourcePreparation, commandSourceGuids } from "./command-source-preparation";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const mesh = (id: string): Extract<CommandMessage, { type: "assignMesh" }> => ({ type: "assignMesh", slotId: 7, meshAssetGuid: id });

describe("cold command source preparation", () => {
  it("keeps a previous visual owned until its replacement is prepared and readiness observes assignment", async () => {
    const replacement = deferred<() => void>();
    const released: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => guid === "second" ? replacement.promise : () => { released.push(guid); });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.meshAssetGuid!); };
    preparation.receive(mesh("first"), apply);
    await preparation.whenReady([7]);
    preparation.receive(mesh("second"), apply);
    const ready = preparation.whenReady([7]);
    expect(applied).toEqual(["first"]);
    expect(released).toEqual([]);
    replacement.resolve(() => { released.push("second"); });
    await ready;
    expect(applied).toEqual(["first", "second"]);
    expect(released).toEqual(["first"]);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "actor" }, apply);
    expect(released).toEqual(["first", "second"]);
    preparation.dispose();
  });

  it("applies dependent assignments in emission order even when material sources finish first", async () => {
    const model = deferred<() => void>();
    const material = deferred<() => void>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => guid === "model" ? model.promise : material.promise);
    const applied: string[] = [];
    const apply = (command: CommandMessage) => { applied.push(command.type); };
    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "material" }, apply);
    material.resolve(() => undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(applied).toEqual([]);
    model.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(applied).toEqual(["assignMesh", "assignMaterial"]);
    preparation.dispose();
  });

  it("never ends a load with a light write older than its assignment, whatever else holds the slot", async () => {
    const light = (intensity: number) => ({ color: [1, 1, 1] as [number, number, number], intensity, enabled: true });
    const write = (intensity: number): CommandMessage => ({ type: "setLight", slotId: 7, componentId: "glow", light: light(intensity) });
    const model = deferred<() => void>(), material = deferred<() => void>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => guid === "model" ? model.promise : material.promise);
    const shone: number[] = [];
    const apply = (command: CommandMessage) => { if ((command.type === "assignMesh" || command.type === "setLight") && command.light) shone.push(command.light.intensity); };
    preparation.receive({ ...mesh("model"), light: light(1) }, apply);
    preparation.receive(write(5), apply);
    // The assignment replaces the one that loads, in place; a write after it still counts.
    preparation.receive({ ...mesh("model"), light: light(2) }, apply);
    preparation.receive(write(3), apply);
    model.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(shone).toEqual([2, 3]);
    // The same while a Material holds the slot of a visual that is there.
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "material" }, apply);
    preparation.receive(write(6), apply);
    preparation.receive({ ...mesh("model"), light: light(4) }, apply);
    material.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(shone).toEqual([2, 3, 4]);
    preparation.dispose();
  });

  it("applies no state write older than a newer assignment of its actor, and a control's focus with the newer state", async () => {
    const model = deferred<() => void>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async () => model.promise);
    const applied: CommandMessage[] = [];
    const apply = (command: CommandMessage) => { applied.push(command); };
    const control = (value: number) => ({ classId: "2DSliderComponent", properties: parseUIControl2DProperties("2DSliderComponent", { value }) });
    const pose = { position: [1, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const older = [
      { type: "setSpriteLook", slotId: 7, componentId: "body", look: { tint: [1, 0, 0, 1], flipX: true, flipY: false } },
      { type: "setOverlayVisualStyle", slotId: 7, componentId: "body", style: { opacity: 0.1, tint: [1, 1, 1, 1] } },
      { type: "setBackgroundBlur", slotId: 7, componentId: "body", properties: {} },
      { type: "setPainter2D", slotId: 7, componentId: "body", painter: {} },
      { type: "setText2DAppear", slotId: 7, componentId: "body", progress: 0 },
      { type: "setText2DLetterPoses", slotId: 7, componentId: "body", poses: [] },
      { type: "setComponentTransforms", slotId: 7, parts: [{ componentId: "body", ...pose }] },
      // Not in an assignment: it stays, after it.
      { type: "setRenderTransforms", slotId: 7, parts: [] },
      { type: "setUIControl2D", slotId: 7, componentId: "slider", uiControl: control(0.2), focused: true },
    ] as unknown as CommandMessage[];
    preparation.receive(mesh("model"), apply);
    for (const write of older) preparation.receive(write, apply);
    preparation.receive({ ...mesh("model"), parts: [{ componentId: "slider", meshKind: "2dcontrol", ...pose, uiControl: control(0.9) }] }, apply);
    const newer: CommandMessage = { type: "setSpriteLook", slotId: 7, componentId: "body", look: { tint: [0, 1, 0, 1], flipX: false, flipY: false } };
    preparation.receive(newer, apply);
    model.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(applied.map((command) => command.type)).toEqual(["assignMesh", "setRenderTransforms", "setUIControl2D", "setSpriteLook"]);
    expect(applied[2]).toMatchObject({ focused: true, uiControl: { properties: { value: 0.9 } } });
    expect(applied[3]).toBe(newer);
    preparation.dispose();
  });

  it("retains failed readiness for observers while leaving the previous visual valid and permits retry", async () => {
    let fail = false;
    const released: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => {
      if (fail) throw new Error("Missing source file");
      return () => { released.push(guid); };
    });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.meshAssetGuid!); };
    preparation.receive(mesh("previous"), apply);
    await preparation.whenReady([7]);
    fail = true;
    preparation.receive(mesh("replacement"), apply);
    await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
    await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
    expect(applied).toEqual(["previous"]);
    expect(released).toEqual([]);
    fail = false;
    preparation.receive(mesh("replacement"), apply);
    await preparation.whenReady([7]);
    expect(applied).toEqual(["previous", "replacement"]);
    expect(released).toEqual(["previous"]);
    preparation.dispose();
  });

  it("keeps Play, Stop, bursts and parameters of an actor's effect behind the assignment that still loads it", async () => {
    const sources = deferred<() => void>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => guid === "sparks" ? sources.promise : () => undefined);
    const applied: string[] = [];
    const send = (command: CommandMessage) => {
      const apply = (prepared: CommandMessage) => { applied.push(prepared.type); };
      if (!preparation.receive(command, apply)) apply(command);
    };
    const effect = (slotId: number, actorGuid: string, particleSystemGuid: string) =>
      send({ type: "assignParticle", slotId, actorGuid, componentId: "effect", particleSystemGuid, play: false });
    effect(7, "torch", "sparks");
    send({ type: "setParticleParameter", actorGuid: "torch", name: "Heat", value: [1] });
    send({ type: "setParticlePlaying", actorGuid: "torch", playing: true });
    send({ type: "emitParticleBurst", actorGuid: "torch", count: 5 });
    // Another actor's effect does not wait for it.
    send({ type: "setParticlePlaying", actorGuid: "fountain", playing: true });
    expect(applied).toEqual(["setParticlePlaying"]);
    sources.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(applied).toEqual(["setParticlePlaying", "assignParticle", "setParticleParameter", "setParticlePlaying", "emitParticleBurst"]);

    // The actor streamed out and back in has another slot, which its commands now wait for.
    applied.length = 0;
    effect(9, "torch", "smoke");
    send({ type: "despawn", slotId: 7, actorGuid: "torch" });
    send({ type: "setParticlePlaying", actorGuid: "torch", playing: false });
    await preparation.whenReady([9]);
    expect(applied).toEqual(["despawn", "assignParticle", "setParticlePlaying"]);
    preparation.dispose();
  });

  it("holds an effect's commands back for that effect alone, and drops them once a newer one replaces it", async () => {
    const loads = new Map<string, ReturnType<typeof deferred<() => void>>>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(([guid]) => { const load = deferred<() => void>(); loads.set(guid!, load); return load.promise; });
    const applied: string[] = [];
    const send = (command: CommandMessage) => {
      const apply = (prepared: CommandMessage) => { applied.push(prepared.type === "assignParticle" ? prepared.particleSystemGuid! : prepared.type); };
      if (!preparation.receive(command, apply)) apply(command);
    };
    const effect = (particleSystemGuid: string, play: boolean) =>
      send({ type: "assignParticle", slotId: 7, actorGuid: "torch", componentId: "flame", particleSystemGuid, play });
    const settle = async (guid: string, failure?: Error) => {
      if (failure) loads.get(guid)!.reject(failure); else loads.get(guid)!.resolve(() => undefined);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    };
    effect("sparks", true);
    await settle("sparks");
    send(mesh("handle"));
    send({ type: "emitParticleBurst", actorGuid: "torch", componentId: "flame", count: 5 });
    expect(applied).toEqual(["sparks", "emitParticleBurst"]);
    await settle("handle");

    // As a Begin Play does that picks another system for the effect its actor spawned with.
    applied.length = 0;
    effect("smoke", false);
    send({ type: "setParticlePlaying", actorGuid: "torch", componentId: "flame", playing: true, generation: 2 });
    effect("embers", true);
    await settle("smoke");
    await settle("embers");
    expect(applied).toEqual(["embers"]);

    // The effect that shows takes what was meant for one that cannot load.
    applied.length = 0;
    effect("missing", false);
    send({ type: "setParticlePlaying", actorGuid: "torch", playing: false });
    await settle("missing", new Error("Missing source file"));
    expect(applied).toEqual(["setParticlePlaying"]);
    preparation.dispose();
  });

  it("still applies commands queued behind a replacement whose sources fail", async () => {
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async () => { throw new Error("Missing source file"); });
    const applied: string[] = [];
    const apply = (command: CommandMessage) => { applied.push(command.type); };
    preparation.receive(mesh("replacement"), apply);
    preparation.receive({ type: "attachToBone", slotId: 7, targetSlotId: 3, boneName: "hand" }, apply);
    await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
    expect(applied).toEqual(["attachToBone"]);
    preparation.dispose();
  });

  it("keeps a slot's other assignments when the sources of one fail", async () => {
    const broken = deferred<() => void>();
    const model = deferred<() => void>();
    const errors: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation({ onError: (error) => { errors.push(error.message); } });
    const consumers = new Set<string>();
    preparation.setLoader(async ([guid], { consumer }) => {
      consumers.add(consumer);
      return guid === "broken" ? broken.promise : guid === "model" ? model.promise : () => undefined;
    });
    const apply = (command: CommandMessage) => {
      applied.push(command.type === "assignMesh" ? `mesh ${command.meshAssetGuid}` : command.type === "assignMaterial" ? `material ${command.materialAssetGuid}`
        : command.type === "assignParticle" ? `effect ${command.particleSystemGuid}` : command.type);
    };
    const effect = (particleSystemGuid: string): CommandMessage => ({ type: "assignParticle", slotId: 7, actorGuid: "actor", componentId: "fx", particleSystemGuid });
    preparation.receive({ type: "spawn", slotId: 7, actorGuid: "actor", classId: "Prop", actorName: "Crate" }, apply);
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "broken", componentId: "body" }, apply);
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "paint" }, apply);
    preparation.receive(effect("sparks"), apply);
    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "attachToBone", slotId: 7, targetSlotId: 3, boneName: "hand" }, apply);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(applied).toEqual([]);
    broken.reject(new Error("Missing source file"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // Those sent before the one still loading apply in the order they were sent; the rest wait for it.
    expect(applied).toEqual(["material paint", "effect sparks"]);
    model.resolve(() => undefined);
    await expect(preparation.whenReady([7])).rejects.toThrow('Assets broken for actor "Crate" failed: Missing source file');
    expect(applied).toEqual(["material paint", "effect sparks", "mesh model", "attachToBone"]);
    // What the loader's own errors call it.
    expect([...consumers]).toEqual(['actor "Crate"']);
    // The failure stays on record for readiness, and holds nothing sent afterwards back.
    preparation.receive(effect("smoke"), apply);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(applied).toEqual(["material paint", "effect sparks", "mesh model", "attachToBone", "effect smoke"]);
    await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
    expect(errors).toEqual(['Assets broken for actor "Crate" failed: Missing source file']);
    preparation.dispose();
  });

  it("reports a loader error that names the asset and its actor as it is, and an actor it was never told of as one", async () => {
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid], { consumer }) => { throw new AssetLoadError("load", guid, consumer, "Missing source file"); });
    preparation.receive({ type: "spawn", slotId: 7, actorGuid: "actor", classId: "Prop", actorName: "Crate" }, () => {});
    preparation.receive(mesh("model"), () => {});
    await expect(preparation.whenReady([7])).rejects.toThrow(/^Asset model requested by actor "Crate": Missing source file$/);
    expect(preparation.actorName(7)).toBe("Crate");
    // The slot's next actor never reads as the one before it.
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "actor" }, () => {});
    preparation.receive(mesh("model"), () => {});
    await expect(preparation.whenReady([7])).rejects.toThrow(/^Asset model requested by an actor: Missing source file$/);
    preparation.dispose();
  });

  it("keeps a slot's other assignments when applying one of them fails", async () => {
    const released: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => () => { released.push(guid); });
    const apply = (command: CommandMessage) => {
      if (command.type === "assignMesh") throw new Error("No such model");
      applied.push(command.type);
    };
    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "paint" }, apply);
    preparation.receive({ type: "attachToBone", slotId: 7, targetSlotId: 3, boneName: "hand" }, apply);
    await expect(preparation.whenReady([7])).rejects.toThrow("No such model");
    expect(applied).toEqual(["assignMaterial", "attachToBone"]);
    // What the failed assignment prepared is let go; what the applied one prepared stays held.
    expect(released).toEqual(["model"]);
    preparation.dispose();
    expect(released).toEqual(["model", "paint"]);
  });

  it("cancels a despawned consumer and releases late preparation without publishing it", async () => {
    const result = deferred<() => void>();
    let signal: AbortSignal | undefined;
    let released = false;
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async (_guids, options) => { signal = options.signal; return result.promise; });
    const apply = (command: CommandMessage) => { applied.push(command.type); };
    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "actor" }, apply);
    expect(signal?.aborted).toBe(true);
    result.resolve(() => { released = true; });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(applied).toEqual(["despawn"]);
    expect(released).toBe(true);
    await preparation.whenReady([7]);
    preparation.dispose();
  });

  it("bounds simultaneous source preparations and includes component resources", async () => {
    const first = deferred<() => void>();
    let active = 0;
    let peak = 0;
    const preparation = new CommandSourcePreparation({ concurrency: 1 });
    preparation.setLoader(async ([guid]) => {
      peak = Math.max(peak, ++active);
      if (guid === "first") await first.promise;
      active--;
      return () => undefined;
    });
    preparation.receive(mesh("first"), () => undefined);
    preparation.receive({ ...mesh("second"), slotId: 8 }, () => undefined);
    first.resolve(() => undefined);
    await preparation.whenReady();
    expect(peak).toBe(1);
    expect(commandSourceGuids({ ...mesh("model"), text3d: {
      text: "Label", size: 1, color: [1, 1, 1], alignment: "left", fontAssetGuid: "font",
    }, skybox: parseSkyboxProperties({ sky: "cubemap", faces: { px: "texture" } }) })).toEqual(["font", "model", "texture"]);
    preparation.dispose();
  });

  it("loads the Texture of a Sprite made from one, then applies the Sprite value", async () => {
    const loads: string[][] = [];
    const released: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    // A host knows assets by guid, which a Sprite made from a Texture has none of.
    preparation.setLoader(async (guids) => {
      loads.push([...guids]);
      if (!guids.every((guid) => guid === "robot-texture" || guid === "badge-texture")) throw new Error(`An asset that does not exist: ${guids.join()}`);
      return () => { released.push(...guids); };
    });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.meshAssetGuid ?? command.parts![0]!.meshAssetGuid!); };
    const part = { componentId: "badge", meshKind: "sprite", position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    preparation.receive({ ...mesh("texture-sprite:robot-texture"), meshKind: "sprite" }, apply);
    await preparation.whenReady([7]);
    preparation.receive({ type: "assignMesh", slotId: 7, meshAssetGuid: null, meshKind: null, parts: [{ ...part, meshAssetGuid: "texture-sprite:badge-texture" }] }, apply);
    await preparation.whenReady([7]);
    expect(loads).toEqual([["robot-texture"], ["badge-texture"]]);
    expect(applied).toEqual(["texture-sprite:robot-texture", "texture-sprite:badge-texture"]);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "robot" }, apply);
    expect(released).toEqual(["robot-texture", "badge-texture"]);
    preparation.dispose();
  });

  it("prepares the same sources once for every slot that needs them and releases them with the last slot", async () => {
    const model = deferred<() => void>();
    const loads: string[][] = [];
    const released: string[] = [];
    const applied: number[] = [];
    // One loader at a time: slots sharing the model load must not hold "other" back behind loads of their own.
    const preparation = new CommandSourcePreparation({ concurrency: 1 });
    preparation.setLoader(async (guids) => {
      loads.push([...guids]);
      if (guids[0] === "model") await model.promise;
      return () => { released.push(guids.join()); };
    });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.slotId); };
    for (const slotId of [7, 8, 9]) preparation.receive({ ...mesh("model"), slotId }, apply);
    preparation.receive({ ...mesh("other"), slotId: 10 }, apply);
    expect(loads).toEqual([["model"]]);
    model.resolve(() => undefined);
    await preparation.whenReady();
    expect(loads).toEqual([["model"], ["other"]]);
    expect([...applied].sort((a, b) => a - b)).toEqual([7, 8, 9, 10]);
    // A later slot joins the sources the others hold, without a load of its own.
    preparation.receive({ ...mesh("model"), slotId: 11 }, apply);
    expect(applied).toContain(11);
    expect(loads).toHaveLength(2);
    for (const slotId of [7, 8, 9]) preparation.receive({ type: "despawn", slotId, actorGuid: `actor-${slotId}` }, apply);
    expect(released).toEqual([]);
    preparation.receive({ type: "despawn", slotId: 11, actorGuid: "actor-11" }, apply);
    expect(released).toEqual(["model"]);
    preparation.dispose();
  });

  it("aborts a shared preparation only once every slot waiting on it is cancelled", async () => {
    const result = deferred<() => void>();
    let signal: AbortSignal | undefined;
    let released = 0;
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async (_guids, options) => { signal = options.signal; return result.promise; });
    const apply = (command: CommandMessage) => { applied.push(`${command.type} ${"slotId" in command ? command.slotId : ""}`); };
    preparation.receive(mesh("model"), apply);
    preparation.receive({ ...mesh("model"), slotId: 8 }, apply);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "first" }, apply);
    expect(signal?.aborted).toBe(false);
    preparation.receive({ type: "despawn", slotId: 8, actorGuid: "second" }, apply);
    expect(signal?.aborted).toBe(true);
    result.resolve(() => { released++; });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(applied).toEqual(["despawn 7", "despawn 8"]);
    expect(released).toBe(1);
    preparation.dispose();
  });

  it("loads again for an asset requested while the load its last requester cancelled is still winding down", async () => {
    // One loader per call: it settles only when told to, as a storage read that notices its abort late does.
    const calls: Array<{ signal: AbortSignal; load: ReturnType<typeof deferred<() => void>> }> = [];
    const errors: string[] = [];
    const applied: number[] = [];
    let released = 0;
    const preparation = new CommandSourcePreparation({ onError: (error) => errors.push(error.message) });
    preparation.setLoader((_guids, { signal }) => { const load = deferred<() => void>(); calls.push({ signal, load }); return load.promise; });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.slotId); };
    const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "actor" }, apply);
    preparation.receive({ ...mesh("model"), slotId: 8 }, apply);
    expect(calls.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    calls[0]!.load.reject(new Error("aborted"));
    await settled();
    // The load that wound down leaves its replacement shared.
    preparation.receive({ ...mesh("model"), slotId: 9 }, apply);
    expect(calls).toHaveLength(2);
    calls[1]!.load.resolve(() => { released++; });
    await preparation.whenReady();
    expect(applied).toEqual([8, 9]);
    expect(errors).toEqual([]);

    // Dropping every holder releases it once, and a cancelled load that still resolves releases its own.
    for (const slotId of [8, 9]) preparation.receive({ type: "despawn", slotId, actorGuid: `actor-${slotId}` }, apply);
    expect(released).toBe(1);
    preparation.receive({ ...mesh("model"), slotId: 10 }, apply);
    preparation.receive({ type: "despawn", slotId: 10, actorGuid: "actor-10" }, apply);
    preparation.receive({ ...mesh("model"), slotId: 11 }, apply);
    let late = 0;
    calls[3]!.load.resolve(() => { released++; });
    await preparation.whenReady([11]);
    calls[2]!.load.resolve(() => { late++; });
    await settled();
    expect([applied.at(-1), late, released]).toEqual([11, 1, 1]);
    preparation.dispose();
    expect(released).toBe(2);
  });

  it("waits for a free loader before it replaces a cancelled load", async () => {
    const calls: Array<ReturnType<typeof deferred<() => void>>> = [];
    const applied: number[] = [];
    const preparation = new CommandSourcePreparation({ concurrency: 1 });
    preparation.setLoader(() => { const load = deferred<() => void>(); calls.push(load); return load.promise; });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.slotId); };
    preparation.receive(mesh("model"), apply);
    preparation.receive({ type: "despawn", slotId: 7, actorGuid: "actor" }, apply);
    preparation.receive({ ...mesh("model"), slotId: 8 }, apply);
    expect(calls).toHaveLength(1);
    calls[0]!.reject(new Error("aborted"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);
    calls[1]!.resolve(() => undefined);
    await preparation.whenReady();
    expect(applied).toEqual([8]);
    preparation.dispose();
  });

  describe("after one of a slot's assignments fails", () => {
    function setup(options: { concurrency?: number } = {}) {
      const loads = new Map<string, ReturnType<typeof deferred<() => void>>>();
      const calls: string[] = [];
      const applied: string[] = [];
      const errors: string[] = [];
      const released: string[] = [];
      const preparation = new CommandSourcePreparation({ ...options, onError: (error) => errors.push(error.message) });
      preparation.setLoader(([guid]) => { calls.push(guid!); const load = deferred<() => void>(); loads.set(guid!, load); return load.promise; });
      const send = (command: CommandMessage) => {
        const apply = (prepared: CommandMessage) => {
          const slot = "slotId" in prepared && prepared.slotId !== 7 ? `@${prepared.slotId}` : "";
          if (prepared.type === "assignMesh") {
            if (prepared.meshAssetGuid === "broken") throw new Error("Broken model");
            applied.push(prepared.meshAssetGuid + slot);
          }
          else if (prepared.type === "assignMaterial") applied.push(prepared.materialAssetGuid + slot);
          else if (prepared.type === "assignParticle") applied.push(prepared.particleSystemGuid + slot);
          else applied.push(prepared.type + slot);
        };
        if (!preparation.receive(command, apply)) apply(command);
      };
      const settle = async (guid: string, failure?: string) => {
        if (failure) loads.get(guid)!.reject(new Error(failure));
        else loads.get(guid)!.resolve(() => { released.push(guid); });
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      };
      return { preparation, calls, applied, errors, released, send, settle };
    }
    const material = (guid: string, slotId = 7): CommandMessage => ({ type: "assignMaterial", slotId, materialAssetGuid: guid });
    const attach: CommandMessage = { type: "attachToBone", slotId: 7, targetSlotId: 3, boneName: "hand" };

    it("applies the slot's later commands and keeps reporting the failure until its own kind is assigned again", async () => {
      const { preparation, calls, applied, released, send, settle } = setup();
      send(material("bad"));
      await settle("bad", "Missing source file");
      send(mesh("model"));
      send(attach);
      expect(applied).toEqual([]);
      await settle("model");
      expect(applied).toEqual(["model", "attachToBone"]);
      await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
      expect(preparation.pendingSlotIds()).toEqual([7]);
      // The same assignment again tries its load again.
      send(material("bad"));
      expect(calls).toEqual(["bad", "model", "bad"]);
      await settle("bad");
      await preparation.whenReady([7]);
      expect(applied).toEqual(["model", "attachToBone", "bad"]);
      expect(preparation.pendingSlotIds()).toEqual([]);
      preparation.dispose();
      expect(released.sort()).toEqual(["bad", "model"]);
    });

    it.each([
      { name: "the failed one was sent first", order: ["material", "mesh"] },
      { name: "the failed one was sent last", order: ["mesh", "material"] },
    ])("still applies what was loading beside it, in order, when $name", async ({ order }) => {
      for (const settleFirst of ["material", "mesh"]) {
        const { preparation, applied, send, settle } = setup();
        for (const kind of order) send(kind === "mesh" ? mesh("model") : material("bad"));
        send(attach);
        send({ type: "assignParticle", slotId: 7, actorGuid: "actor", componentId: "flame", particleSystemGuid: "sparks", play: true });
        await settle("sparks");
        const fail = () => settle("bad", "Missing source file");
        if (settleFirst === "material") { await fail(); await settle("model"); }
        else { await settle("model"); await fail(); }
        expect(applied).toEqual(["model", "sparks", "attachToBone"]);
        await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
        preparation.dispose();
      }
    });

    it("keeps the rest of the slot when an assignment fails to apply, and releases its sources", async () => {
      const { preparation, applied, errors, released, send, settle } = setup();
      send(mesh("broken"));
      send(material("steel"));
      send(attach);
      await settle("steel");
      expect(applied).toEqual([]);
      await settle("broken");
      expect(applied).toEqual(["steel", "attachToBone"]);
      expect(released).toEqual(["broken"]);
      expect(errors).toEqual([expect.stringContaining("Broken model")]);
      await expect(preparation.whenReady([7])).rejects.toThrow("Broken model");
      preparation.dispose();
    });

    it("forgets the failure with the slot that despawns", async () => {
      const { preparation, applied, send, settle } = setup();
      send(material("bad"));
      send(mesh("model"));
      await settle("bad", "Missing source file");
      send({ type: "despawn", slotId: 7, actorGuid: "actor" });
      await settle("model");
      await preparation.whenReady();
      expect(applied).toEqual(["despawn"]);
      send(mesh("model"));
      await settle("model");
      await preparation.whenReady([7]);
      expect(applied).toEqual(["despawn", "model"]);
      preparation.dispose();
    });

    it("fails every slot that shares the load, and holds back none of them", async () => {
      const { preparation, calls, applied, errors, send, settle } = setup();
      send(material("bad"));
      send(material("bad", 8));
      send({ ...mesh("model"), slotId: 8 });
      await settle("bad", "Missing source file");
      await settle("model");
      expect(calls).toEqual(["bad", "model"]);
      expect(errors).toHaveLength(2);
      expect(applied).toEqual(["model@8"]);
      await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
      await expect(preparation.whenReady([8])).rejects.toThrow("Missing source file");
      // One of them tries again; the other's failure stands.
      send(material("bad", 8));
      await settle("bad");
      await preparation.whenReady([8]);
      expect(applied).toEqual(["model@8", "bad@8"]);
      await expect(preparation.whenReady([7])).rejects.toThrow("Missing source file");
      preparation.dispose();
    });
  });

  it("loads sources anew when their only preparation was aborted and has not settled yet", async () => {
    // A button's first hover and click: Hovered loads cold, the press shows Normal again, the release asks for Hovered.
    const loads: Array<{ signal: AbortSignal; result: ReturnType<typeof deferred<() => void>> }> = [];
    const errors: string[] = [];
    const applied: string[] = [];
    const preparation = new CommandSourcePreparation({ onError: (error) => { errors.push(error.message); } });
    preparation.setLoader(async ([guid], options) => {
      if (guid === "normal") return () => undefined;
      const result = deferred<() => void>();
      loads.push({ signal: options.signal, result });
      return result.promise;
    });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(`${command.meshAssetGuid} ${command.hasButton ? "new" : "old"}`); };
    preparation.receive(mesh("normal"), apply);
    await preparation.whenReady([7]);
    preparation.receive(mesh("hovered"), apply);
    preparation.receive(mesh("normal"), apply);
    expect(loads.map((load) => load.signal.aborted)).toEqual([true]);
    preparation.receive(mesh("hovered"), apply);
    // What the click's script changes re-emits the assignment with the same sources.
    preparation.receive({ ...mesh("hovered"), hasButton: true }, apply);
    expect(loads.map((load) => load.signal.aborted)).toEqual([true, false]);
    // The aborted loader call settles only now, after the release already asked again.
    loads[0].result.reject(new DOMException("signal is aborted without reason", "AbortError"));
    loads[1].result.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(applied).toEqual(["normal old", "normal old", "hovered new"]);
    expect(errors).toEqual([]);
    preparation.dispose();
  });

  it("applies a re-emitted assignment in place when the slot already holds its sources", async () => {
    const loads: string[][] = [];
    const released: string[] = [];
    const applied: Array<string | null | undefined> = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async (guids) => { loads.push([...guids]); return () => { released.push(guids.join()); }; });
    const apply = (command: CommandMessage) => { if (command.type === "assignMesh") applied.push(command.hasButton ? "button" : command.meshAssetGuid); };
    preparation.receive(mesh("model"), apply);
    await preparation.whenReady([7]);
    // A property write re-emits the whole assignment; same sources need no reload and no readiness wait.
    preparation.receive({ ...mesh("model"), hasButton: true }, apply);
    expect(applied).toEqual(["model", "button"]);
    expect(preparation.pendingSlotIds()).toEqual([]);
    expect(loads).toEqual([["model"]]);
    expect(released).toEqual([]);
    // A different source set still prepares cold and releases the held sources afterwards.
    preparation.receive(mesh("other"), apply);
    await preparation.whenReady([7]);
    expect(loads).toEqual([["model"], ["other"]]);
    expect(released).toEqual(["model"]);
    preparation.dispose();
    expect(released).toEqual(["model", "other"]);
  });

  it("keeps queue order for a same-source re-emission while the slot is still preparing", async () => {
    const material = deferred<() => void>();
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async ([guid]) => guid === "material" ? material.promise : () => undefined);
    const applied: string[] = [];
    const apply = (command: CommandMessage) => { applied.push(command.type); };
    preparation.receive(mesh("model"), apply);
    await preparation.whenReady([7]);
    preparation.receive({ type: "assignMaterial", slotId: 7, materialAssetGuid: "material" }, apply);
    preparation.receive(mesh("model"), apply);
    expect(applied).toEqual(["assignMesh"]);
    material.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(applied).toEqual(["assignMesh", "assignMaterial", "assignMesh"]);
    preparation.dispose();
  });

  it("passes exact font modes for cold commands and supersedes an incompatible mode for the same font", async () => {
    const first = deferred<() => void>();
    const received: Array<{ modes: string[]; signal: AbortSignal }> = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async (_guids, options) => {
      received.push({ modes: [...(options.fontModes?.get("font") ?? [])], signal: options.signal });
      return received.length === 1 ? first.promise : () => undefined;
    });
    const text2d: NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["text2d"]> = {
      text: "Label", fontAssetGuid: "font", renderer: "bitmap", size: 12, color: [1, 1, 1],
      outline: 0, outlineColor: [0, 0, 0], alignment: "left", verticalAlignment: "top",
      bold: false, italic: false, underline: false, wrapWidth: 0, wrapHeight: 0,
    };
    preparation.receive({ type: "assignMesh", slotId: 7, meshAssetGuid: null, text2d }, () => undefined);
    preparation.receive({ type: "assignMesh", slotId: 7, meshAssetGuid: null, text2d: { ...text2d, renderer: "msdf" } }, () => undefined);
    first.resolve(() => undefined);
    await preparation.whenReady([7]);
    expect(received.map(value => value.modes)).toEqual([["bitmap"], ["msdf"]]);
    expect(received[0].signal.aborted).toBe(true);
    preparation.dispose();
  });

  it.each([
    ["2DTextInputComponent", [["", ["bitmap"]]]], ["2DNumericInputComponent", [["", ["bitmap"]]]], ["2DDropdownComponent", [["", ["bitmap"]]]],
    ["2DSliderComponent", []],
  ])("asks for the Default Font's face for the label of a %s, if it has one", async (classId, expected) => {
    const received: unknown[] = [];
    const preparation = new CommandSourcePreparation();
    preparation.setLoader(async (_guids, options) => {
      received.push(...[...(options.fontModes ?? [])].map(([guid, modes]) => [guid, [...modes]]));
      return () => undefined;
    });
    preparation.receive({ type: "assignMesh", slotId: 7, meshAssetGuid: null, meshKind: "2dcontrol", parts: [{ componentId: "control", meshKind: "2dcontrol", meshAssetGuid: null, parentId: null,
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], uiControl: { classId, properties: parseUIControl2DProperties(classId) } }] }, () => undefined);
    await preparation.whenReady([7]);
    expect(received).toEqual(expected);
    preparation.dispose();
  });
});
