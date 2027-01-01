import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createMeshComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { cloneCommandValue } from "./plain-data";
import type { CompiledScript, ScriptContext } from "./script-host";

/** A lamp with a mesh and a point light, whose Event Tick runs `edit`. */
async function lamp(edit: (ctx: ScriptContext, light: unknown) => void) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playScene: { ...createDefaultScene(), actors: [createActor("lamp", "Lamp", { classId: "Lamp", components: [
      createMeshComponent("post", "cylinder"), { id: "glow", classId: "LightComponent", properties: { lightKind: "point", intensity: 1, range: 400, color: [1, 1, 1] } }] })] },
  });
  (globalThis as { __lamp?: typeof edit }).__lamp = edit;
  await runtime.loadScripts([{ assetGuid: "lamp.class", classId: "Lamp", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) { globalThis.__lamp(ctx, ctx.getComponentById(ctx.self, "glow")); }`, entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] } as CompiledScript]);
  runtime.realizePlayWorld();
  runtime.start();
  return { runtime, commands, tick: () => { commands.length = 0; runtime.tick(); return commands.filter((command) => command.type === "setLight" || command.type === "assignMesh"); } };
}

describe("light properties written in Play", () => {
  it("send the light alone, once a tick with everything written to it, and nothing while they hold", async () => {
    let step = 0;
    const { runtime, tick } = await lamp((ctx, light) => {
      if (step < 2) { ctx.$setVariableOn(light as never, "intensity", 2 + step); ctx.$setVariableOn(light as never, "color", { x: 1, y: 0.5, z: 0 }); }
      // Written back, and to what it already is: neither is a change by the end of the tick.
      if (step === 2) { ctx.$setVariableOn(light as never, "intensity", 9); ctx.$setVariableOn(light as never, "intensity", 3); }
      if (step === 3) ctx.$setVariableOn(light as never, "castShadows", true);
    });
    try {
      expect(tick()).toEqual([{ type: "setLight", slotId: expect.any(Number), componentId: "glow", light: expect.objectContaining({ intensity: 2, color: [1, 0.5, 0], range: 400, enabled: true, castShadows: false }) }]);
      step = 1;
      expect(tick()).toEqual([expect.objectContaining({ type: "setLight", light: expect.objectContaining({ intensity: 3, color: [1, 0.5, 0] }) })]);
      step = 2;
      expect(tick()).toEqual([]);
      step = 3;
      expect(tick()).toEqual([expect.objectContaining({ type: "setLight", light: expect.objectContaining({ intensity: 3, castShadows: true }) })]);
      expect(tick()).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("send the actor's assignment for what is not the light's own: its visibility", async () => {
    let hide = false;
    const { runtime, tick } = await lamp((ctx, light) => { if (hide) { ctx.$setVariableOn(light as never, "intensity", 5); ctx.$setVariableOn(light as never, "visible", false); hide = false; } });
    try {
      expect(tick()).toEqual([]);
      hide = true;
      // The assignment carries the intensity too, so nothing is left to send after it.
      const sent = tick();
      expect(sent.map((command) => command.type)).toEqual(["assignMesh"]);
      expect(sent[0]).toMatchObject({ parts: [{ componentId: "post" }, { componentId: "glow", light: { intensity: 5, enabled: false } }] });
    } finally { runtime.stop(); }
  });
});

describe("cloneCommandValue", () => {
  it("copies what structuredClone copies, live transform vectors as their values", async () => {
    const { runtime } = await lamp(() => {});
    try {
      const { position } = runtime.getWorld().findActor("lamp")!.transform;
      const value = { kind: "line", start: position, list: [1, { x: 2 }], flag: true, none: null, missing: undefined, typed: new Float32Array([1, 2]), map: new Map([["a", 1]]) };
      const copy = cloneCommandValue(value);
      expect(copy).toEqual(structuredClone(value));
      position.x = 40;
      (value.list[1] as { x: number }).x = 9;
      expect(copy.start).toEqual({ x: 0, y: 0, z: 0 });
      expect(copy.list).toEqual([1, { x: 2 }]);
    } finally { runtime.stop(); }
  });
});
