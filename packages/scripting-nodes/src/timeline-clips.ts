import {
  BOOL,
  ENGINE_TIMELINE_LOOP_MODE_ENUM_ID,
  EXEC,
  FLOAT,
  enumRef,
  objectRef,
  pin,
  type NodeDefinition,
} from "@haptic/scripting";
import { subject } from "./self-pin";

/** Add Node category of the Timeline Clip nodes. */
export const TIMELINE_CLIP_CATEGORY = "timeline";

/** What a Timeline Clip control node asks the runtime to do (`ctx.timelineClipControl`). */
type TimelineClipAction = "play" | "playFromStart" | "reverse" | "reverseFromEnd" | "pause" | "stop" | "setPosition" | "setPlayRate" | "setLoopMode";
/** What a Timeline Clip read returns (`ctx.timelineClipState`). */
type TimelineClipField = "position" | "length" | "playRate" | "playing" | "reversed";

const target = () => subject(pin("target", "Target", "in", objectRef("TimelineClip")));
const exec = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];

function control(
  action: TimelineClipAction,
  title: string,
  inputs: Array<{ id: string; name: string; pin: ReturnType<typeof pin> }> = [],
): NodeDefinition {
  return {
    id: `timelineClip.${action}`,
    title,
    category: TIMELINE_CLIP_CATEGORY,
    pins: () => [...exec(), target(), ...inputs.map((input) => input.pin)],
    codegen: (ctx) => {
      const args = inputs.map((input) => `${JSON.stringify(input.id)}: ${ctx.input(input.id)}`);
      ctx.emit(`ctx.timelineClipControl(${ctx.input("target")}, ${JSON.stringify(action)}, { ${args.join(", ")} });`);
    },
  };
}

function read(field: TimelineClipField, id: string, title: string, output: ReturnType<typeof pin>): NodeDefinition {
  return {
    id: `timelineClip.${id}`,
    title,
    category: TIMELINE_CLIP_CATEGORY,
    pure: true,
    pins: () => [target(), output],
    codegen: (ctx) => ({ [output.id]: `ctx.timelineClipState(${ctx.input("target")}, ${JSON.stringify(field)})` }),
  };
}

/**
 * Play and read a Timeline Clip (`Get <Name> Timeline Clip`). Changes wait
 * while the clip's Scene or Scene Layer cannot run; reads always answer.
 */
export const timelineClipNodes: NodeDefinition[] = [
  control("play", "Play Timeline Clip"),
  control("playFromStart", "Play Timeline Clip From Start"),
  control("reverse", "Reverse Timeline Clip"),
  control("reverseFromEnd", "Reverse Timeline Clip From End"),
  control("pause", "Pause Timeline Clip"),
  control("stop", "Stop Timeline Clip"),
  control("setPosition", "Set Timeline Clip Position", [
    { id: "time", name: "Time", pin: pin("time", "Time", "in", FLOAT, "data", true, 0) },
    { id: "fireEvents", name: "Fire Events", pin: pin("fireEvents", "Fire Events", "in", BOOL, "data", true, false) },
  ]),
  control("setPlayRate", "Set Timeline Clip Play Rate", [
    { id: "playRate", name: "Play Rate", pin: pin("playRate", "Play Rate", "in", FLOAT, "data", true, 1) },
  ]),
  control("setLoopMode", "Set Timeline Clip Loop Mode", [
    { id: "loopMode", name: "Loop Mode", pin: pin("loopMode", "Loop Mode", "in", enumRef(ENGINE_TIMELINE_LOOP_MODE_ENUM_ID), "data", true, "Once") },
  ]),
  read("position", "getPosition", "Get Timeline Clip Position", pin("position", "Position", "out", FLOAT)),
  read("length", "getLength", "Get Timeline Clip Length", pin("length", "Length", "out", FLOAT)),
  read("playRate", "getPlayRate", "Get Timeline Clip Play Rate", pin("playRate", "Play Rate", "out", FLOAT)),
  read("playing", "isPlaying", "Is Timeline Clip Playing", pin("playing", "Playing", "out", BOOL)),
  read("reversed", "isReversed", "Is Timeline Clip Reversed", pin("reversed", "Reversed", "out", BOOL)),
];
