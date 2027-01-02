import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { Actor, ActorComponent, GameInstance } from "@haptic/object-model";
import { createAudioHostBindings } from "./audio-particle-emitter";
import type { GraphEdge, GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { GamePauseVoices } from "./runtime-game-pause";
import { RuntimeAttachedSounds } from "./runtime-attached-sounds";
import { RuntimeVoices } from "./runtime-voices";
import { ScriptHost } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

/** A script context over the runtime's real audio bindings, whose commands the voice tracker observes as the driver does. */
function soundContext(heldByGamePause: (voiceId: string) => boolean = () => false) {
  const voices = new RuntimeVoices(() => 1);
  const commands: CommandMessage[] = [];
  const emit = (command: CommandMessage) => {
    commands.push(command);
    voices.observe(command);
  };
  const host = new ScriptHost({
    log: () => {}, print: () => {}, destroyActor: () => {}, reportError: () => {}, delay: async () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    ...createAudioHostBindings({ frameId: () => 7, scriptVoiceId: () => voices.scriptVoiceId(), emit, voices, heldByGamePause,
      attachedSounds: new RuntimeAttachedSounds({ isLive: (voiceId) => voices.isLive(voiceId), findActor: () => undefined, emit }) }),
  });
  const hero = new Actor({ classId: "Hero", guid: "hero" });
  return { ctx: host.createContext(hero, 0, 0), host, hero, voices, commands, emit };
}

describe("Sound Handle nodes", () => {
  it("reads a playing sound's volume, mid-fade included, and 0 once it has stopped", () => {
    const { ctx, voices, emit } = soundContext();
    const sound = ctx.playSound2D("clip", 0.5);
    expect(ctx.getSoundVolume(sound)).toBe(0.5);

    ctx.fadeInSound(sound, 2, 0.8);
    for (const command of voices.advance(1)) emit(command);
    expect(ctx.getSoundVolume(sound)).toBeCloseTo(0.4, 9);

    ctx.stopSoundHandle(sound);
    expect([ctx.getSoundVolume(sound), ctx.getSoundVolume({ Id: 0 }), ctx.getSoundVolume(null)]).toEqual([0, 0, 0]);
  });

  it("plays at full volume, and reads so, when Volume is not a number", () => {
    const { ctx, commands } = soundContext();
    const sound = ctx.playSound2D("clip", Number.NaN);
    expect(commands[0]).toMatchObject({ type: "playSound", volume: 1 });
    expect(ctx.getSoundVolume(sound)).toBe(1);
  });

  it("tells the host when the object that plays the sound has no place in the world", () => {
    const { host, hero, commands } = soundContext();
    const helmet = new ActorComponent({ classId: "ActorComponent", guid: "helmet" });
    hero.attachComponent(helmet);
    for (const owner of [hero, helmet, new GameInstance({ classId: "GameInstance", guid: "game" })])
      host.createContext(owner, 0, 0).playSoundAttached("clip");
    expect(commands.map((command) => command.type === "playSound" ? [command.emitterActorGuid, command.unplaced] : null))
      .toEqual([["hero", undefined], ["hero", undefined], ["game", true]]);
  });

  it("names each script voice by its handle and drives it through the handle", () => {
    const { ctx, voices, commands, emit } = soundContext();
    const first = ctx.playSound2D("clip", 0.5);
    const located = ctx.playSoundAtLocation("clip", { x: 1, y: 2, z: 3 }, 1, 2);
    expect([first, located]).toEqual([{ Id: 1 }, { Id: 2 }]);
    expect(commands.map((command) => command.type === "playSound" ? [command.voiceId, command.emitterActorGuid, command.location, command.pitch] : null))
      .toEqual([["script:1", "hero", undefined, undefined], ["script:2", "hero", { x: 1, y: 2, z: 3 }, 2]]);

    commands.length = 0;
    ctx.setSoundPitch(located, 0.5);
    ctx.setSoundVolume(located, 3);
    ctx.fadeInSound(first, 2, 0.8);
    expect(commands).toEqual([
      { type: "setVoicePitch", voiceId: "script:2", pitch: 0.5 },
      { type: "setVoiceGain", voiceId: "script:2", volume: 1 },
      { type: "setVoiceGain", voiceId: "script:1", volume: 0 },
    ]);
    for (const command of voices.advance(1)) emit(command);
    expect(commands.at(-1)).toEqual({ type: "setVoiceGain", voiceId: "script:1", volume: 0.4 });

    commands.length = 0;
    ctx.fadeOutSound(located, 0);
    ctx.stopSoundHandle(first);
    // A zero-length fade out silences and stops at once.
    expect(commands).toEqual([
      { type: "setVoiceGain", voiceId: "script:2", volume: 0 },
      { type: "stopSound", voiceId: "script:2" },
      { type: "stopSound", voiceId: "script:1" },
    ]);
    expect([ctx.isSoundPlaying(first), ctx.isSoundPlaying(located)]).toEqual([false, false]);

    // A stopped, empty or foreign handle sends nothing.
    commands.length = 0;
    for (const handle of [first, { Id: 0 }, null, { Id: 1.5 }, "script:1"]) {
      ctx.stopSoundHandle(handle);
      ctx.setSoundPitch(handle, 2);
      ctx.setSoundVolume(handle, 1);
      ctx.fadeOutSound(handle, 1);
    }
    expect(commands).toEqual([]);
  });

  it("plays Play Sound 2D with no place, from any owner, and drives it through its handle as any sound", () => {
    const { ctx, host, commands, voices } = soundContext();
    const click = ctx.playSound2D("click", 0.5, 2);
    expect(commands).toEqual([expect.objectContaining({ type: "playSound", assetGuid: "click", volume: 0.5, pitch: 2, voiceId: "script:1", nonSpatial: true,
      // Its owner still decides when the game pause holds it and a Scene change ends it.
      emitterActorGuid: "hero" })]);
    // Whether it loops is the asset's own setting.
    expect(commands[0]).toMatchObject({ loop: undefined });
    host.createContext(new GameInstance({ classId: "GameInstance", guid: "game" }), 0, 0).playSound2D("click");
    expect(commands.at(-1)).toMatchObject({ emitterActorGuid: "game", nonSpatial: true, volume: 1 });
    expect(ctx.playSound2D("")).toEqual({ Id: 0 });

    commands.length = 0;
    ctx.pauseSound(click);
    expect([ctx.isSoundPaused(click), ctx.isSoundPlaying(click), ctx.getSoundPitch(click)]).toEqual([true, true, 2]);
    ctx.resumeSound(click);
    ctx.setSoundVolume(click, 0.25);
    ctx.setSoundPitch(click, 1);
    ctx.fadeInSound(click, 1, 1);
    ctx.fadeOutSound(click, 0);
    expect(commands.map((command) => command.type)).toEqual(["setVoicePaused", "setVoicePaused", "setVoiceGain", "setVoicePitch", "setVoiceGain", "setVoiceGain", "stopSound"]);
    expect(voices.isLive("script:1")).toBe(false);
  });

  it("plays from the actor when a component's script or a Function Library it calls plays the sound", () => {
    const { host, hero, commands } = soundContext();
    const gun = new ActorComponent({ classId: "Gun", guid: "gun" });
    hero.attachComponent(gun);
    host.createContext(gun, 0, 0).playSoundAttached("clip");
    host.createContext(gun, 0, 0).playSoundAtLocation("clip", { x: 1, y: 2, z: 3 });
    // A static function has no self, only the object that called it.
    host.createContext(null, 0, 0, {}, { callerOwner: gun }).playSoundAttached("clip");
    host.createContext(null, 0, 0).playSoundAttached("clip");
    expect(commands.map((command) => command.type === "playSound" ? command.emitterActorGuid : null)).toEqual(["hero", "hero", "hero", null]);
  });

  it("plays at the Pitch Multiplier given and reads it back as the voice plays it, 0 once it has stopped", () => {
    const { ctx, commands } = soundContext();
    const plain = ctx.playSound2D("clip", 1);
    const raised = ctx.playSound2D("clip", 1, 2);
    expect(commands.map((command) => command.type === "playSound" ? command.pitch : null)).toEqual([undefined, 2]);
    expect([ctx.getSoundPitch(plain), ctx.getSoundPitch(raised)]).toEqual([1, 2]);
    // The host plays a pitch multiplier between 0.25 and 4.
    ctx.setSoundPitch(raised, 9);
    expect(ctx.getSoundPitch(raised)).toBe(4);
    ctx.stopSoundHandle(raised);
    expect([ctx.getSoundPitch(raised), ctx.getSoundPitch({ Id: 0 }), ctx.getSoundPitch(null)]).toEqual([0, 0, 0]);
  });

  it("pauses and resumes a playing sound where it is, its fade waiting with it", () => {
    const { ctx, voices, commands, emit } = soundContext();
    const sound = ctx.playSound2D("clip", 1);
    ctx.fadeOutSound(sound, 2);
    commands.length = 0;
    ctx.pauseSound(sound);
    ctx.pauseSound(sound);
    expect(commands).toEqual([{ type: "setVoicePaused", voiceId: "script:1", paused: true }]);
    expect([ctx.isSoundPaused(sound), ctx.isSoundPlaying(sound)]).toEqual([true, true]);
    for (const command of voices.advance(1)) emit(command);
    expect(ctx.getSoundVolume(sound)).toBe(1);

    commands.length = 0;
    ctx.resumeSound(sound);
    ctx.resumeSound(sound);
    expect(commands).toEqual([{ type: "setVoicePaused", voiceId: "script:1", paused: false }]);
    expect(ctx.isSoundPaused(sound)).toBe(false);
    for (const command of voices.advance(1)) emit(command);
    expect(ctx.getSoundVolume(sound)).toBe(0.5);

    // A stopped, empty or foreign handle sends nothing and reads not paused.
    ctx.stopSoundHandle(sound);
    commands.length = 0;
    for (const handle of [sound, { Id: 0 }, null]) {
      ctx.pauseSound(handle);
      ctx.resumeSound(handle);
      expect(ctx.isSoundPaused(handle)).toBe(false);
    }
    expect(commands).toEqual([]);
  });

  it("leaves a sound the game pause holds held on Resume Sound, and the game pause's end leaves a paused sound paused", () => {
    const held = new Set<string>(["script:1"]);
    const { ctx, voices, commands } = soundContext((voiceId) => held.has(voiceId));
    const sound = ctx.playSound2D("clip", 1);
    ctx.pauseSound(sound);
    ctx.resumeSound(sound);
    expect(commands.filter((command) => command.type === "setVoicePaused")).toEqual([]);

    const pause = new GamePauseVoices();
    const world = { gamePaused: false, findActor: () => undefined, gameInstance: null, findSceneLayer: () => undefined, getGameSubsystems: () => [], getActors: () => [] };
    const sent: CommandMessage[] = [];
    const host = { world, gamePaused: true, timeDilation: 1, liveVoiceOwners: () => voices.liveVoiceOwners(),
      voicePausedByScript: (voiceId: string) => voices.isPaused(voiceId), emit: (command: CommandMessage) => sent.push(command) };
    pause.sync(host as never);
    ctx.pauseSound(sound);
    pause.sync({ ...host, gamePaused: false } as never);
    expect(sent.filter((command) => command.type === "setVoicePaused")).toEqual([{ type: "setVoicePaused", voiceId: "script:1", paused: true }]);
    expect(ctx.isSoundPaused(sound)).toBe(true);
  });

  it("reads the master and channel volumes as the host applies them: the session's, else the Audio Mixer's", () => {
    const { ctx, voices } = soundContext();
    // No Audio Mixer: nothing scales the sound.
    ctx.setGlobalVolume(0.3);
    expect([ctx.getGlobalVolume(), ctx.getChannelVolume("music")]).toEqual([1, 1]);

    voices.setMixer({ globalVolume: 0.8, channels: [{ channelGuid: "music", volume: 0.5 }] });
    voices.observe({ type: "setGlobalVolume", volume: null });
    expect([ctx.getGlobalVolume(), ctx.getChannelVolume("music"), ctx.getChannelVolume("sfx"), ctx.getChannelVolume("")]).toEqual([0.8, 0.5, 1, 1]);
    ctx.setGlobalVolume(0.3);
    ctx.setChannelVolume("music", 0.2);
    // The host skips a channel the mixer does not list.
    ctx.setChannelVolume("sfx", 0.1);
    expect([ctx.getGlobalVolume(), ctx.getChannelVolume("music"), ctx.getChannelVolume("sfx")]).toEqual([0.3, 0.2, 1]);
  });
});

describe("Sound nodes in a compiled graph", () => {
  it("fade, set, pause and resume the sound Play Sound 2D returned, and read it back", async () => {
    const registry = createDefaultNodeRegistry();
    const nodes: GraphNode[] = [graphNode(registry, "begin", "flow.event.beginPlay")];
    const edges: GraphEdge[] = [];
    let previous = "begin";
    const then = (id: string, type: string, inputs: Record<string, unknown> = {}) => {
      nodes.push(graphNode(registry, id, type, Object.fromEntries(Object.entries(inputs).map(([pin, value]) => [`default:${pin}`, value]))));
      edges.push(wire(previous, "execOut", id, "execIn"));
      if (type.startsWith("audio.") && type !== "audio.play2D") edges.push(wire("play", "handle", id, "handle"));
      previous = id;
    };
    /** Prints Get Sound Volume, then Get Sound Pitch. */
    const read = (id: string) => {
      for (const [type, pin] of [["audio.getSoundVolume", "volume"], ["audio.getSoundPitch", "pitch"]] as const) {
        nodes.push(graphNode(registry, `${id}-${pin}`, type));
        edges.push(wire("play", "handle", `${id}-${pin}`, "handle"));
        then(`${id}-${pin}-print`, "debug.print");
        edges.push(wire(`${id}-${pin}`, pin, `${id}-${pin}-print`, "value"));
      }
    };
    then("play", "audio.play2D", { asset: "clip", volume: 0.25 });
    read("played");
    then("in", "audio.fadeIn", { duration: 1, volume: 7 });
    then("half", "timers.delay", { duration: 0.5 });
    read("half-in");
    then("hold", "audio.pauseSound");
    then("held", "timers.delay", { duration: 2 });
    then("go-on", "audio.resumeSound");
    then("quarter", "timers.delay", { duration: 0.25 });
    read("resumed");
    then("volume", "audio.setSoundVolume", { volume: 0.4 });
    then("pitch", "audio.setSoundPitch", { pitch: -2 });
    then("after", "timers.delay", { duration: 1 });
    read("set");
    then("out", "audio.fadeOut", { duration: -1 });
    read("out");
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Hero", graph: { id: "event-graph", kind: "event", nodes, edges } })],
      actors: [createActor("hero", "Hero", { classId: "Hero" })],
      dt: 1 / 32,
    });
    await scenario.tick(140);
    scenario.stop();
    expect(scenario.commands.flatMap((command) => command.type === "print" ? [Number(command.message)] : []))
      .toEqual([0.25, 1, 0.5, 1, 0.75, 1, 0.4, 0.25, 0, 0]);
    expect(scenario.commands.filter((command) => command.type === "stopSound")).toEqual([{ type: "stopSound", voiceId: "script:1" }]);
  });
});

describe("A fade on a slow device", () => {
  /** The voice's volume after each frame, for a one-second fade in that Begin Play starts before the first. */
  const volumes = async (frames: readonly number[]) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] } });
    await runtime.loadScripts([{ assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [],
      source: 'export function onBeginPlay(ctx) { ctx.fadeInSound(ctx.playSound2D("clip", 1), 1, 1); }',
      entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] }]);
    runtime.realizePlayWorld();
    runtime.start();
    commands.length = 0;
    const heard = frames.map((seconds) => {
      runtime.frame(seconds);
      return commands.flatMap((command) => (command.type === "setVoiceGain" ? [command.volume] : [])).at(-1);
    });
    runtime.stop();
    return heard;
  };

  it("takes its length in real time, though a frame longer than the physics steps cuts game time", async () => {
    // Four 60 Hz steps are the longest game frame; these are three times that.
    const [first, ...rest] = await volumes([0.01, 0.2, 0.2, 0.2, 0.2, 0.2]);
    expect(first).toBeCloseTo(0.01, 9);
    [0.21, 0.41, 0.61, 0.81, 1].forEach((volume, i) => expect(rest[i]).toBeCloseTo(volume, 9));
  });

  it("is not used up by a hitch in the frame it began", async () => {
    const [first, second] = await volumes([5, 0.2]);
    expect(first).toBeCloseTo(4 / 60, 9);
    expect(second).toBeCloseTo(4 / 60 + 0.2, 9);
  });
});
