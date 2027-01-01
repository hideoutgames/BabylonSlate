import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor,
  createDefaultSceneSettings,
} from "@haptic/core";
import { createInProcessRuntime } from "./driver";

describe("ParticleComponent play-on-start", () => {
  it("prepares particles before presentation and starts them only after owner readiness", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      deferSceneModelsReady: true,
      playSceneGuid: "particle-scene",
      playScene: {
        name: "Particles",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("fx", "Sparks", {
            components: [
              {
                id: "particle-1",
                classId: "ParticleComponent",
                properties: {
                  particleSystemGuid: "sys-1",
                  playOnStart: true,
                  sortingLayer: "Foreground",
                  orderInLayer: 2,
                },
              },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    expect(
      commands.filter((command) => command.type === "assignParticle"),
    ).toEqual([
      {
        type: "assignParticle",
        slotId: expect.any(Number),
        actorGuid: "fx",
        componentId: "particle-1",
        particleSystemGuid: "sys-1",
        play: false,
        sortingLayer: "Foreground",
        orderInLayer: 2,
      },
    ]);
    expect(commands.filter((command) => command.type === "setParticlePlaying")).toEqual([]);
    const realized = commands.find((command) => command.type === "sceneRealized")!;
    runtime.notifySceneModelsReady(realized.sceneAssetGuid, realized.sceneLoadId);
    expect(commands.filter((command) => command.type === "setParticlePlaying")).toEqual([
      { type: "setParticlePlaying", actorGuid: "fx", componentId: "particle-1", playing: true, generation: 1 },
    ]);
    runtime.stop();
  });

  it("assigns without play when playOnStart is false", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Particles",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("fx", "Sparks", {
            components: [
              {
                id: "particle-1",
                classId: "ParticleComponent",
                properties: {
                  particleSystemGuid: "sys-1",
                  playOnStart: false,
                },
              },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    expect(
      commands.filter((command) => command.type === "assignParticle"),
    ).toEqual([
      expect.objectContaining({
        type: "assignParticle",
        particleSystemGuid: "sys-1",
        play: false,
      }),
    ]);
    runtime.stop();
  });

  it("leaves an effect a script stopped alone when the script moves its component", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: { name: "Particles", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("fx", "Sparks", { classId: "Torch", components: [{ id: "particle-1", classId: "ParticleComponent", properties: { particleSystemGuid: "sys-1" } }] }),
      ] },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ assetGuid: "torch-script", classId: "Torch", parentClassId: "Actor", anchors: [], source: `
export function onTick(ctx) {
  const flame = ctx.getComponentById(ctx.self, "particle-1");
  if (ctx.tickIndex === 1) ctx.callComponentFunction(flame, "stopParticles", {});
  ctx.setComponentTransform(flame, "position", { x: ctx.tickIndex, y: 0, z: 0 }, "relative");
}`, entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    runtime.stop();
    expect(commands.flatMap((command) => command.type === "assignParticle" ? ["assign"] : command.type === "setParticlePlaying" ? [command.playing ? "play" : "stop"]
      : command.type === "setComponentTransforms" ? ["move"] : [])).toEqual(["assign", "play", "move", "stop", "move", "move"]);
  });

  it("assigns every effect of an actor as it appears, then only the one whose property a script writes", async () => {
    const commands: CommandMessage[] = [];
    const particle = (id: string, playOnStart: boolean) => ({ id, classId: "ParticleComponent", properties: { particleSystemGuid: `sys-${id}`, playOnStart } });
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: { name: "Particles", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("fx", "Sparks", { classId: "Torch", components: [particle("flame", false), particle("smoke", true), particle("glow", true)] }),
      ] },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ assetGuid: "torch-script", classId: "Torch", parentClassId: "Actor", anchors: [], source: `
export function onTick(ctx) {
  if (ctx.tickIndex === 0) ctx.callComponentFunction(ctx.getComponentById(ctx.self, "flame"), "playParticles", {});
  const smoke = ctx.getComponentById(ctx.self, "smoke");
  if (ctx.tickIndex === 1) ctx.$setVariableOn(smoke, "orderInLayer", 4);
  if (ctx.tickIndex === 2) ctx.$setVariableOn(smoke, "particleSystemGuid", null);
}`, entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
    const assigned = () => commands.splice(0).flatMap((command) => command.type === "assignParticle"
      ? [[command.componentId, command.particleSystemGuid, command.orderInLayer]] : []);
    runtime.realizePlayWorld();
    expect(assigned()).toEqual([["flame", "sys-flame", 0], ["smoke", "sys-smoke", 0], ["glow", "sys-glow", 0]]);
    runtime.start();
    runtime.tick();
    expect(commands).toContainEqual(expect.objectContaining({ type: "setParticlePlaying", componentId: "flame", playing: true }));
    expect(assigned()).toEqual([]);
    runtime.tick();
    // The flame a script started and the glow keep playing.
    expect(assigned()).toEqual([["smoke", "sys-smoke", 4]]);
    runtime.tick();
    expect(assigned()).toEqual([["smoke", null, undefined]]);
    runtime.stop();
  });

  it.each([
    { name: "plays a new Particle System at once, whatever Play on Start says", playOnStart: false, before: "playParticles", property: "particleSystemGuid", value: "sys-2", after: true },
    { name: "plays a new Particle System on a component that was stopped", playOnStart: true, before: "stopParticles", property: "particleSystemGuid", value: "sys-2", after: true },
    { name: "keeps an effect a script started playing when another property is set", playOnStart: false, before: "playParticles", property: "orderInLayer", value: 4, after: true },
    { name: "leaves a stopped effect stopped when another property is set", playOnStart: true, before: "stopParticles", property: "retrigger", value: "restart", after: false },
  ])("$name", async ({ playOnStart, before, property, value, after }) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: { name: "Particles", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("fx", "Sparks", { classId: "Torch", components: [{ id: "flame", classId: "ParticleComponent", properties: { particleSystemGuid: "sys-1", playOnStart } }] }),
      ] },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ assetGuid: "torch-script", classId: "Torch", parentClassId: "Actor", anchors: [], source: `
export function onTick(ctx) {
  const flame = ctx.getComponentById(ctx.self, "flame");
  if (ctx.tickIndex === 0) ctx.callComponentFunction(flame, "${before}", {});
  if (ctx.tickIndex === 1) ctx.$setVariableOn(flame, "${property}", ${JSON.stringify(value)});
  if (ctx.tickIndex === 2) ctx.log("log", "playing", String(ctx.callComponentFunction(flame, "isParticlesPlaying", {}).playing));
}`, entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    runtime.stop();
    expect(commands.filter((command) => command.type === "assignParticle" && command.particleSystemGuid).at(-1)).toMatchObject({ [property]: value, play: after });
    expect(commands.flatMap((command) => command.type === "log" && command.category === "playing" ? [command.message] : [])).toEqual([String(after)]);
  });

  it("emits assignParticle with a null guid on destroy so Play teardown disposes", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Particles",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("fx", "Sparks", {
            components: [
              {
                id: "particle-1",
                classId: "ParticleComponent",
                properties: {
                  particleSystemGuid: "sys-1",
                  playOnStart: true,
                },
              },
            ],
          }),
        ],
      },
      sceneLibrary: {
        Other: {
          name: "Other",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [],
        },
      },
      sceneGuidByKey: { Other: "other-scene" },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    commands.length = 0;
    runtime.executeConsoleCommand("changescene Other");
    expect(
      commands.filter((command) => command.type === "assignParticle"),
    ).toEqual([
      expect.objectContaining({
        type: "assignParticle",
        actorGuid: "fx",
        componentId: "particle-1",
        particleSystemGuid: null,
      }),
    ]);
    runtime.stop();
  });
});
