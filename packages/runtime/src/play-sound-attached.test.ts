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
        if (ctx.$getVariable("doomed")) ctx.destroyActor(ctx.self);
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
    runtime, commands, sounds, hero: actor, muzzle: (actor ? actor.components.find((entry) => entry.guid === "muzzle") : undefined)!,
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
    const { sounds, tick, hero, muzzle } = await play('ctx.playSoundAttached("shot", muzzle, "", { x: 0, y: 3, z: 0 })');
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
    const { sounds, tick, muzzle } = await play(`ctx.playSoundAttached("shot", muzzle, "", { x: 1, y: 0, z: 0 }, null, ${JSON.stringify(type)})`);
    const [started] = sounds();
    expect(started?.type === "playSound" && place(started.emitterOffset)).toEqual(expected);
    // Each goes on with the muzzle from there.
    muzzle.transform.position.y = 5;
    const [moved] = tick();
    expect(moved?.type === "setVoiceOffset" && place(moved.offset)).toEqual([expected[0], 10, expected[2]]);
  });

  it.each([[true, { type: "stopSound", voiceId: "script:1" }], [false, { type: "setVoiceOffset", voiceId: "script:1", offset: null }]])(
    "with Stop When Attached to Destroyed %s, a destroyed component ends the sound or leaves it where it was", async (stops, expected) => {
      const { sounds, tick, hero } = await play(`ctx.playSoundAttached("shot", muzzle, "", null, null, "Snap to Target", ${stops})`);
      sounds();
      hero.setVariable("disarm", true);
      expect(tick()).toEqual([expected]);
      expect(tick()).toEqual([]);
    });

  it.each([[true, [{ type: "stopSound", voiceId: "script:1" }]], [false, []]])(
    "with Stop When Attached to Destroyed %s, the actor destroyed ends the sound or leaves it to the host, which holds its last place", async (stops, expected) => {
      const { runtime, sounds, tick, hero } = await play(`ctx.playSoundAttached("shot", muzzle, "", null, null, undefined, ${stops})`);
      sounds();
      runtime.getWorld().destroyActor(hero.guid);
      expect(tick()).toEqual(expected);
    });

  it("belongs to the actor it is attached to, whoever plays it, and plays nothing on what is destroyed", async () => {
    const { sounds, tick, hero } = await play('(() => { const other = ctx.getActorOfClass("Other"); ctx.$setVariable("target", other); const sound = ctx.playSoundAttached("shot", other, "", null, null, undefined, true); ctx.destroyActor(other); return sound; })()');
    expect(sounds()).toEqual([expect.objectContaining({ type: "playSound", assetGuid: "shot", emitterActorGuid: "other" }), { type: "stopSound", voiceId: "script:1" }]);
    hero.setVariable("late", true);
    expect(tick()).toEqual([]);
    expect(hero.getVariable("lateSound")).toEqual({ Id: 0 });
  });

  it("turns by Rotation as Location Type reads Location: on the component, in the world, or not at all", async () => {
    // Half a turn about Y. The actor has a quarter turn of its own, which the host applies.
    const turned = async (type: string) => {
      const { sounds } = await play(`ctx.playSoundAttached("shot", muzzle, "", null, { pitch: 0, yaw: 180, roll: 0 }, ${JSON.stringify(type)})`);
      const [started] = sounds();
      stop?.();
      const offset = started?.type === "playSound" ? started.emitterOffset! : null;
      return offset && Math.round(2 * Math.atan2(offset.qy, offset.qw) * 180 / Math.PI);
    };
    expect([Math.abs((await turned("Keep Relative Offset"))!), await turned("Keep World Position"), await turned("Snap to Target")]).toEqual([180, 90, 0]);
  });

  it("names the Bone for the host, which knows where that is: the offset is from the bone, and a point in the world stays one", async () => {
    const bone = async (type: string) => {
      const { sounds, tick, muzzle } = await play(`ctx.playSoundAttached("shot", muzzle, " Hand ", { x: 1, y: 2, z: 3 }, null, ${JSON.stringify(type)})`);
      const [started] = sounds();
      // The component moving does not move the bone.
      muzzle.transform.position.x = 4;
      expect(tick()).toEqual([]);
      stop?.();
      return started?.type === "playSound" ? [started.emitterBone, place(started.emitterOffset), place(started.emitterWorld)] : null;
    };
    // The actor is twice its size.
    expect(await bone("Keep Relative Offset")).toEqual(["Hand", [2, 4, 6], undefined]);
    expect(await bone("Keep World Position")).toEqual(["Hand", undefined, [1, 2, 3]]);
    expect(await bone("Snap to Target")).toEqual(["Hand", undefined, undefined]);
  });

  it("says where its actor was as it was played, for one destroyed before the sound can start", async () => {
    const { sounds } = await play('(() => { ctx.setActorLocation(ctx.self, { x: 70, y: 0, z: 0 }); const sound = ctx.playSoundAttached("shot", muzzle); ctx.destroyActor(ctx.self); return sound; })()');
    const [started, ...rest] = sounds();
    expect(started?.type === "playSound" && [place(started.emitterPlace), place(started.emitterOffset)]).toEqual([[70, 0, 0], [2, 0, 0]]);
    expect(started).toMatchObject({ emitterPlace: { qy: expect.closeTo(Math.SQRT1_2, 9), qw: expect.closeTo(Math.SQRT1_2, 9) } });
    // Nothing stops it, unless Stop When Attached to Destroyed is on.
    expect(rest).toEqual([]);
  });

  it.each([["goes on", false], ["ends", true]])("leaves a sound that %s where its actor went, when that is destroyed", async (_what, stops) => {
    const { runtime, hero, commands } = await play(`ctx.playSoundAttached("shot", muzzle, "", null, null, undefined, ${stops})`);
    hero.transform.position.x = 400;
    hero.setVariable("doomed", true);
    runtime.tick();
    const gone = commands.filter((command) => command.type === "despawn");
    expect(gone).toHaveLength(1);
    const left = gone[0]!.place;
    if (stops) expect(left).toBeUndefined();
    else expect(left).toMatchObject({ x: 400, y: 0, z: 0, qy: expect.closeTo(Math.SQRT1_2, 9) });
  });

  it("is heard from the actor's own place on a Scene Layer, and still ends with its component", async () => {
    const { sounds, tick, hero } = await play('ctx.playSoundAttached("shot", muzzle, "", { x: 9, y: 9, z: 0 }, null, undefined, true)', { layer: true });
    const [started] = sounds();
    expect(started).toMatchObject({ type: "playSound", assetGuid: "shot" });
    expect(started).not.toHaveProperty("emitterOffset");
    hero.setVariable("disarm", true);
    expect(tick()).toEqual([{ type: "stopSound", voiceId: "script:1" }]);
  });

  it("runs from a graph with its pins' defaults: the actor, no offset, and on where that was once it is destroyed", async () => {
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
    expect(commands.filter((command) => command.type === "stopSound" || command.type === "setVoiceOffset")).toEqual([]);
  });
});
