import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { PARTICLE_TRANSIENT_EFFECT_BUDGET, createActor, createDefaultSceneLayer, createDefaultSceneSettings, type RuntimeAssetCatalogEntry } from "@haptic/core";
import { createInProcessRuntime } from "./driver";

const catalog: RuntimeAssetCatalogEntry[] = [
  { guid: "sparks", name: "Sparks", type: "ParticleSystem", path: "assets/Sparks.particles.hasset", dependencies: [], requiredDependencies: [] },
  { guid: "hero-texture", name: "Hero", type: "Texture", path: "assets/Hero.texture.hasset", dependencies: [], requiredDependencies: [] },
];

/** A Hero whose Begin Play runs `body` (the effects it spawns are logged by guid). */
async function session(body: string[], commands: CommandMessage[], options: { demand?: boolean } = {}) {
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: catalog,
    // A Class catalog makes the host load assets on demand.
    ...(options.demand ? { classAssetGuids: { Hero: "hero-script" } } : {}),
    playScene: { name: "Test", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
      createActor("hero", "Hero", { classId: "Hero", transform: { position: [10, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }),
    ] },
    onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([{ assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [],
    source: ["export function onBeginPlay(ctx) {", ...body, "}"].join("\n"),
    entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] }]);
  runtime.start();
  runtime.realizePlayWorld();
  runtime.tick();
  return runtime;
}

const logged = (commands: CommandMessage[], category: string) =>
  commands.flatMap((command) => (command.type === "log" && command.category === category ? [command.message] : []));
const assignments = (commands: CommandMessage[]) =>
  commands.filter((command): command is Extract<CommandMessage, { type: "assignParticle" }> => command.type === "assignParticle");
/** The generation of the latest Play sent for the actor (Play on Start can wait for owner admission). */
const lastPlay = (commands: CommandMessage[], actorGuid: string) => commands.flatMap((command) =>
  (command.type === "assignParticle" && command.actorGuid === actorGuid && command.play) ||
  (command.type === "setParticlePlaying" && command.actorGuid === actorGuid && command.playing)
    ? [command.generation!] : []).at(-1)!;

describe("Spawn Particles", () => {
  it("spawns an effect that plays at once, hands back its actor in the same frame and destroys itself when it ends", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session([
      'const effect = ctx.spawnParticlesAtLocation("sparks", { x: 1, y: 2, z: 3 }, { pitch: 0, yaw: 90, roll: 0 }, { x: 2, y: 2, z: 2 }, true);',
      'ctx.log("log", "effect", effect.guid);',
      'ctx.log("log", "position", `${effect.transform.position.x},${effect.transform.position.y},${effect.transform.position.z}`);',
    ], commands);
    const [guid] = logged(commands, "effect");
    expect(logged(commands, "position")).toEqual(["1,2,3"]);
    const effect = runtime.getWorld().findActor(guid!)!;
    expect(effect.classId).toBe("Actor");
    expect(effect.transform.scale).toEqual({ x: 2, y: 2, z: 2 });
    const assignment = assignments(commands).find((command) => command.actorGuid === guid)!;
    expect(assignment).toMatchObject({ particleSystemGuid: "sparks" });
    // Playing by the end of the frame it spawned in.
    expect(lastPlay(commands, guid!)).toBeGreaterThan(0);
    runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: guid!, componentId: assignment.componentId,
      generation: lastPlay(commands, guid!), reason: "finished" });
    runtime.tick();
    expect(runtime.getWorld().findActor(guid!)).toBeUndefined();
    expect(commands.some((command) => command.type === "despawn" && command.actorGuid === guid)).toBe(true);
    runtime.stop();
  });

  it.each(["onBeginPlay", "onTick"])("takes a parameter, a burst and Stop in the frame %s spawned it", async (event) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: catalog,
      particleParameterCatalog: { sparks: [{ name: "Heat", type: "float", defaultValue: [1] }] },
      playScene: { name: "Test", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [createActor("hero", "Hero", { classId: "Hero" })] },
      onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([{ assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [], source: `
export function ${event}(ctx) {
  const effect = ctx.spawnParticlesAtLocation("sparks", { x: 1, y: 2, z: 3 });
  const particle = ctx.getComponent(effect, "ParticleComponent");
  ctx.callComponentFunction(particle, "setParticleFloatParameter", { name: "Heat", value: 7 });
  ctx.callComponentFunction(particle, "emitParticleBurst", { count: 5, slot: -1 });
  ctx.callComponentFunction(particle, "stopParticles", {});
}`, entryPoints: [{ name: event, event, isAsync: false }] }]);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.stop();
    const effect = assignments(commands)[0]!.actorGuid;
    expect(commands.flatMap((command) => !("actorGuid" in command) || command.actorGuid !== effect ? []
      : command.type === "setParticlePlaying" ? [command.playing ? "play" : "stop"]
      : command.type === "setParticleParameter" ? [`${command.name} ${command.value}`]
      : command.type === "emitParticleBurst" ? [`burst ${command.count}`] : [])).toEqual(["play", "Heat 7", "burst 5", "stop"]);
  });

  it("keeps an effect without Auto Destroy, and ignores a stale report", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session([
      'ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }, undefined, undefined, false).guid);',
      'ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }).guid);',
    ], commands);
    const [kept, stale] = logged(commands, "effect");
    for (const guid of [kept!, stale!]) {
      const assignment = assignments(commands).find((command) => command.actorGuid === guid)!;
      runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: guid, componentId: assignment.componentId,
        generation: lastPlay(commands, guid) - (guid === stale ? 1 : 0), reason: "finished" });
    }
    runtime.tick();
    expect(runtime.getWorld().findActor(kept!)).toBeDefined();
    expect(runtime.getWorld().findActor(stale!)).toBeDefined();
    runtime.stop();
  });

  it("attaches to an actor and its bone, and when the parent goes, stops, detaches at its world place and drains", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session([
      'const effect = ctx.spawnParticlesAttached("sparks", ctx.self, "hand_r", { x: 0, y: 1, z: 0 }, undefined, true);',
      'ctx.log("log", "effect", effect.guid);',
    ], commands);
    const [guid] = logged(commands, "effect");
    const world = runtime.getWorld();
    const effect = world.findActor(guid!)!;
    expect(effect.getVariable("parentId")).toBe("hero");
    expect(commands.some((command) => command.type === "attachToBone" && command.boneName === "hand_r")).toBe(true);
    const assignment = assignments(commands).find((command) => command.actorGuid === guid)!;
    const generation = lastPlay(commands, guid!);
    commands.length = 0;
    world.destroyActor("hero");
    runtime.tick();
    expect(world.findActor("hero")).toBeUndefined();
    expect(effect.destroyed).toBe(false);
    expect(effect.getVariable("parentId")).toBeNull();
    expect(effect.transform.position).toEqual({ x: 10, y: 1, z: 0 });
    expect(commands).toEqual(expect.arrayContaining([
      { type: "setParticlePlaying", actorGuid: guid, componentId: assignment.componentId, playing: false },
    ]));
    // Only the renderer knows where the bone is: it keeps the effect there, told before the parent's visual goes.
    const letGo = commands.findIndex((command) => command.type === "attachToBone");
    expect(commands[letGo]).toEqual({ type: "attachToBone", slotId: assignment.slotId, targetSlotId: null, boneName: "", keepPlace: true });
    expect(commands.findIndex((command) => command.type === "despawn")).toBeGreaterThan(letGo);
    runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: guid!, componentId: assignment.componentId,
      generation, reason: "stopped" });
    runtime.tick();
    expect(world.findActor(guid!)).toBeUndefined();
    runtime.stop();
  });

  it("removes an effect kept without Auto Destroy once its parent goes, or the budget takes it, though it had finished", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: catalog,
      playScene: { name: "Test", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [createActor("hero", "Hero", { classId: "Hero" }), createActor("tree", "Tree", { classId: "Actor" })] },
      onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([{ assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [], source: `
export function onTick(ctx) {
  const tree = ctx.getAllActorsOfClass("Actor").find((actor) => actor.guid === "tree");
  const kept = (name, effect) => { ctx.self[name] = effect; ctx.log("log", name, effect.guid); };
  if (ctx.tickIndex === 0) {
    kept("oldest", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }, undefined, undefined, false));
    kept("done", ctx.spawnParticlesAttached("sparks", tree, "", { x: 0, y: 0, z: 0 }, undefined, false));
    kept("replayed", ctx.spawnParticlesAttached("sparks", tree, "", { x: 0, y: 0, z: 0 }, undefined, false));
  }
  if (ctx.tickIndex === 2) ctx.callComponentFunction(ctx.getComponent(ctx.self.replayed, "ParticleComponent"), "playParticles", {});
  if (ctx.tickIndex === 4) for (let i = 0; i < ${PARTICLE_TRANSIENT_EFFECT_BUDGET}; i += 1) ctx.spawnParticlesAtLocation("sparks", { x: i, y: 0, z: 0 });
}`, entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const [oldest, done, replayed] = ["oldest", "done", "replayed"].map((name) => logged(commands, name)[0]!);
    const report = (guid: string, reason: "finished" | "stopped") => runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: guid,
      componentId: assignments(commands).find((command) => command.actorGuid === guid)!.componentId, generation: lastPlay(commands, guid), reason });
    const world = runtime.getWorld();
    runtime.tick();
    for (const guid of [oldest!, done!, replayed!]) report(guid, "finished");
    runtime.tick();
    expect([oldest, done, replayed].map((guid) => Boolean(world.findActor(guid!)))).toEqual([true, true, true]);
    world.destroyActor("tree");
    runtime.tick();
    runtime.tick();
    // The one that plays again drains first.
    expect([done, replayed].map((guid) => Boolean(world.findActor(guid!)))).toEqual([false, true]);
    report(replayed!, "stopped");
    runtime.tick();
    expect(world.findActor(replayed!)).toBeUndefined();
    expect(world.findActor(oldest!)).toBeUndefined();
    runtime.stop();
  });

  it("spawns nothing for a guid that is not a Particle System, warning once", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session([
      'ctx.log("log", "effect", String(ctx.spawnParticlesAtLocation("hero-texture", { x: 0, y: 0, z: 0 })));',
      'ctx.log("log", "effect", String(ctx.spawnParticlesAtLocation("hero-texture", { x: 0, y: 0, z: 0 })));',
      'ctx.log("log", "effect", String(ctx.spawnParticlesAtLocation("", { x: 0, y: 0, z: 0 })));',
      'ctx.log("log", "effect", String(ctx.spawnParticlesAttached("sparks", null, "", { x: 0, y: 0, z: 0 })));',
    ], commands);
    expect(logged(commands, "effect")).toEqual(["null", "null", "null", "null"]);
    expect(logged(commands, "particles").filter((message) => message.startsWith("particle.unknown_system"))).toHaveLength(2);
    expect(assignments(commands).filter((command) => command.particleSystemGuid === "hero-texture")).toEqual([]);
    runtime.stop();
  });

  it("stops the oldest effects beyond the budget and warns once", async () => {
    const commands: CommandMessage[] = [];
    const extra = 3;
    const runtime = await session([
      `for (let i = 0; i < ${PARTICLE_TRANSIENT_EFFECT_BUDGET + extra}; i += 1) ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: i, y: 0, z: 0 }).guid);`,
    ], commands);
    const guids = logged(commands, "effect");
    expect(guids).toHaveLength(PARTICLE_TRANSIENT_EFFECT_BUDGET + extra);
    const stopped = commands.flatMap((command) => (command.type === "setParticlePlaying" && !command.playing ? [command.actorGuid] : []));
    expect(stopped).toEqual(guids.slice(0, extra));
    expect(logged(commands, "particles").filter((message) => message.startsWith("particle.transient_budget"))).toHaveLength(1);
    runtime.stop();
  });

  it("returns the effect at once and plays a Particle System its owner did not load once it loads", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session(['ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }).guid);'], commands,
      { demand: true });
    try {
      const [guid] = logged(commands, "effect");
      expect(runtime.getWorld().findActor(guid!)).toBeDefined();
      expect(assignments(commands).filter((command) => command.actorGuid === guid)).toEqual([]);
      const request = commands.find((command): command is Extract<CommandMessage, { type: "assetPreload" }> => command.type === "assetPreload")!;
      expect(request).toMatchObject({ assetGuids: ["sparks"], ownerId: guid });
      expect(logged(commands, "Assets")).toEqual([
        'Particle System "Sparks" is Soft (Load on Demand) and was not loaded with this Class; it applies to Particle System on Particle of actor "Actor"' +
        // The message names the actor, as every asset message does; a spawned effect's actor is called Actor.
        ' when loaded. Set it to Hard (Load With Owner), or load it first with Load Asset (Async), to have it ready at once.',
      ]);
      runtime.setAssetLoadStates([{ guid: "sparks", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      for (let index = 0; index < 12; index++) await Promise.resolve();
      runtime.tick();
      expect(assignments(commands).find((command) => command.actorGuid === guid)).toMatchObject({ particleSystemGuid: "sparks", play: true });
    } finally { runtime.stop(); }
  });

  it.each([true, false])("obeys a Stop while its Particle System still loads (Auto Destroy %s)", async (autoDestroy) => {
    const commands: CommandMessage[] = [];
    const runtime = await session([
      `const effect = ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }, undefined, undefined, ${autoDestroy});`,
      'ctx.log("log", "effect", effect.guid);',
      'ctx.callComponentFunction(ctx.getComponent(effect, "ParticleComponent"), "stopParticles", {});',
    ], commands, { demand: true });
    try {
      const [guid] = logged(commands, "effect");
      const request = commands.find((command): command is Extract<CommandMessage, { type: "assetPreload" }> => command.type === "assetPreload")!;
      runtime.setAssetLoadStates([{ guid: "sparks", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      for (let index = 0; index < 12; index++) await Promise.resolve();
      runtime.tick();
      const plays = commands.filter((command) => "actorGuid" in command && command.actorGuid === guid &&
        ((command.type === "assignParticle" && command.particleSystemGuid !== null && command.play !== false) || (command.type === "setParticlePlaying" && command.playing)));
      expect(plays).toEqual([]);
      // With nothing on screen there is no drain to wait for.
      expect(runtime.getWorld().findActor(guid!) === undefined).toBe(autoDestroy);
      expect(assignments(commands).some((command) => command.actorGuid === guid && command.particleSystemGuid !== null)).toBe(!autoDestroy);
    } finally { runtime.stop(); }
  });

  it("ends the effect when its Particle System fails to load", async () => {
    const commands: CommandMessage[] = [];
    const runtime = await session(['ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }).guid);'], commands,
      { demand: true });
    try {
      const [guid] = logged(commands, "effect");
      const request = commands.find((command): command is Extract<CommandMessage, { type: "assetPreload" }> => command.type === "assetPreload")!;
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: false, error: "Sparks is damaged" });
      for (let index = 0; index < 12; index++) await Promise.resolve();
      runtime.tick();
      expect(runtime.getWorld().findActor(guid!)).toBeUndefined();
      expect(commands.some((command) => command.type === "log" && command.severity === "error" &&
        command.message.startsWith('Particle System "Sparks" failed to load'))).toBe(true);
    } finally { runtime.stop(); }
  });

  it("puts an effect in the Scene Layer of the script that spawns it, or of the actor it is attached to", async () => {
    const commands: CommandMessage[] = [];
    const layerActor = (id: string, classId: string) => createActor(id, id, { classId });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: catalog,
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [layerActor("score", "Score"), layerActor("bar", "SceneLayerActor")] } },
      playScene: { name: "Test", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("hero", "Hero", { classId: "Hero" }),
      ] },
      onCommand: (command) => commands.push(command) });
    const spawns = (classId: string, parentClassId: string, body: string) => ({ assetGuid: `${classId}-script`, classId, parentClassId, anchors: [],
      source: `export function onTick(ctx) { if (ctx.self.done) return; ctx.self.done = true;\n${body} }`,
      entryPoints: [{ name: "onTick", event: "onTick" as const, isAsync: false }] });
    await runtime.loadScripts([
      spawns("Score", "SceneLayerActor", `
        ctx.log("log", "loose", ctx.spawnParticlesAtLocation("sparks", { x: 30, y: 40, z: 0 }).guid);
        ctx.log("log", "on-hero", ctx.spawnParticlesAttached("sparks", ctx.getAllActorsOfClass("Hero")[0], "").guid);`),
      spawns("Hero", "Actor", `
        const bar = ctx.getAllActorsOfClass("SceneLayerActor").find((actor) => actor.guid.endsWith(":bar"));
        ctx.log("log", "on-bar", ctx.spawnParticlesAttached("sparks", bar, "", { x: 5, y: 0, z: 0 }).guid);`),
    ]);
    runtime.start();
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud")!;
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    const effect = (category: string) => runtime.getWorld().findActor(logged(commands, category)[0]!)!;
    expect(["loose", "on-bar", "on-hero"].map((name) => [effect(name).sceneLayerId, effect(name).classId])).toEqual([
      [layer.guid, "SceneLayerActor"], [layer.guid, "SceneLayerActor"], [null, "Actor"],
    ]);
    const spawned = (guid: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> => command.type === "spawn" && command.actorGuid === guid);
    expect(spawned(effect("loose").guid)).toMatchObject({ sceneLayerId: layer.guid });
    expect(lastPlay(commands, effect("on-bar").guid)).toBeGreaterThan(0);
    // The layer takes its effects with it.
    const ended = [effect("loose"), effect("on-bar")];
    runtime.removeSceneLayer(layer.guid);
    runtime.tick();
    expect(ended.map((actor) => runtime.getWorld().findActor(actor.guid))).toEqual([undefined, undefined]);
    expect(effect("on-hero")).toBeDefined();
    runtime.stop();
  });

  it("ends an effect of a Scene Layer that stayed through a Scene change", async () => {
    const commands: CommandMessage[] = [];
    const scene = () => ({ name: "Test", viewportMode: "3d" as const, settings: createDefaultSceneSettings(), folders: [], actors: [] });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: catalog, playSceneGuid: "test",
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("score", "Score", { classId: "Score" })] } },
      playScene: scene(), sceneLibrary: { next: scene() }, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([{ assetGuid: "score-script", classId: "Score", parentClassId: "SceneLayerActor", anchors: [],
      source: 'export function onBeginPlay(ctx) { ctx.log("log", "effect", ctx.spawnParticlesAtLocation("sparks", { x: 0, y: 0, z: 0 }).guid); }',
      entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] }]);
    runtime.start();
    await runtime.realizePlayWorld();
    runtime.createSceneLayer("hud");
    runtime.tick();
    const [guid] = logged(commands, "effect");
    await runtime.changeSceneAsync("next");
    runtime.tick();
    expect(runtime.getWorld().findActor(guid!)).toBeDefined();
    runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: guid!, componentId: assignments(commands).find((command) => command.actorGuid === guid)!.componentId,
      generation: lastPlay(commands, guid!), reason: "finished" });
    runtime.tick();
    expect(runtime.getWorld().findActor(guid!)).toBeUndefined();
    runtime.stop();
  });
});
