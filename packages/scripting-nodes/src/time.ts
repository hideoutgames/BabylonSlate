import {
  pin,
  structRef,
  type NodeDefinition,
  EXEC,
  FLOAT,
  INT,
  ENGINE_DATE_STRUCT_ID,
  ENGINE_TIME_STRUCT_ID,
} from "@haptic/scripting";

/**
 * Time: global nodes with no Target. Delta Seconds, Frame Count, Time Dilation and
 * Game and Real Time read the game's frame clock; Time Now, Date Now, their local
 * variants and Time MS read the wall clock, so they differ between runs.
 */
export const timeNodes: NodeDefinition[] = [
  {
    id: "time.getDeltaSeconds",
    title: "Get Delta Seconds",
    category: "time",
    searchAliases: ["dt", "delta time", "frame time", "step"],
    pure: true,
    pins: () => [pin("deltaSeconds", "Delta Seconds", "out", FLOAT)],
    codegen: () => ({ deltaSeconds: "ctx.getDeltaSeconds()" }),
  },
  {
    id: "time.getCurrentFrameCount",
    title: "Get Current Frame Count",
    category: "time",
    searchAliases: ["frame number", "frame index", "tick count"],
    pure: true,
    pins: () => [pin("frameCount", "Frame Count", "out", INT)],
    codegen: () => ({ frameCount: "ctx.getFrameCount()" }),
  },
  {
    id: "time.getTimeNow",
    title: "Get Time Now",
    category: "time",
    searchAliases: ["clock", "utc", "hour", "minute", "second", "time of day"],
    pure: true,
    pins: () => [pin("time", "Time", "out", structRef(ENGINE_TIME_STRUCT_ID))],
    codegen: () => ({ time: "ctx.getTimeNow()" }),
  },
  {
    id: "time.getDateNow",
    title: "Get Date Now",
    category: "time",
    searchAliases: ["calendar", "today", "utc", "year", "month", "day"],
    pure: true,
    pins: () => [pin("date", "Date", "out", structRef(ENGINE_DATE_STRUCT_ID))],
    codegen: () => ({ date: "ctx.getDateNow()" }),
  },
  {
    id: "time.getLocalTimeNow",
    title: "Get Local Time Now",
    category: "time",
    searchAliases: ["clock", "local", "hour", "minute", "second", "time of day", "time zone"],
    pure: true,
    pins: () => [pin("time", "Time", "out", structRef(ENGINE_TIME_STRUCT_ID))],
    codegen: () => ({ time: "ctx.getLocalTimeNow()" }),
  },
  {
    id: "time.getLocalDateNow",
    title: "Get Local Date Now",
    category: "time",
    searchAliases: ["calendar", "today", "local", "year", "month", "day", "time zone"],
    pure: true,
    pins: () => [pin("date", "Date", "out", structRef(ENGINE_DATE_STRUCT_ID))],
    codegen: () => ({ date: "ctx.getLocalDateNow()" }),
  },
  {
    id: "time.getTimeDilation",
    title: "Get Time Dilation",
    category: "time",
    searchAliases: ["slow motion", "slomo", "time scale", "game speed"],
    pure: true,
    pins: () => [pin("timeDilation", "Time Dilation", "out", FLOAT)],
    codegen: () => ({ timeDilation: "ctx.getTimeDilation()" }),
  },
  {
    id: "time.setTimeDilation",
    title: "Set Time Dilation",
    category: "time",
    searchAliases: ["slow motion", "slomo", "time scale", "game speed", "bullet time"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("timeDilation", "Time Dilation", "in", FLOAT, "data", true, 1),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setTimeDilation(${ctx.input("timeDilation")});`);
    },
  },
  {
    id: "time.getGameTimeSeconds",
    title: "Get Game Time In Seconds",
    category: "time",
    searchAliases: ["elapsed", "time since start", "world time", "game clock"],
    pure: true,
    pins: () => [pin("seconds", "Seconds", "out", FLOAT)],
    codegen: () => ({ seconds: "ctx.getGameTimeSeconds()" }),
  },
  {
    id: "time.getRealTimeSeconds",
    title: "Get Real Time In Seconds",
    category: "time",
    searchAliases: ["elapsed", "unscaled time", "real time", "time since start"],
    pure: true,
    pins: () => [pin("seconds", "Seconds", "out", FLOAT)],
    codegen: () => ({ seconds: "ctx.getRealTimeSeconds()" }),
  },
  {
    id: "time.getTimeMs",
    title: "Get Time In Milliseconds",
    category: "time",
    searchAliases: ["unix", "epoch", "timestamp", "milliseconds", "now"],
    pure: true,
    pins: () => [pin("milliseconds", "Milliseconds", "out", FLOAT)],
    codegen: () => ({ milliseconds: "ctx.getTimeMs()" }),
  },
];
