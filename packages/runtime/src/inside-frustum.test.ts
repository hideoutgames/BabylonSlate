import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene } from "@haptic/core";
import { isPlayEngineCommandType, type CommandMessage } from "@haptic/bridge";
import { Actor, ActorComponent } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { InsideFrustumWatches } from "./inside-frustum";

function meshActor(guid: string, sceneLayerId: string | null = null) {
  const actor = new Actor({ classId: "Actor", guid, sceneLayerId });
  const component = new ActorComponent({ classId: "MeshComponent", guid: `${guid}-mesh`, variables: { meshKind: "box" } });
  actor.attachComponent(component);
  return { actor, component };
}

function watches(slots: Map<Actor, number>) {
  const commands: CommandMessage[] = [];
  const registry = new InsideFrustumWatches({ slot: (actor) => slots.get(actor), emit: (command) => commands.push(command) });
  return { registry, commands };
}

describe("InsideFrustumWatches", () => {
  it("asks the renderer once per component, on its first read, and reads false until a report covers the watch", () => {
    const crate = meshActor("crate");
    const barrel = meshActor("barrel");
    const { registry, commands } = watches(new Map([[crate.actor, 4], [barrel.actor, 7]]));
    expect(commands).toEqual([]);
    expect(registry.read(crate.component)).toBe(false);
    expect(registry.read(crate.component)).toBe(false);
    expect(registry.read(barrel.component)).toBe(false);
    expect(commands).toEqual([
      { type: "watchInsideFrustum", watchId: 0, serial: 1, slotId: 4, componentId: "crate-mesh" },
      { type: "watchInsideFrustum", watchId: 1, serial: 2, slotId: 7, componentId: "barrel-mesh" },
    ]);
    // Measured before the barrel's watch reached the renderer: the crate's answer counts, the barrel's waits.
    registry.apply(new Uint32Array([0b11]), 1);
    expect(registry.read(crate.component)).toBe(true);
    expect(registry.read(barrel.component)).toBe(false);
    registry.apply(new Uint32Array([0b10]), 2);
    expect(registry.read(crate.component)).toBe(false);
    expect(registry.read(barrel.component)).toBe(true);
    expect(commands).toHaveLength(2);
  });

  it("reads false without asking for a hidden actor or component, a Scene Layer actor and an actor with no visual", () => {
    const hiddenActor = meshActor("hidden-actor");
    hiddenActor.actor.setVariable("visible", false);
    const hiddenComponent = meshActor("hidden-component");
    hiddenComponent.component.setVariable("visible", false);
    const overlay = meshActor("overlay", "layer");
    const unslotted = meshActor("unslotted");
    const { registry, commands } = watches(new Map([[hiddenActor.actor, 0], [hiddenComponent.actor, 1], [overlay.actor, 2]]));
    registry.apply(new Uint32Array([0xffffffff]), 10);
    for (const entry of [hiddenActor, hiddenComponent, overlay, unslotted]) expect(registry.read(entry.component)).toBe(false);
    expect(commands).toEqual([]);
  });

  it("ends a slot's watches when it is released and reuses the id under a newer serial", () => {
    const first = meshActor("first");
    const second = meshActor("second");
    const slots = new Map([[first.actor, 3]]);
    const { registry, commands } = watches(slots);
    registry.read(first.component);
    registry.apply(new Uint32Array([1]), 1);
    expect(registry.read(first.component)).toBe(true);
    registry.releaseSlot(3);
    slots.delete(first.actor);
    slots.set(second.actor, 3);
    // A report sent before the renderer took the new watch still has the old watch's bit set.
    expect(registry.read(second.component)).toBe(false);
    expect(commands.at(-1)).toEqual({ type: "watchInsideFrustum", watchId: 0, serial: 2, slotId: 3, componentId: "second-mesh" });
    expect(registry.read(second.component)).toBe(false);
    registry.apply(new Uint32Array([0]), 2);
    expect(registry.read(second.component)).toBe(false);
    registry.apply(new Uint32Array([1]), 2);
    expect(registry.read(second.component)).toBe(true);
  });

  it("reaches scripts as the Mesh Component's Inside Frustum, and only the read component is watched", async () => {
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    scene.actors = [
      createActor("crate", "Crate", { classId: "CrateActor", components: [
        { id: "body", classId: "MeshComponent", properties: { meshKind: "box" } },
        { id: "lid", classId: "MeshComponent", properties: { meshKind: "box" } },
      ] }),
      createActor("idle", "Idle", { components: [{ id: "idle-mesh", classId: "MeshComponent", properties: { meshKind: "box" } }] }),
    ];
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, preferSoftwarePhysics: true, playScene: scene,
      onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "crate-script", classId: "CrateActor", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
        source: `export function onTick(ctx) {
          ctx.$setVariable("seen", ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "body"), "insideFrustum"));
        }`,
      }]);
      runtime.realizePlayWorld();
      runtime.start();
      const crate = runtime.getWorld().findActor("crate")!;
      const watched = () => commands.filter((command) => command.type === "watchInsideFrustum");
      expect(watched()).toEqual([]);
      runtime.tick();
      const [watch] = watched();
      expect(watch).toMatchObject({ watchId: 0, serial: 1, componentId: "body", slotId: expect.any(Number) });
      expect(isPlayEngineCommandType("watchInsideFrustum")).toBe(true);
      expect(crate.getVariable("seen")).toBe(false);
      runtime.applyInsideFrustum(new Uint32Array([1]), 1);
      runtime.tick();
      expect(crate.getVariable("seen")).toBe(true);
      runtime.applyInsideFrustum(new Uint32Array([0]), 1);
      runtime.tick();
      expect(crate.getVariable("seen")).toBe(false);
      expect(watched()).toHaveLength(1);
    } finally {
      runtime.stop();
    }
  });
});
