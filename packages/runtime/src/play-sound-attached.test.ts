import { afterEach, describe, expect, it } from "vitest";
import type { CommandMessage, VoiceOffset } from "@haptic/bridge";
import { createActor, createDefaultSceneLayer, createDefaultSceneSettings, type SerializedActor, type SerializedComponent, type SerializedTransform } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const QUARTER = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
const pose = (x: number, rotation: SerializedTransform["rotation"] = [0, 0, 0, 1], size = 1): SerializedTransform =>
  ({ position: [x, 0, 0], rotation, scale: [size, size, size] });

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });

/**
 * A Hero at (10, 0, 0), turned a quarter about Y and twice as large, with a muzzle one unit along its own X. `script` is
 * its Begin Play; `tick` runs one frame and returns the sound commands sent since the last.
 */
async function play(script: string, options: { layer?: boolean } = {}) {
  const commands: CommandMessage[] = [];
  const muzzle = { id: "muzzle", classId: "StaticMeshComponent", properties: {}, transform: pose(1) } as SerializedComponent;
  const hero: SerializedActor = { ...createActor("hero", "Hero", { classId: "Hero", components: [muzzle] }), transform: pose(10, [QUARTER.x, QUARTER.y, QUARTER.z, QUARTER.w], 2) };
  const layer = createDefaultSceneLayer();
  if (options.layer) layer.actors = [hero];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), sceneLayerLibrary: { hud: layer },
    playScene: { name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
      ...(options.layer ? [] : [hero]), createActor("other", "Other", { classId: "Other" }),
    ] },
  });
  stop = () => runtime.stop();
  await runtime.loadScripts([{
    assetGuid: "hero", classId: "Hero", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }, { name: "onTick", event: "onTick", isAsync: false }],
    source: `export function onBeginPlay(ctx) { const muzzle = ctx.getComponentById(ctx.self, "muzzle"); ctx.$setVariable("sound", ${script}); }
      export function onTick(ctx) { if (ctx.$getVariable("disarm")) ctx.removeComponent(ctx.getComponentById(ctx.self, "muzzle"));
        if (ctx.$getVariable("late")) ctx.$setVariable("lateSound", ctx.playSoundAttached("late", ctx.$getVariable("target"))); }`,
  }, { assetGuid: "other", classId: "Other", parentClassId: "Actor", anchors: [], entryPoints: [], source: "" }]);
  runtime.start();
  runtime.realizePlayWorld();
  if (options.layer) runtime.createSceneLayer("hud");
  runtime.tick();
  const world = runtime.getWorld();
  const sounds = () => commands.splice(0).filter((command) => command.type === "playSound" || command.type === "stopSound" || command.type === "setVoiceOffset");
  const actor = world.getActors().find((entry) => entry.classId === "Hero")!;
  return {
    runtime, sounds, hero: actor, muzzle: actor.components.find((entry) => entry.guid === "muzzle")!,
    tick: () => { runtime.tick(); return sounds(); },
  };
}

const place = (offset: VoiceOffset | null | undefined) => offset && [offset.x, offset.y, offset.z].map((value) => Math.round(value * 1e6) / 1e6 + 0);

describe("Play Sound Attached", () => {
  it("plays at the actor that runs it, which the audio host follows, when nothing is connected", async () => {
    const { sounds, tick, hero } = await play('ctx.playSoundAttached("shot")');
    const [started] = sounds();
    expect(started).toMatchObject({ type: "playSound", assetGuid: "shot", volume: 1, emitterActorGuid: "hero" });
    expect(started).not.toHaveProperty("emitterOffset");
    hero.transform.position.x = 50;
    expect(tick()).toEqual([]);
  });

  it("follows a child component: its place and turn on the actor, sent again only when it moves there", async () => {
    const { sounds, tick, hero, muzzle } = await play('ctx.playSoundAttached("shot", muzzle, { x: 0, y: 3, z: 0 })');
    const [started] = sounds();
    // The actor's scale of 2 reaches both the muzzle and the offset from it; its turn is the host's to apply.
    expect(started?.type === "playSound" && place(started.emitterOffset)).toEqual([2, 6, 0]);
    hero.transform.position.x = -400;
    expect(tick()).toEqual([]);
    muzzle.transform.position.x = 4;
    Object.assign(muzzle.transform.rotation, QUARTER);
    const [moved, ...rest] = tick();
    expect(rest).toEqual([]);
    expect(moved).toMatchObject({ type: "setVoiceOffset", voiceId: "script:1", offset: { qy: expect.closeTo(Math.SQRT1_2, 9), qw: expect.closeTo(Math.SQRT1_2, 9) } });
    expect(moved?.type === "setVoiceOffset" && place(moved.offset)).toEqual([8, 6, 0]);
    expect(tick()).toEqual([]);
  });

  it.each([
    // The muzzle is 2 along the turned actor's own X, which is the world's (10, 0, -2).
    ["Keep Relative Offset", [4, 0, 0]],
    ["Keep World Position", [0, 0, -9]],
    ["Snap to Target", [2, 0, 0]],
  ])("reads Location as %s does", async (type, expected) => {
    const { sounds, tick, muzzle } = await play(`ctx.playSoundAttached("shot", muzzle, { x: 1, y: 0, z: 0 }, ${JSON.stringify(type)})`);
    const [started] = sounds();
    expect(started?.type === "playSound" && place(started.emitterOffset)).toEqual(expected);
    // Each goes on with the muzzle from there.
    muzzle.transform.position.y = 5;
    const [moved] = tick();
    expect(moved?.type === "setVoiceOffset" && place(moved.offset)).toEqual([expected[0], 10, expected[2]]);
  });

  it.each([[true, { type: "stopSound", voiceId: "script:1" }], [false, { type: "setVoiceOffset", voiceId: "script:1", offset: null }]])(
    "with Stop When Attached to Destroyed %s, a destroyed component ends the sound or leaves it where it was", async (stops, expected) => {
      const { sounds, tick, hero } = await play(`ctx.playSoundAttached("shot", muzzle, null, "Snap to Target", ${stops})`);
      sounds();
      hero.setVariable("disarm", true);
      expect(tick()).toEqual([expected]);
      expect(tick()).toEqual([]);
    });

  it.each([[true, [{ type: "stopSound", voiceId: "script:1" }]], [false, []]])(
    "with Stop When Attached to Destroyed %s, the actor destroyed ends the sound or leaves it to the host, which holds its last place", async (stops, expected) => {
      const { runtime, sounds, tick, hero } = await play(`ctx.playSoundAttached("shot", muzzle, null, undefined, ${stops})`);
      sounds();
      runtime.getWorld().destroyActor(hero.guid);
      expect(tick()).toEqual(expected);
    });

  it("belongs to the actor it is attached to, whoever plays it, and plays nothing on what is destroyed", async () => {
    const { sounds, tick, hero } = await play('(() => { const other = ctx.getActorOfClass("Other"); ctx.$setVariable("target", other); const sound = ctx.playSoundAttached("shot", other); ctx.destroyActor(other); return sound; })()');
    expect(sounds()).toEqual([expect.objectContaining({ type: "playSound", assetGuid: "shot", emitterActorGuid: "other" }), { type: "stopSound", voiceId: "script:1" }]);
    hero.setVariable("late", true);
    expect(tick()).toEqual([]);
    expect(hero.getVariable("lateSound")).toEqual({ Id: 0 });
  });

  it("is heard from the actor's own place on a Scene Layer, and still ends with its component", async () => {
    const { sounds, tick, hero } = await play('ctx.playSoundAttached("shot", muzzle, { x: 9, y: 9, z: 0 })', { layer: true });
    const [started] = sounds();
    expect(started).toMatchObject({ type: "playSound", assetGuid: "shot" });
    expect(started).not.toHaveProperty("emitterOffset");
    hero.setVariable("disarm", true);
    expect(tick()).toEqual([{ type: "stopSound", voiceId: "script:1" }]);
  });

  it("runs from a graph with its pins' defaults: the actor, no offset, and a stop when it is destroyed", async () => {
    const registry = createDefaultNodeRegistry(), commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    stop = () => runtime.stop();
    await runtime.loadScripts([compileClassScript({ registry, classId: "Speaker", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "play", "audio.playAttached", { "default:asset": "shot" })],
      edges: [wire("begin", "execOut", "play", "execIn")] } })]);
    const actor = runtime.spawnScriptedActor({ classId: "Speaker" })!;
    runtime.start();
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([expect.objectContaining({ assetGuid: "shot", volume: 1, emitterActorGuid: actor.guid })]);
    runtime.getWorld().destroyActor(actor.guid);
    runtime.tick();
    expect(commands.filter((command) => command.type === "stopSound")).toHaveLength(1);
  });
});
