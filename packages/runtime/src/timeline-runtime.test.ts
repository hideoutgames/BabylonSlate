import { describe, expect, it, vi } from "vitest";
import {
  createDefaultTimelineClipAsset,
  createTimelineClip,
  quatRotateVector,
  rotatorToQuat,
  timelineClipAssetCatalogEntry,
  type SerializedTimelineClip,
  type TimelineClipAssetCatalogEntry,
  type TimelineKey,
} from "@haptic/core";
import { ClassRegistry, EngineObject, ObjectCollector, TimelineClipInstance, TimelineObject, World, type Actor } from "@haptic/object-model";
import { TimelineRuntime, timelineClipControl, timelineClipState, timelineProxyControl } from "./timeline-runtime";

const key = (id: string, Time: number, Value: unknown): TimelineKey => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });

function setup(clipOverrides: Partial<SerializedTimelineClip> = {}) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const door = world.createActor({ classId: "Actor", guid: "door", variables: { visible: true, Glow: 1 } });
  const light = world.createComponent({ classId: "LightComponent", guid: "light", variables: { intensity: 1, color: [1, 1, 1] } });
  door.attachComponent(light);
  world.spawnActorNow(door);
  const owner = new EngineObject({ classId: "Scene", guid: "scene" });
  const teleportActor = vi.fn();
  const refreshComponent = vi.fn();
  let clips: SerializedTimelineClip[] = [];
  const fired: Array<[string, unknown[]]> = [];
  // With the object each fired on: a clip, or the Timeline that re-fires it.
  const firedOn: Array<[EngineObject, string, unknown[]]> = [];
  const listeners = new Map<string, (values: unknown[]) => void>();
  const ensureClipClass = vi.fn();
  const ensureTimelineClass = vi.fn();
  const release = vi.fn();
  const runtime = new TimelineRuntime({
    clipsFor: (candidate) => (candidate === owner ? { documentGuid: "level", clips } : undefined),
    ensureClipClass,
    ensureTimelineClass,
    fireDispatcher: (target, name, values) => {
      firedOn.push([target, name, [...values]]);
      if (target instanceof TimelineObject) return;
      fired.push([name, [...values]]);
      listeners.get(name)?.([...values]);
    },
    release,
    ownedActor: (_owner, id) => (id === "door" ? door : null),
    findActor: (guid) => world.findActor(guid),
    component: (actor: Actor, id) => actor.components.find((entry) => entry.guid === id) ?? null,
    teleportActor,
    refreshComponent,
    clipAsset: () => undefined,
    register: vi.fn(),
    warn: vi.fn(),
  });
  const clip: SerializedTimelineClip = {
    ...createTimelineClip("intro", "Intro"),
    length: 2,
    objects: [{ id: "o", actorId: "door", tracks: [
      { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("a", 0, { x: 0, y: 0, z: 0 }), key("b", 2, { x: 4, y: 0, z: 0 })] },
      { id: "vis", target: { kind: "visible", property: "visible" }, valueType: "bool", keys: [key("v", 1, false)] },
      { id: "glow", target: { kind: "variable", property: "Glow" }, valueType: "float", keys: [key("g0", 0, 0), key("g1", 2, 10)] },
      { id: "col", target: { kind: "component", componentId: "light", property: "color" }, valueType: "color", keys: [key("c", 0, { x: 1, y: 0, z: 0, w: 1 })] },
    ] }],
    ...clipOverrides,
  };
  clips = [clip];
  return {
    runtime, owner, door, light, teleportActor, refreshComponent, fired, firedOn, listeners, ensureClipClass, ensureTimelineClass, release,
    clip: runtime.clip(owner, "intro")!,
  };
}

describe("TimelineRuntime", () => {
  it("plays a clip, writing transforms, visibility, variables and component properties", () => {
    const { runtime, owner, door, light, clip, teleportActor, refreshComponent } = setup();
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    expect(door.transform.position).toMatchObject({ x: 2, y: 0, z: 0 });
    expect(door.getVariable("visible")).toBe(false);
    expect(door.getVariable("Glow")).toBe(5);
    // A three-channel colour stays three channels.
    expect(light.getVariable("color")).toEqual([1, 0, 0]);
    expect(teleportActor).toHaveBeenCalledWith(door);
    expect(refreshComponent).toHaveBeenCalledWith(light, "color");
    runtime.advance(5, [owner], () => true);
    expect(clip.playback).toMatchObject({ time: 2, playing: false });
  });

  it("drives a Scene Layer actor's Visibility from its Visible track: Visible or Collapsed, restored to Visible", () => {
    const { runtime, owner, door, clip } = setup();
    door.sceneLayerId = "layer";
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    expect(door.getVariable("visibility")).toBe("collapsed");
    // Its `visible` is what its layout draws: the track never writes it.
    expect(door.getVariable("visible")).toBe(true);
  });

  it("refreshes a component only while its track changes the value, not while a key holds it", () => {
    const { runtime, owner, light, clip, refreshComponent } = setup({ length: 4, objects: [{ id: "o", actorId: "door", tracks: [
      { id: "int", target: { kind: "component", componentId: "light", property: "intensity" }, valueType: "float", keys: [key("i0", 0, 1), key("i1", 2, 3)] },
    ] }] });
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    expect(light.getVariable("intensity")).toBe(2);
    expect(refreshComponent).toHaveBeenCalledTimes(1);
    runtime.advance(1, [owner], () => true);
    expect(refreshComponent).toHaveBeenCalledTimes(2);
    // Past the last key the value holds at 3.
    runtime.advance(1, [owner], () => true);
    runtime.advance(0.5, [owner], () => true);
    expect(light.getVariable("intensity")).toBe(3);
    expect(refreshComponent).toHaveBeenCalledTimes(2);
  });

  it("holds a camera's field of view to 1 to 179 degrees, whatever a track gives it", () => {
    const { runtime, owner, light, clip } = setup({ length: 4, objects: [{ id: "o", actorId: "door", tracks: [
      { id: "fov", target: { kind: "component", componentId: "light", property: "fieldOfView" }, valueType: "float", keys: [key("f0", 0, -20), key("f1", 2, 220)] },
    ] }] });
    (light as { classId: string }).classId = "CameraComponent";
    runtime.play(clip);
    const seen = [0.1, 0.9, 1].map((step) => { runtime.advance(step, [owner], () => true); return light.getVariable("fieldOfView"); });
    expect(seen).toEqual([1, 100, 179]);
  });

  it("holds a Portal's Width to its least size, however small a track makes it", () => {
    const { runtime, owner, light, clip } = setup({ length: 4, objects: [{ id: "o", actorId: "door", tracks: [
      { id: "wide", target: { kind: "component", componentId: "light", property: "width" }, valueType: "float", keys: [key("w0", 0, 200), key("w1", 2, 0)] },
    ] }] });
    (light as { classId: string }).classId = "PortalComponent";
    runtime.play(clip);
    const seen = [1, 1, 1].map((step) => { runtime.advance(step, [owner], () => true); return light.getVariable("width"); });
    expect(seen).toEqual([100, 1, 1]);
  });

  it("auto plays once its owner can run, and waits while it cannot", () => {
    const { runtime, owner, clip, door } = setup({ autoPlay: true });
    runtime.advance(0.5, [owner], () => false);
    expect(clip.playback.playing).toBe(false);
    runtime.advance(0.5, [owner], () => true);
    expect(clip.playback).toMatchObject({ playing: true, time: 0.5 });
    expect(door.transform.position.x).toBe(1);
  });

  it("asks no owner whether it may run while no loaded copy has a clip, and asks again once one does", () => {
    const { runtime, owner, clip } = setup({ autoPlay: true });
    const layer = new EngineObject({ classId: "SceneLayer:hud", guid: "layer" });
    const canRun = vi.fn<(candidate: EngineObject) => boolean>(() => true);
    runtime.remove(owner);
    runtime.advance(0.5, [layer], canRun);
    runtime.advance(0.5, [layer], canRun);
    expect(canRun).not.toHaveBeenCalled();
    expect(clip.playback.playing).toBe(false);

    // The Scene loads again with its clip: both copies are asked, and the new clip auto plays.
    runtime.advance(0.5, [layer, owner], canRun);
    expect(canRun.mock.calls.map(([candidate]) => candidate)).toEqual([layer, owner]);
    expect(runtime.clip(owner, "intro")!.playback).toMatchObject({ playing: true, time: 0.5 });

    canRun.mockClear();
    runtime.remove(owner);
    runtime.advance(0.5, [layer], canRun);
    expect(canRun).not.toHaveBeenCalled();
  });

  it("restores the animated values when a Restore clip finishes", () => {
    const { runtime, owner, clip, door, light } = setup({ whenFinished: "restore" });
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    expect(door.getVariable("Glow")).toBe(5);
    runtime.advance(1, [owner], () => true);
    expect(door.transform.position.x).toBe(0);
    expect(door.getVariable("visible")).toBe(true);
    expect(door.getVariable("Glow")).toBe(1);
    expect(light.getVariable("color")).toEqual([1, 1, 1]);
  });

  it.each(["Stop", "Set Position"] as const)("restores what the game set while the clip lay still after %s, and what was there before the clip for the rest", (still) => {
    const { runtime, owner, clip, door, light } = setup({ whenFinished: "restore" });
    door.transform.position = { x: 9, y: 0, z: 0 };
    if (still === "Stop") {
      runtime.play(clip);
      runtime.advance(1.5, [owner], () => true);
      runtime.stop(clip);
    } else runtime.setPosition(clip, 1.5);
    // Another place for the door; nothing touches its light or its Glow.
    door.transform.position = { x: 0, y: 7, z: 0 };
    runtime.play(clip);
    // What the game sets while the clip plays or is paused is not what was there before it.
    runtime.advance(0.25, [owner], () => true);
    runtime.pause(clip);
    door.transform.position = { x: 100, y: 0, z: 0 };
    runtime.play(clip);
    runtime.advance(2, [owner], () => true);
    expect(clip.playback.playing).toBe(false);
    expect(door.transform.position).toMatchObject({ x: 0, y: 7, z: 0 });
    expect(door.getVariable("Glow")).toBe(1);
    expect(door.getVariable("visible")).toBe(true);
    expect(light.getVariable("color")).toEqual([1, 1, 1]);
  });

  it.each(["never played", "ended and restored"] as const)("restores what was there before a Stop of a clip that %s", (before) => {
    const { runtime, owner, clip, door, light } = setup({ whenFinished: "restore" });
    door.transform.position = { x: 9, y: 0, z: 0 };
    if (before === "ended and restored") {
      runtime.play(clip);
      runtime.advance(2, [owner], () => true);
      expect(door.transform.position.x).toBe(9);
    }
    // It shows the clip's start, which is not what was there before the clip.
    runtime.stop(clip);
    expect(door.transform.position.x).toBe(0);
    runtime.play(clip);
    runtime.advance(2, [owner], () => true);
    expect(door.transform.position.x).toBe(9);
    expect(door.getVariable("Glow")).toBe(1);
    expect(light.getVariable("color")).toEqual([1, 1, 1]);
  });

  it("stops at the start once a reverse play has ended or is paused, and holds an Auto Play clip paused before its first step", () => {
    const { runtime, owner, clip, door } = setup();
    runtime.setPosition(clip, 1);
    runtime.play(clip, true);
    runtime.advance(2, [owner], () => true);
    expect(clip.playback).toMatchObject({ time: 0, playing: false });
    runtime.stop(clip);
    expect([clip.playback.time, door.transform.position.x]).toEqual([0, 0]);
    runtime.play(clip, true);
    runtime.advance(0.5, [owner], () => true);
    runtime.pause(clip);
    runtime.stop(clip);
    expect(clip.playback.time).toBe(0);

    const waiting = setup({ autoPlay: true });
    waiting.runtime.pause(waiting.clip);
    waiting.runtime.advance(0.5, [waiting.owner], () => true);
    expect(waiting.clip.playback).toMatchObject({ time: 0, playing: false });
    waiting.runtime.play(waiting.clip);
    waiting.runtime.advance(0.5, [waiting.owner], () => true);
    expect(waiting.clip.playback.time).toBe(0.5);
  });

  it("reads a clip whose Scene or Scene Layer is gone as not playing, at 0", () => {
    const { runtime, owner, clip } = setup();
    runtime.play(clip);
    runtime.advance(0.5, [owner], () => true);
    expect(["playing", "position", "length"].map((field) => timelineClipState(clip, field))).toEqual([true, 0.5, 2]);
    runtime.remove(owner);
    expect(["playing", "reversed", "position", "length", "playRate"].map((field) => timelineClipState(clip, field))).toEqual([false, false, 0, 0, 0]);
  });

  it("pauses, stops at the start, sets the position, plays in reverse and ends with its owner", () => {
    const { runtime, owner, clip, door, release } = setup();
    runtime.play(clip);
    runtime.advance(0.5, [owner], () => true);
    runtime.pause(clip);
    runtime.advance(1, [owner], () => true);
    expect(clip.playback.time).toBe(0.5);
    runtime.setPosition(clip, 1.5);
    expect(door.transform.position.x).toBe(3);
    runtime.play(clip, true);
    runtime.advance(0.5, [owner], () => true);
    expect(timelineClipState(clip, "position")).toBe(1);
    expect(timelineClipState(clip, "reversed")).toBe(true);
    // Stop while reversing returns to the end.
    runtime.stop(clip);
    expect(door.transform.position.x).toBe(4);
    expect(timelineClipState(clip, "playing")).toBe(false);
    runtime.playFromStart(clip);
    expect(clip.playback).toMatchObject({ time: 0, direction: 1, playing: true });
    runtime.stop(clip);
    expect(door.transform.position.x).toBe(0);
    runtime.setPlayRate(clip, 2);
    runtime.setPlayRate(clip, -3);
    expect(timelineClipState(clip, "playRate")).toBe(-3);
    timelineClipControl(runtime, clip, "setPlayRate", { playRate: 2 });
    runtime.play(clip);
    runtime.advance(0.25, [owner], () => true);
    expect(clip.playback.time).toBe(0.5);
    owner.destroyed = true;
    runtime.advance(0.1, [], () => true);
    expect(clip.destroyed).toBe(true);
    expect(release).toHaveBeenCalledWith(clip);
    expect(runtime.clip(owner, "intro")).toBeNull();
  });

  it("plays backwards at a Play Rate below 0, from the end a Once clip starts at, and a Reverse node turns that around", () => {
    const { runtime, owner, clip, door, fired } = setup({ playRate: -1, autoPlay: true, eventTracks: [["Early", 0.5], ["Late", 1.5]].map(([name, time]) => ({ id: String(name), name: String(name), inputs: [], keys: [{ id: `${name}-key`, time: Number(time), values: {} }] })) });
    const step = (dt: number) => { runtime.advance(dt, [owner], () => true); return door.transform.position.x; };
    const beats = () => fired.splice(0).map(([name]) => name);
    // Auto Play: from the end to the start, its events in reverse order.
    expect([step(0.5), step(1), step(1), clip.playback.playing]).toEqual([3, 1, 0, false]);
    expect(beats()).toEqual(["Late", "Early", "On_Finished"]);
    // Reverse plays such a clip forwards, and a rate that changes meanwhile turns it around where it is.
    runtime.play(clip, true);
    expect([step(0.75), timelineClipState(clip, "reversed")]).toEqual([1.5, true]);
    runtime.setPlayRate(clip, 1);
    expect(step(0.5)).toBe(0.5);
    expect(beats()).toEqual(["Early", "Early"]);
    // Stop goes to the end it came from: that of a clip that plays backwards.
    runtime.stop(clip);
    expect(clip.playback.time).toBe(2);
    runtime.setPlayRate(clip, -1);
    runtime.playFromStart(clip);
    expect([clip.playback.time, step(0.5)]).toEqual([2, 3]);
  });

  it.each(["loop", "pingPong"] as const)("starts a %s clip that plays backwards at its end, by Auto Play, Play, Reverse and Play From Start, and after a Stop", (loopMode) => {
    const keys = { eventTracks: [["Start", 0], ["Early", 0.5], ["End", 2]].map(([name, time]) => ({ id: String(name), name: String(name), inputs: [], keys: [{ id: `${name}-key`, time: Number(time), values: {} }] })) };
    const auto = setup({ playRate: -1, autoPlay: true, loopMode, ...keys });
    const begin = ({ runtime, owner, clip, fired }: typeof auto) => {
      fired.length = 0;
      runtime.advance(0.25, [owner], () => true);
      const first = [clip.playback.time, ...fired.map(([name]) => name)];
      runtime.advance(1.5, [owner], () => true);
      return [...first, clip.playback.time, ...fired.slice(first.length - 1).map(([name]) => name)];
    };
    const backwards = [1.75, "End", 0.25, "Early"];
    expect(begin(auto)).toEqual(backwards);
    // Paused, it goes on from where it is. Stopped, it starts over, also when it was paused or plays the other way now.
    auto.runtime.pause(auto.clip);
    auto.runtime.play(auto.clip);
    expect(auto.clip.playback.time).toBe(0.25);
    auto.runtime.pause(auto.clip);
    auto.runtime.stop(auto.clip);
    auto.runtime.play(auto.clip);
    expect(begin(auto)).toEqual(backwards);
    auto.runtime.playFromStart(auto.clip);
    expect(begin(auto)).toEqual(backwards);
    auto.runtime.stop(auto.clip);
    auto.runtime.setPlayRate(auto.clip, 1);
    auto.runtime.play(auto.clip);
    expect(begin(auto)).toEqual([0.25, "Start", 1.75, "Early"]);
    const reversed = setup({ loopMode, ...keys });
    reversed.runtime.play(reversed.clip, true);
    expect(begin(reversed)).toEqual(backwards);
    // Where Set Position put it is where it starts.
    const placed = setup({ playRate: -1, loopMode, ...keys });
    placed.runtime.setPosition(placed.clip, 1);
    placed.runtime.play(placed.clip);
    expect(placed.clip.playback.time).toBe(1);
  });

  it("plays in reverse from the clip's end with Reverse From End, wherever the clip is and while it plays", () => {
    const { runtime, owner, clip, door } = setup();
    timelineClipControl(runtime, clip, "play", {});
    runtime.advance(0.5, [owner], () => true);
    timelineClipControl(runtime, clip, "reverseFromEnd", {});
    expect([clip.playback.time, door.transform.position.x]).toEqual([2, 4]);
    runtime.advance(0.5, [owner], () => true);
    expect([clip.playback.time, door.transform.position.x, timelineClipState(clip, "reversed")]).toEqual([1.5, 3, true]);
    runtime.advance(5, [owner], () => true);
    expect(clip.playback).toMatchObject({ time: 0, playing: false });
  });

  it("drops an ended owner's clips without stepping any while the game is paused", () => {
    const { runtime, owner, clip, release } = setup();
    runtime.play(clip);
    runtime.advance(0.5, [owner], () => true);
    // A live owner's clip that the pause stops holds where it is, and one that ticks on pause moves on.
    runtime.advance(0.5, [owner], () => true, () => false);
    expect(clip.playback.time).toBe(0.5);
    expect(clip.destroyed).toBe(false);
    runtime.advance(0.25, [owner], () => true, (candidate) => candidate === owner);
    expect(clip.playback.time).toBe(0.75);
    owner.destroyed = true;
    runtime.advance(0.5, [], () => true, () => false);
    expect(clip.destroyed).toBe(true);
    expect(release).toHaveBeenCalledWith(clip);
    expect(runtime.clip(owner, "intro")).toBeNull();
  });

  it("starts at the clip's Play Rate and Loop Mode and changes them per copy", () => {
    const { runtime, owner, clip } = setup({ playRate: 2, loopMode: "loop" });
    expect(timelineClipState(clip, "playRate")).toBe(2);
    expect(timelineClipState(clip, "length")).toBe(2);
    runtime.play(clip);
    runtime.advance(1.5, [owner], () => true);
    expect(clip.playback).toMatchObject({ time: 1, playing: true });
    timelineClipControl(runtime, clip, "setLoopMode", { loopMode: "Once" });
    runtime.advance(1, [owner], () => true);
    expect(clip.playback).toMatchObject({ time: 2, playing: false });
    // The authored clip is unchanged.
    expect(clip.clip.loopMode).toBe("loop");
  });

  it("is an object of its document's clip class", () => {
    const { clip, ensureClipClass } = setup();
    expect(clip.classId).toBe("TimelineClip:level:intro");
    expect(ensureClipClass).toHaveBeenCalledWith("TimelineClip:level:intro");
  });

  it("makes one Timeline object per Timeline Asset and finds the asset's loaded clips", () => {
    const { runtime, owner, clip, ensureTimelineClass, release } = setup({ timelineAsset: "fx" });
    const timeline = runtime.timeline("fx")!;
    expect(runtime.timeline(" fx ")).toBe(timeline);
    expect(runtime.timeline("")).toBeNull();
    expect(timeline.classId).toBe("Timeline:fx");
    expect(ensureTimelineClass).toHaveBeenCalledWith("Timeline:fx");
    expect(runtime.timelineClips(timeline, [owner])).toEqual([clip]);
    expect(runtime.timelineClips(timeline, [owner], { documentGuid: "level", clipId: "intro" })).toEqual([clip]);
    expect(runtime.timelineClips(timeline, [owner], { documentGuid: "other", clipId: "intro" })).toEqual([]);
    // Another asset's Timeline holds none of them, and an unloaded owner has none.
    expect(runtime.timelineClips(runtime.timeline("other")!, [owner])).toEqual([]);
    expect(runtime.timelineClips(timeline, [])).toEqual([]);

    runtime.reset();
    expect(timeline.destroyed).toBe(true);
    expect(release).toHaveBeenCalledWith(timeline);
    expect(runtime.timeline("fx")).not.toBe(timeline);
  });

  it("re-fires a bound clip's events on its Timeline, with the clip as the last input", () => {
    const { runtime, owner, clip, firedOn } = setup({
      timelineAsset: "fx",
      loopMode: "once",
      eventTracks: [{ id: "e", name: "On Line", inputs: [{ name: "Text", typeId: "string", direction: "in" }], keys: [{ id: "k", time: 0.5, values: { Text: "Hi" } }] }],
    });
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    // No script asked for the Timeline yet, so nothing listens on it.
    expect(firedOn.map(([target, name]) => [target === clip ? "clip" : "timeline", name])).toEqual([["clip", "On_Line"]]);

    const timeline = runtime.timeline("fx")!;
    firedOn.length = 0;
    runtime.playFromStart(clip);
    runtime.advance(2, [owner], () => true);
    expect(firedOn).toEqual([
      [clip, "On_Line", ["Hi"]],
      [timeline, "On_Line__Intro_", ["Hi", clip]],
      [clip, "On_Finished", []],
      [timeline, "On_Finished__Intro_", [clip]],
    ]);
  });

  it("fires event keys with their values, then On Looped, in playback order", () => {
    const { runtime, owner, clip, fired } = setup({
      loopMode: "loop",
      eventTracks: [{
        id: "e", name: "On Line", inputs: [{ name: "Text", typeId: "string", direction: "in" }, { name: "Volume", typeId: "float", direction: "in" }],
        keys: [{ id: "k0", time: 0.5, values: { Text: "Hello" } }, { id: "k1", time: 1.5, values: { Text: "Bye", Volume: 2 } }],
      }],
    });
    runtime.play(clip);
    runtime.advance(1, [owner], () => true);
    expect(fired).toEqual([["On_Line", ["Hello", 0]]]);
    runtime.advance(1.75, [owner], () => true);
    expect(fired.slice(1)).toEqual([["On_Line", ["Bye", 2]], ["On_Line", ["Hello", 0]], ["On_Looped", []]]);
  });

  it("fires On Finished after When Finished, and a listener that stops the clip ends the step", () => {
    const { runtime, owner, clip, fired, listeners, door } = setup({
      whenFinished: "restore",
      eventTracks: [{ id: "e", name: "Beat", inputs: [], keys: [{ id: "a", time: 1, values: {} }, { id: "b", time: 1, values: {} }] }],
    });
    listeners.set("On_Finished", () => expect(door.getVariable("Glow")).toBe(1));
    runtime.play(clip);
    runtime.advance(3, [owner], () => true);
    expect(fired.map(([name]) => name)).toEqual(["Beat", "Beat", "On_Finished"]);
    fired.length = 0;
    listeners.set("Beat", () => runtime.stop(clip));
    runtime.play(clip);
    runtime.advance(3, [owner], () => true);
    expect(fired.map(([name]) => name)).toEqual(["Beat"]);
    expect(clip.playback).toMatchObject({ playing: false, time: 0 });
  });

  it("fires a key at the time Set Position moves to once, playing or not", () => {
    const { runtime, owner, clip, fired } = setup({
      eventTracks: [{ id: "e", name: "Beat", inputs: [], keys: [{ id: "a", time: 0, values: {} }, { id: "b", time: 1, values: {} }, { id: "c", time: 2, values: {} }] }],
    });
    const move = (time: number) => {
      fired.length = 0;
      timelineClipControl(runtime, clip, "setPosition", { time, fireEvents: true });
      return fired.length;
    };
    // Its start, then 1 and the end; back from the end, whose key has fired, to 1 and to 0.
    expect([move(0), move(0), move(2), move(2), move(1), move(0)]).toEqual([1, 0, 2, 0, 1, 1]);
    runtime.setPosition(clip, 0.5);
    runtime.play(clip);
    expect(move(1)).toBe(1);
    fired.length = 0;
    // Playing on from there does not fire it again, and reaches the end's.
    runtime.advance(0.5, [owner], () => true);
    expect(fired).toEqual([]);
    runtime.advance(0.5, [owner], () => true);
    expect(fired.map(([name]) => name)).toEqual(["Beat", "On_Finished"]);
    fired.length = 0;
    runtime.play(clip);
    runtime.advance(0.5, [owner], () => true);
    expect(fired.map(([name]) => name)).toEqual(["Beat"]);
  });

  it("fires the keys passed over only when Set Position asks", () => {
    const { runtime, clip, fired } = setup({
      eventTracks: [{ id: "e", name: "Beat", inputs: [], keys: [{ id: "a", time: 0.5, values: {} }, { id: "b", time: 1.5, values: {} }] }],
    });
    runtime.setPosition(clip, 1);
    expect(fired).toEqual([]);
    timelineClipControl(runtime, clip, "setPosition", { time: 2, fireEvents: true });
    timelineClipControl(runtime, clip, "setPosition", { time: 0, fireEvents: true });
    expect(fired.map(([name]) => name)).toEqual(["Beat", "Beat", "Beat"]);
  });
});

/** A 3D clip asset, Door Swing, bound to the Timeline Asset `story`: a Door actor proxy and a Glow light proxy. */
function instanceSetup(overrides: { whenFinished?: "keep" | "restore" } = {}) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const quarterTurn = rotatorToQuat({ pitch: 0, yaw: 90, roll: 0 });
  const makeDoor = (guid: string, x: number) => {
    const actor = world.createActor({ classId: "Actor", guid, variables: { visible: true } });
    actor.transform.position = { x, y: 0, z: 0 };
    actor.transform.rotation = { ...quarterTurn };
    world.spawnActorNow(actor);
    return actor;
  };
  const front = makeDoor("front", 10);
  const back = makeDoor("back", -10);
  const lamp = world.createComponent({ classId: "LightComponent", guid: "lamp", variables: { intensity: 1 } });
  front.attachComponent(lamp);
  const payload = {
    ...createDefaultTimelineClipAsset("story"),
    length: 2,
    proxies: [
      { id: "door", name: "Door", represents: "actor" as const, classId: "Actor", tracks: [
        { id: "loc", target: { kind: "transform" as const, property: "location" }, valueType: "vec3" as const,
          keys: [key("a", 0, { x: 0, y: 0, z: 0 }), key("b", 2, { x: 2, y: 0, z: 0 })] },
      ] },
      { id: "glow", name: "Glow", represents: "component" as const, classId: "LightComponent", tracks: [
        { id: "int", target: { kind: "component" as const, componentId: "glow", property: "intensity" }, valueType: "float" as const,
          keys: [key("i0", 0, 0), key("i1", 2, 10)] },
      ] },
    ],
    eventTracks: [{ id: "e", name: "On Open", inputs: [], keys: [{ id: "k", time: 0.5, values: {} }] }],
    editorPreview: { proxies: {} },
    ...overrides,
  };
  const catalog = new Map<string, TimelineClipAssetCatalogEntry>([
    ["swing", timelineClipAssetCatalogEntry("swing", "TimelineClip3D", "Door Swing", payload)],
    ["other", timelineClipAssetCatalogEntry("other", "TimelineClip3D", "Other", { ...payload, timelineAsset: "elsewhere" })],
  ]);
  const collector = new ObjectCollector();
  const firedOn: Array<[EngineObject, string]> = [];
  const warn = vi.fn();
  const refreshComponent = vi.fn();
  const release = vi.fn();
  const ensureClipClass = vi.fn();
  const runtime = new TimelineRuntime({
    clipsFor: () => undefined,
    ensureClipClass,
    ensureTimelineClass: vi.fn(),
    fireDispatcher: (target, name) => firedOn.push([target, name]),
    release,
    ownedActor: () => null,
    findActor: (guid) => world.findActor(guid),
    component: (actor: Actor, id) => actor.components.find((entry) => entry.guid === id) ?? null,
    teleportActor: vi.fn(),
    refreshComponent,
    clipAsset: (guid) => catalog.get(guid),
    register: (object) => collector.register(object),
    warn,
  });
  const timeline = runtime.timeline("story")!;
  return { world, runtime, timeline, front, back, lamp, quarterTurn, collector, firedOn, warn, refreshComponent, release, ensureClipClass };
}

const near = (actual: { x: number; y: number; z: number }, expected: { x: number; y: number; z: number }) => {
  expect(actual.x).toBeCloseTo(expected.x);
  expect(actual.y).toBeCloseTo(expected.y);
  expect(actual.z).toBeCloseTo(expected.z);
};

describe("Timeline Clip asset instances", () => {
  it("creates an instance of the clip asset's class on its Timeline, binding connected proxies Relative", () => {
    const { runtime, timeline, front, lamp, quarterTurn, refreshComponent, ensureClipClass } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing", { door: front, glow: lamp })!;
    expect(swing).toBeInstanceOf(TimelineClipInstance);
    expect(swing.classId).toBe("TimelineClip:swing:clip");
    expect(ensureClipClass).toHaveBeenCalledWith("TimelineClip:swing:clip");
    expect(swing.owner).toBe(timeline);
    expect(swing.clip).toMatchObject({ name: "Door Swing", timelineAsset: "story", autoPlay: false });
    runtime.play(swing);
    runtime.advance(1, [], () => true);
    // The offset (1, 0, 0) turns with the door, from where it stood when bound.
    const offset = quatRotateVector(quarterTurn, { x: 1, y: 0, z: 0 });
    near(front.transform.position, { x: 10 + offset.x, y: offset.y, z: offset.z });
    expect(lamp.getVariable("intensity")).toBe(5);
    expect(refreshComponent).toHaveBeenCalledWith(lamp, "intensity");
  });

  it("gives each instance its own playhead and bindings", () => {
    const { runtime, timeline, front, back } = instanceSetup();
    const first = runtime.createInstance(timeline, "swing", { door: front })!;
    const second = runtime.createInstance(timeline, "swing", { door: back })!;
    expect(first.guid).not.toBe(second.guid);
    runtime.play(first);
    runtime.advance(2, [], () => true);
    runtime.play(second);
    runtime.advance(1, [], () => true);
    expect(first.playback).toMatchObject({ time: 2, playing: false });
    expect(second.playback.time).toBe(1);
    expect(front.transform.position.x).toBeCloseTo(10);
    expect(back.transform.position.x).toBeCloseTo(-10);
    expect(front.transform.position.z).not.toBeCloseTo(back.transform.position.z);
  });

  it("sets an Absolute binding's transform in world space", () => {
    const { runtime, timeline, back } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing")!;
    expect(runtime.bind(swing, "door", back, true)).toBe(true);
    runtime.setPosition(swing, 1);
    near(back.transform.position, { x: 1, y: 0, z: 0 });
  });

  it("plays on in silence when a bound object is destroyed: only a proxy nobody bound is reported", () => {
    const { runtime, timeline, front, warn } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing", { door: front })!;
    runtime.play(swing);
    runtime.advance(0.5, [], () => true);
    front.destroyed = true;
    runtime.advance(0.5, [], () => true);
    runtime.advance(0.5, [], () => true);
    expect(swing.playback.time).toBe(1.5);
    expect(runtime.bound(swing, "door")).toEqual([]);
    expect(warn.mock.calls.map((call) => call[0])).toEqual(["Door Swing: the Glow proxy is not bound."]);
  });

  it("skips an unbound proxy's tracks and warns once, and refuses an object of the wrong kind", () => {
    const { runtime, timeline, front, lamp, warn } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing", { door: lamp, glow: front })!;
    expect(swing.bindings.size).toBe(0);
    runtime.play(swing);
    runtime.advance(0.5, [], () => true);
    runtime.advance(0.5, [], () => true);
    expect(lamp.getVariable("intensity")).toBe(1);
    expect(warn.mock.calls.map((call) => call[0])).toEqual([
      "Door Swing: the Door proxy is not bound.",
      "Door Swing: the Glow proxy is not bound.",
    ]);
  });

  it("unbinds a bound object that was destroyed, and keeps playing the proxy's others", () => {
    const { runtime, timeline, front, back } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing", { door: front })!;
    runtime.bind(swing, "door", back, true);
    front.destroyed = true;
    expect(runtime.bound(swing, "door")).toEqual([back]);
    runtime.setPosition(swing, 1);
    expect(swing.bindings.get("door")?.map((binding) => binding.target)).toEqual([back]);
    near(back.transform.position, { x: 1, y: 0, z: 0 });
    back.destroyed = true;
    runtime.setPosition(swing, 2);
    expect(swing.bindings.has("door")).toBe(false);
  });

  it("binds any number of objects to a proxy, each its own way, lists them, and unbinds them all at once", () => {
    const { runtime, timeline, front, back, lamp, quarterTurn } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing", { door: front, glow: lamp })!;
    expect(runtime.bound(swing, "door")).toEqual([front]);
    // A second Bind adds the object; with Absolute Transform its key is the world location.
    timelineProxyControl(runtime, swing, "bind", "door", { object: back, absolute: true });
    expect(runtime.bound(swing, "door")).toEqual([front, back]);
    runtime.setPosition(swing, 2);
    near(back.transform.position, { x: 2, y: 0, z: 0 });
    // The Relative one is offset by (2, 0, 0), turned with it, from where it stood when bound.
    const offset = quatRotateVector(quarterTurn, { x: 2, y: 0, z: 0 });
    near(front.transform.position, { x: 10 + offset.x, y: offset.y, z: offset.z });
    // Binding an object again takes its new setting instead of adding it twice.
    timelineProxyControl(runtime, swing, "bind", "door", { object: front, absolute: true });
    expect(runtime.bound(swing, "door")).toEqual([front, back]);
    runtime.setPosition(swing, 1);
    near(front.transform.position, { x: 1, y: 0, z: 0 });
    // Unbind clears every object bound to the proxy; the others keep theirs.
    timelineProxyControl(runtime, swing, "unbind", "door", {});
    expect(runtime.bound(swing, "door")).toEqual([]);
    expect(runtime.bound(swing, "glow")).toEqual([lamp]);
    runtime.setPosition(swing, 2);
    near(front.transform.position, { x: 1, y: 0, z: 0 });
    near(back.transform.position, { x: 1, y: 0, z: 0 });
    timelineProxyControl(runtime, swing, "unbindAll", "", {});
    expect(swing.bindings.size).toBe(0);
    lamp.setVariable("intensity", 1);
    runtime.setPosition(swing, 1);
    expect(lamp.getVariable("intensity")).toBe(1);
  });

  it("offsets a Relative binding of an anchored Scene Layer actor from its design pose, not where its anchors drew it", () => {
    const { runtime, timeline, back, quarterTurn } = instanceSetup();
    // As layout leaves a top-level Scene Layer actor whose anchors moved it 3 units right of its design pose.
    back.transform.position = { x: -7, y: 0, z: 0 };
    back.setLayoutDesign({ position: { x: -10, y: 0, z: 0 }, rotation: { ...quarterTurn }, scale: { x: 1, y: 1, z: 1 } });
    const swing = runtime.createInstance(timeline, "swing")!;
    runtime.bind(swing, "door", back, false);
    runtime.setPosition(swing, 2);
    // The key's (2, 0, 0), turned with the door, from its design pose; layout then moves the result for the view.
    const offset = quatRotateVector(quarterTurn, { x: 2, y: 0, z: 0 });
    near(back.transform.position, { x: -10 + offset.x, y: offset.y, z: offset.z });
    near(back.scriptTransform.position, { x: -10 + offset.x, y: offset.y, z: offset.z });
  });

  it("restores each object bound to a proxy when a Restore clip finishes", () => {
    const { runtime, timeline, front, back } = instanceSetup({ whenFinished: "restore" });
    const swing = runtime.createInstance(timeline, "swing", { door: front })!;
    runtime.bind(swing, "door", back, false);
    runtime.play(swing);
    runtime.advance(1, [], () => true);
    // Both doors swing: turned a quarter, the 1 m offset moves each along z.
    expect(Math.abs(front.transform.position.z)).toBeCloseTo(1);
    expect(Math.abs(back.transform.position.z)).toBeCloseTo(1);
    runtime.advance(1.5, [], () => true);
    near(front.transform.position, { x: 10, y: 0, z: 0 });
    near(back.transform.position, { x: -10, y: 0, z: 0 });
  });

  it("restores the objects bound when it plays again after a Stop, as a fresh instance bound to them does", () => {
    const outcome = (reused: boolean, unbind: "unbindAll" | "unbind" | null) => {
      const { runtime, timeline, front, back } = instanceSetup({ whenFinished: "restore" });
      let swing = runtime.createInstance(timeline, "swing")!;
      const control = (action: string, object?: unknown) => timelineProxyControl(runtime, swing, action, "door", { object });
      if (unbind) control("bind", front);
      runtime.play(swing);
      runtime.advance(1, [], () => true);
      runtime.stop(swing);
      if (unbind) control(unbind);
      front.transform.position = { x: 5, y: 6, z: 7 };
      if (!reused) swing = runtime.createInstance(timeline, "swing")!;
      control("bind", back);
      runtime.play(swing);
      runtime.advance(1, [], () => true);
      expect(Math.abs(back.transform.position.z)).toBeCloseTo(1);
      runtime.advance(1.5, [], () => true);
      expect(swing.playback.playing).toBe(false);
      return { front: { ...front.transform.position }, back: { ...back.transform.position } };
    };
    const expected = { front: { x: 5, y: 6, z: 7 }, back: { x: -10, y: 0, z: 0 } };
    for (const unbind of ["unbindAll", "unbind", null] as const) {
      expect(outcome(false, unbind), `fresh ${unbind}`).toEqual(expected);
      expect(outcome(true, unbind), `reused ${unbind}`).toEqual(expected);
    }
  });

  it("captures an object bound again after an unbind anew, and keeps the values of one that stays bound", () => {
    const { runtime, timeline, front, back } = instanceSetup({ whenFinished: "restore" });
    const swing = runtime.createInstance(timeline, "swing", { door: front })!;
    runtime.bind(swing, "door", back, false);
    runtime.play(swing);
    runtime.advance(1, [], () => true);
    runtime.pause(swing);
    runtime.unbind(swing, "door");
    front.transform.position = { x: 5, y: 6, z: 7 };
    runtime.bind(swing, "door", front, false);
    runtime.play(swing);
    // Binding a bound object again only updates it, and Play while it plays starts nothing over.
    runtime.advance(0.5, [], () => true);
    runtime.bind(swing, "door", front, true);
    runtime.play(swing);
    // Unbound while it plays: it was bound when it started, so the end still restores it.
    runtime.unbind(swing, "door");
    runtime.setPosition(swing, 1.9);
    const left = { ...back.transform.position };
    runtime.advance(1, [], () => true);
    near(front.transform.position, { x: 5, y: 6, z: 7 });
    near(back.transform.position, left);
    expect(Math.abs(left.z)).toBeCloseTo(1);
  });

  it("lets the instance created later win a property both instances animate on one object", () => {
    const { runtime, timeline, lamp } = instanceSetup();
    const first = runtime.createInstance(timeline, "swing", { glow: lamp })!;
    const second = runtime.createInstance(timeline, "swing", { glow: lamp })!;
    runtime.play(second);
    runtime.play(first);
    runtime.setPosition(second, 0.5);
    runtime.advance(1, [], () => true);
    // first is at 1 s (5), second at 1.5 s (7.5); the later instance writes last.
    expect(lamp.getVariable("intensity")).toBeCloseTo(7.5);
  });

  it("makes nothing for a clip asset the game does not have or that belongs to another Timeline Asset", () => {
    const { runtime, timeline } = instanceSetup();
    expect(runtime.createInstance(timeline, "missing")).toBeNull();
    expect(runtime.createInstance(timeline, "other")).toBeNull();
  });

  it("re-fires an instance's events on its Timeline under the clip asset's name", () => {
    const { runtime, timeline, firedOn } = instanceSetup();
    const swing = runtime.createInstance(timeline, "swing")!;
    runtime.play(swing);
    runtime.advance(1, [], () => true);
    expect(firedOn).toEqual([[swing, "On_Open"], [timeline, "On_Open__Door_Swing_"]]);
  });

  it("lives while a reference reaches it or while it plays, and is collected otherwise", () => {
    const { runtime, timeline, collector, release } = instanceSetup();
    collector.addRootSource((visit) => runtime.forEachPlayingInstance(visit));
    collector.onRelease((object) => runtime.forget(object));
    const playing = runtime.createInstance(timeline, "swing")!;
    const idle = runtime.createInstance(timeline, "swing")!;
    const held = runtime.createInstance(timeline, "swing")!;
    runtime.play(playing);
    const holder = new EngineObject({ classId: "Object", guid: "holder", variables: { clip: held } });
    collector.collect([holder]);
    expect(idle.destroyed).toBe(true);
    expect(playing.destroyed).toBe(false);
    expect(held.destroyed).toBe(false);
    // Once it finishes, nothing keeps it.
    runtime.advance(5, [], () => true);
    collector.collect([holder]);
    expect(playing.destroyed).toBe(true);
    runtime.reset();
    expect(held.destroyed).toBe(true);
    expect(release).toHaveBeenCalledWith(held);
  });
});
