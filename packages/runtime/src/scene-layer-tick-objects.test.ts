import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, describe, expect, it } from "vitest";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null, position: [number, number, number] = [0, 0, 0]): SerializedComponent => ({
  id, classId, properties, parentId, transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
}) as SerializedComponent;
const actor = (id: string, x: number, y: number, components: SerializedComponent[], more: Partial<SerializedActor> = {}) =>
  createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components, ...more });

/** A HUD: a bar, a box of texts, a button that can have the focus with a label on a child of its own, and a picture. */
function hud() {
  const layer = createDefaultSceneLayer();
  layer.actors = [
    actor("meter", -200, 100, [component("bar", "2DProgressBarComponent", { width: 200, height: 20, value: 0.5 })], { classId: "Meter" }),
    actor("list", 200, 0, [component("box", "2DVerticalBoxComponent"), component("line-1", "2DTextComponent", { text: "First" }, "box"), component("line-2", "2DTextComponent", { text: "Second" }, "box")]),
    actor("menu", 0, -100, [component("face", "2DMaterialComponent", { tint: [1, 1, 1, 1] }), component("button", "2DButtonComponent", { focusInitial: true }, "face")]),
    actor("caption", 0, 0, [component("words", "2DTextComponent", { text: "Play" })], { parentId: "menu" }),
    actor("picture", 300, 200, [component("image", "2DTextureComponent", {})]),
  ];
  return layer;
}

/** Moves its bar in every tick while the test says so, as a script of a game does. */
const METER: CompiledScript = {
  assetGuid: "meter-script", classId: "Meter", parentClassId: "SceneLayerActor", anchors: [],
  source: `export function onTick(ctx) {
    const moving = globalThis.__meter; if (!moving || ctx.self.guid !== moving.guid) return;
    ctx.callComponentFunction(ctx.self.components[0], "setUIControlValue", { value: 0.2 + (moving.step++ % 2) * 0.5 });
  }`,
  entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
} as CompiledScript;
const meter = globalThis as { __meter?: { guid: string; step: number } };

async function playing() {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: hud() }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([METER]);
  runtime.realizePlayWorld();
  const layers = [runtime.createSceneLayer("hud")!, runtime.createSceneLayer("hud", 1)!];
  runtime.start();
  return { runtime, commands, layers };
}

describe("what a tick of a HUD makes in the game worker", () => {
  // Each limit is the count of the worker's whole tick, the check of each snapshot that only tests make included: one more object is over it.
  const count = async (moving: boolean) => {
    const { runtime, commands, layers } = await playing();
    let sent = 0;
    try {
      meter.__meter = moving ? { guid: `${layers[0]!.guid}:meter`, step: 0 } : undefined;
      const tick = () => { runtime.tick(); sent += commands.filter(({ type }) => type === "setUIControl2D").length; commands.length = 0; };
      for (let index = 0; index < 80; index += 1) tick();
      const made = [...tracedAllocations(tick, 16).objects].sort((a, b) => b[1] - a[1]);
      return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.map(([maker, count]) => `${count} ${maker}`).join("\n"), sent };
    } finally { runtime.stop(); meter.__meter = undefined; }
  };

  it("is few objects while nothing changes", async () => {
    const { count: made, makers, sent } = await count(false);
    expect(sent).toBe(0);
    expect(made, makers).toBeLessThanOrEqual(1075);
  }, 60_000);

  it("is few objects while a script moves a bar", async () => {
    const { count: made, makers, sent } = await count(true);
    expect(sent).toBeGreaterThan(100);
    expect(made, makers).toBeLessThanOrEqual(1133);
  }, 60_000);
});
