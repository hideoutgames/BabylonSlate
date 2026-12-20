import {
  pin,
  delegateOf,
  structRef,
  type GraphPin,
  type NodeDefinition,
  BOOL,
  EXEC,
  FLOAT,
  ENGINE_TIMER_HANDLE_STRUCT_ID,
} from "@haptic/scripting";

import { subject } from "./self-pin";

const TIMER_HANDLE = structRef(ENGINE_TIMER_HANDLE_STRUCT_ID);
const handlePin = (): GraphPin => pin("handle", "Handle", "in", TIMER_HANDLE);
const execPins = (): GraphPin[] => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];

/** A pure read of a timer by its handle. */
function timerRead(id: string, title: string, outId: string, outName: string, type: GraphPin["type"], member: string): NodeDefinition {
  return {
    id, title, category: "timers", pure: true,
    pins: () => [handlePin(), pin(outId, outName, "out", type)],
    codegen: (ctx) => ({ [outId]: `ctx.${member}(${ctx.input("handle")})` }),
  };
}

/** An exec action on a timer by its handle. */
function timerAction(id: string, title: string, statement: (handle: string) => string): NodeDefinition {
  return {
    id, title, category: "timers",
    pins: () => [...execPins(), handlePin()],
    codegen: (ctx) => {
      ctx.emit(statement(ctx.input("handle")));
    },
  };
}

export const timerNodes: NodeDefinition[] = [
  {
    id: "timers.delay",
    title: "Delay",
    searchAliases: ["wait", "sleep"],
    category: "timers",
    latent: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("duration", "duration", "in", FLOAT),
    ],
    codegen: (ctx) => {
      ctx.emit(`yield ctx.delay(${ctx.input("duration")});`);
    },
  },
  {
    id: "timers.retriggerableDelay",
    title: "Retriggerable Delay",
    category: "timers",
    latent: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("duration", "duration", "in", FLOAT),
    ],
    // Keyed by node: a later call restarts the wait and only that call continues.
    codegen: (ctx) => {
      ctx.emit(`yield ctx.retriggerableDelay(${JSON.stringify(ctx.node.id)}, ${ctx.input("duration")});`);
    },
  },
  {
    id: "timers.delayOneTick",
    title: "Delay One Tick",
    category: "timers",
    latent: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: (ctx) => {
      ctx.emit("yield ctx.delayOneTick();");
    },
  },
  {
    id: "timers.setTimerByEvent",
    title: "Set Timer by Event",
    category: "timers",
    searchAliases: ["timer", "set timer", "repeat", "interval", "schedule"],
    pins: () => [
      ...execPins(),
      subject(pin("event", "Event", "in", delegateOf([]))),
      pin("time", "Time", "in", FLOAT, "data", true, 1),
      pin("looping", "Looping", "in", BOOL, "data", true, false),
      pin("firstDelay", "Initial Start Delay", "in", FLOAT, "data", true, 0),
      pin("handle", "Handle", "out", TIMER_HANDLE),
    ],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("handle")} = ctx.setTimer(${ctx.input("event")}, ${ctx.input("time")}, ${ctx.input("looping")}, ${ctx.input("firstDelay")});`);
    },
  },
  timerAction("timers.clearTimer", "Clear Timer by Handle",
    (handle) => `ctx.clearTimer(${handle});`),
  {
    id: "timers.clearAndInvalidateTimer",
    title: "Clear and Invalidate Timer by Handle",
    category: "timers",
    pins: () => [...execPins(), { ...pin("handle", "Handle", "in", TIMER_HANDLE), reference: "required" as const }],
    codegen: (ctx) => {
      ctx.emit(`ctx.clearTimer(${ctx.input("handle")});`);
      if (ctx.reference) ctx.emit(`(${ctx.reference("handle")})?.set({ Id: 0 });`);
    },
  },
  timerAction("timers.pauseTimer", "Pause Timer by Handle",
    (handle) => `ctx.setTimerPaused(${handle}, true);`),
  timerAction("timers.unpauseTimer", "Unpause Timer by Handle",
    (handle) => `ctx.setTimerPaused(${handle}, false);`),
  timerRead("timers.isTimerActive", "Is Timer Active by Handle", "active", "Active", BOOL, "isTimerActive"),
  timerRead("timers.isTimerPaused", "Is Timer Paused by Handle", "paused", "Paused", BOOL, "isTimerPaused"),
  timerRead("timers.timerExists", "Does Timer Exist by Handle", "exists", "Exists", BOOL, "timerExists"),
  timerRead("timers.timerRemaining", "Get Timer Remaining Time by Handle", "seconds", "Seconds", FLOAT, "timerRemaining"),
  timerRead("timers.timerElapsed", "Get Timer Elapsed Time by Handle", "seconds", "Seconds", FLOAT, "timerElapsed"),
];
