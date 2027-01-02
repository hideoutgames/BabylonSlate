import {
  pin,
  type GraphPin,
  type NodeDefinition,
  BOOL,
  EXEC,
  FLOAT,
  ROTATOR,
  STRING,
  VEC3,
  assetRef,
  enumRef,
  objectRef,
  structRef,
  ENGINE_ATTACH_LOCATION_TYPE_ENUM_ID,
  ENGINE_SOUND_HANDLE_STRUCT_ID,
} from "@haptic/scripting";
import { withPick } from "./picked-input";

const SOUND_HANDLE = structRef(ENGINE_SOUND_HANDLE_STRUCT_ID);
const execPins = (): GraphPin[] => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
const handleIn = (): GraphPin => pin("handle", "Handle", "in", SOUND_HANDLE);

/** An exec node on a playing sound by its handle. */
function soundAction(id: string, title: string, inputs: () => GraphPin[], call: (ctx: Parameters<NodeDefinition["codegen"]>[0]) => string): NodeDefinition {
  return {
    id, title, category: "audio",
    pins: () => [...execPins(), handleIn(), ...inputs()],
    codegen: (ctx) => {
      ctx.emit(`${call(ctx)};`);
    },
  };
}

/** Volume pins default to 1; codegen clamps the value to 0..1. */
function volumeExpr(ctx: Parameters<NodeDefinition["codegen"]>[0]): string {
  return `Math.min(1, Math.max(0, Number(${ctx.input("volume")})))`;
}

const volumePin = () => pin("volume", "Volume", "in", FLOAT, "data", true, 1);
const pitchPin = () => pin("pitch", "Pitch Multiplier", "in", FLOAT, "data", true, 1);

/** A pure read of a playing sound by its handle. */
function soundRead(id: string, title: string, output: GraphPin, member: string): NodeDefinition {
  return {
    id, title, category: "audio", pure: true,
    pins: () => [handleIn(), output],
    codegen: (ctx) => ({ [output.id]: `ctx.${member}(${ctx.input("handle")})` }),
  };
}

export const audioNodes: NodeDefinition[] = [
  {
    id: "audio.playAttached",
    title: "Play Sound Attached",
    category: "audio",
    searchAliases: ["attach sound", "spawn sound attached", "follow"],
    pins: () => [
      ...execPins(),
      { ...pin("asset", "Sound", "in", assetRef("Audio")), whenEmpty: "plays nothing" },
      { ...pin("attachTo", "Attach to Component", "in", objectRef("ActorComponent"), "data", true), codeAccepts: [objectRef("Actor")] },
      pin("bone", "Bone", "in", STRING, "data", true, ""),
      pin("location", "Location", "in", VEC3, "data", true, { x: 0, y: 0, z: 0 }),
      pin("rotation", "Rotation", "in", ROTATOR, "data", true, { pitch: 0, yaw: 0, roll: 0 }),
      pin("locationType", "Location Type", "in", enumRef(ENGINE_ATTACH_LOCATION_TYPE_ENUM_ID), "data", true, "Keep Relative Offset"),
      pin("stopWithTarget", "Stop When Attached to Destroyed", "in", BOOL, "data", true, false),
      volumePin(),
      pitchPin(),
      pin("handle", "Handle", "out", SOUND_HANDLE),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `${ctx.output("handle")} = ctx.playSoundAttached(${ctx.input("asset")}, ${ctx.input("attachTo")}, ${ctx.input("bone")}, ${ctx.input("location")}, ${ctx.input("rotation")}, ${ctx.input("locationType")}, ${ctx.input("stopWithTarget")}, ${volumeExpr(ctx)}, ${ctx.input("pitch")});`,
      );
    },
  },
  {
    id: "audio.play2D",
    title: "Play Sound 2D",
    category: "audio",
    pins: () => [
      ...execPins(),
      { ...pin("asset", "Sound", "in", assetRef("Audio")), whenEmpty: "plays nothing" },
      volumePin(),
      pitchPin(),
      pin("handle", "Handle", "out", SOUND_HANDLE),
    ],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("handle")} = ctx.playSound2D(${ctx.input("asset")}, ${volumeExpr(ctx)}, ${ctx.input("pitch")});`);
    },
  },
  {
    id: "audio.playAtLocation",
    title: "Play Sound at Location",
    category: "audio",
    pins: () => [
      ...execPins(),
      { ...pin("asset", "Sound", "in", assetRef("Audio")), whenEmpty: "plays nothing" },
      { ...pin("location", "Location", "in", VEC3), requiredToRun: "play anywhere" },
      volumePin(),
      pitchPin(),
      pin("handle", "Handle", "out", SOUND_HANDLE),
    ],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("handle")} = ctx.playSoundAtLocation(${ctx.input("asset")}, ${ctx.input("location")}, ${volumeExpr(ctx)}, ${ctx.input("pitch")});`);
    },
  },
  soundAction("audio.stopSound", "Stop Sound", () => [],
    (ctx) => `ctx.stopSoundHandle(${ctx.input("handle")})`),
  soundAction("audio.setSoundVolume", "Set Sound Volume", () => [volumePin()],
    (ctx) => `ctx.setSoundVolume(${ctx.input("handle")}, ${ctx.input("volume")})`),
  soundAction("audio.setSoundPitch", "Set Sound Pitch", () => [pitchPin()],
    (ctx) => `ctx.setSoundPitch(${ctx.input("handle")}, ${ctx.input("pitch")})`),
  soundAction("audio.pauseSound", "Pause Sound", () => [], (ctx) => `ctx.pauseSound(${ctx.input("handle")})`),
  soundAction("audio.resumeSound", "Resume Sound", () => [], (ctx) => `ctx.resumeSound(${ctx.input("handle")})`),
  soundAction("audio.fadeIn", "Fade In Sound",
    () => [pin("duration", "Fade In Duration", "in", FLOAT, "data", true, 1), volumePin()],
    (ctx) => `ctx.fadeInSound(${ctx.input("handle")}, ${ctx.input("duration")}, ${ctx.input("volume")})`),
  soundAction("audio.fadeOut", "Fade Out Sound",
    () => [pin("duration", "Fade Out Duration", "in", FLOAT, "data", true, 1)],
    (ctx) => `ctx.fadeOutSound(${ctx.input("handle")}, ${ctx.input("duration")})`),
  {
    id: "audio.getSoundVolume",
    title: "Get Sound Volume",
    category: "audio",
    pure: true,
    pins: () => [handleIn(), pin("volume", "Volume", "out", FLOAT)],
    codegen: (ctx) => ({ volume: `ctx.getSoundVolume(${ctx.input("handle")})` }),
  },
  soundRead("audio.getSoundPitch", "Get Sound Pitch", pin("pitch", "Pitch Multiplier", "out", FLOAT), "getSoundPitch"),
  soundRead("audio.isSoundPaused", "Is Sound Paused", pin("paused", "Paused", "out", BOOL), "isSoundPaused"),
  {
    id: "audio.isSoundPlaying",
    title: "Is Sound Playing",
    category: "audio",
    pure: true,
    pins: () => [handleIn(), pin("playing", "Playing", "out", BOOL)],
    codegen: (ctx) => ({ playing: `ctx.isSoundPlaying(${ctx.input("handle")})` }),
  },
  {
    id: "audio.setChannelVolume",
    title: "Set Channel Volume",
    category: "audio",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // With no Channel the node changes nothing: the mixer would skip it as unknown.
      { ...pin("channel", "Channel", "in", assetRef("AudioChannel")), whenEmpty: "changes nothing" },
      volumePin(),
    ],
    codegen: (ctx) => {
      ctx.emit(withPick(ctx, "channel", "changed nothing", (channel) => `ctx.setChannelVolume(${channel}, ${volumeExpr(ctx)});`));
    },
  },
  {
    id: "audio.getChannelVolume",
    title: "Get Channel Volume",
    category: "audio",
    pure: true,
    pins: () => [{ ...pin("channel", "Channel", "in", assetRef("AudioChannel")), whenEmpty: "reads 1" }, pin("volume", "Volume", "out", FLOAT)],
    codegen: (ctx) => ({ volume: `ctx.getChannelVolume(${ctx.input("channel")})` }),
  },
  {
    id: "audio.getGlobalVolume",
    title: "Get Global Volume",
    category: "audio",
    pure: true,
    pins: () => [pin("volume", "Volume", "out", FLOAT)],
    codegen: () => ({ volume: "ctx.getGlobalVolume()" }),
  },
  {
    id: "audio.setGlobalVolume",
    title: "Set Global Volume",
    category: "audio",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      volumePin(),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setGlobalVolume(${volumeExpr(ctx)});`);
    },
  },
];
