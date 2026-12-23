import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createMeshComponent } from "@haptic/core";
import { Actor, ClassRegistry, World } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { createActorHostBindings } from "./runtime-host-actors";

function bindings(world: World) {
  const stopAudio = vi.fn();
  return {
    stopAudio,
    host: createActorHostBindings({
      world: () => world,
      stopped: () => false,
      scripts: () => ({ bindInterfaceHandlers: () => {} }),
      audioParticles: { stopAudio, stopParticles: () => {} },
      tweens: { cancelInvalid: () => {} },
      classAssetGuids: new Map(),
      demandAssetCatalog: false,
      assetPreloads: { acquire: vi.fn(), release: vi.fn(), releaseOwner: vi.fn(), transferOwner: vi.fn(), getState: vi.fn() },
      blocks: { hold: vi.fn() },
      spawn: () => null,
      prepareSpawn: () => null,
      finishSpawn: () => null,
      continueSimulation: () => undefined,
      slot: () => undefined,
      emit: () => {},
      componentAdded: () => {},
      componentRemoved: () => {},
    }),
  };
}

describe("Destroy Actor", () => {
  it("acts on the referenced actor, never on a successor that reuses its guid", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const { host, stopAudio } = bindings(world);
    const original = world.spawnActorNow(new Actor({ classId: "Door", guid: "door" }));
    host.destroyActor!(original);
    world.flushPending();
    expect(original.destroyed).toBe(true);

    // Same-scene reloads and Save Game ids reuse guids.
    const successor = world.spawnActorNow(new Actor({ classId: "Door", guid: "door" }));
    host.destroyActor!(original);
    world.flushPending();
    expect(successor.destroyed).toBe(false);
    expect(world.findActor("door")).toBe(successor);
    expect(stopAudio).toHaveBeenCalledTimes(1);
  });
});

describe("Add Component", () => {
  type MeshAssignment = Extract<CommandMessage, { type: "assignMesh" }>;
  /** A Prop with one box mesh whose script runs `tick` on Tick or `begin` on Begin Play; returns the commands sent for it since the Scene was realized. */
  async function play(script: { tick?: string; begin?: string }, ticks: number) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "level",
      playScene: { ...createDefaultScene(), actors: [createActor("prop", "Prop", { classId: "Prop", components: [createMeshComponent("mesh-1", "box")] })] },
      onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Prop", assetGuid: "prop-class", anchors: [],
        source: `let ticks = 0;\nexport function begin(ctx) { ${script.begin ?? ""} }\nexport function tick(ctx) { ticks++; ${script.tick ?? ""} }`,
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "tick", event: "onTick", isAsync: false }] }]);
      await runtime.realizePlayWorld();
      runtime.start();
      for (let tick = 0; tick < ticks; tick++) runtime.tick();
    } finally { runtime.stop(); }
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    const meshes = commands.filter((command): command is MeshAssignment => command.type === "assignMesh" && command.actorGuid === "prop");
    return { commands, meshes, drawn: (assignment: MeshAssignment | undefined) => assignment?.parts?.map((part) => part.meshKind) ?? [assignment?.meshKind] };
  }

  it("draws a component added on Tick without waiting for a property write", async () => {
    const { meshes, drawn } = await play({ tick: `if (ticks === 2) ctx.addComponent(ctx.self, "LightComponent");` }, 4);
    // The Scene's realization sent the box; the added light follows once, with it.
    expect(meshes.map(drawn)).toEqual([["box"], ["box", "light:point"]]);
  });

  it.each([
    ["OutlineComponent", "setActorOutlines"],
    ["Light2DComponent", "setLights2D"],
    ["DecalComponent", "setDecals"],
  ] as const)("sends an added %s as %s", async (classId, type) => {
    const { commands } = await play({ tick: `if (ticks === 2) ctx.addComponent(ctx.self, "${classId}");` }, 4);
    const sent = commands.filter((command) => command.type === type);
    expect(sent.length).toBeGreaterThan(0);
    expect(JSON.stringify(sent.at(-1))).toContain("rt-");
  });

  it("draws a component added on Begin Play, after the actor was first sent", async () => {
    const { meshes, drawn } = await play({ begin: `ctx.addComponent(ctx.self, "LightComponent");` }, 1);
    expect(drawn(meshes.at(-1))).toEqual(["box", "light:point"]);
  });

  it("leaves nothing drawn of a component added and removed in the same Tick", async () => {
    const { meshes, drawn } = await play({ tick: `if (ticks === 2) ctx.removeComponent(ctx.addComponent(ctx.self, "LightComponent"));` }, 4);
    expect(drawn(meshes.at(-1))).toEqual(["box"]);
  });
});
