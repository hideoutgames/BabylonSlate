import { describe, expect, it } from "vitest";
import type { ActorDefaults } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

function ticker(classId: string, parentClassId: string, actorDefaults?: ActorDefaults): CompiledScript {
  return {
    assetGuid: classId.toLowerCase(), classId, parentClassId, anchors: [],
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    source: `export function onTick(ctx) { ctx.self.setVariable("ticks", (ctx.self.getVariable("ticks") ?? 0) + 1); }`,
    ...(actorDefaults ? { actorDefaults } : {}),
  };
}

describe("Actor Defaults", () => {
  it("skips Event Tick when it resolves to Disabled along the Class chain", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts([
        ticker("Base", "Actor", { eventTick: "disabled", generateHitEvents: false }),
        ticker("Inheriting", "Base", { eventTick: "inherit" }),
        ticker("Reenabled", "Base", { eventTick: "enabled", generateHitEvents: true }),
        ticker("Plain", "Actor"),
      ]);
      runtime.start();
      const spawn = (classId: string) => runtime.spawnScriptedActor({ classId })!;
      const [base, inheriting, reenabled, plain] = ["Base", "Inheriting", "Reenabled", "Plain"].map(spawn);
      runtime.tick();
      runtime.tick();
      expect(base!.getVariable("ticks")).toBeUndefined();
      expect(inheriting!.getVariable("ticks")).toBeUndefined();
      expect(inheriting!.generateHitEvents).toBe(false);
      expect(reenabled!.getVariable("ticks")).toBe(2);
      expect(reenabled!.generateHitEvents).toBe(true);
      expect(plain!.getVariable("ticks")).toBe(2);
    } finally {
      runtime.stop();
    }
  });
});

/** Each Event Tick appends [tick index, Event Tick Delta Seconds, Get Delta Seconds] to the actor's `log`. */
function intervalTicker(classId: string, actorDefaults?: ActorDefaults, input?: string): CompiledScript {
  return {
    assetGuid: classId.toLowerCase(), classId, parentClassId: "Actor", anchors: [],
    entryPoints: [
      { name: "onTick", event: "onTick", isAsync: false },
      ...(input ? [{ name: "onInput", event: "onInput", isAsync: false }] : []),
    ],
    source: `export function onTick(ctx) {
        const log = ctx.self.getVariable("log") ?? [];
        log.push([ctx.tickIndex, ctx.deltaSeconds, ctx.getDeltaSeconds()]);
        ctx.self.setVariable("log", log);
      }
      ${input ?? ""}`,
    ...(actorDefaults ? { actorDefaults } : {}),
  };
}

type TickLog = Array<[number, number, number]>;
const logOf = (actor: Actor): TickLog => (actor.getVariable("log") as TickLog | undefined) ?? [];
const tickIndices = (actor: Actor) => logOf(actor).map(([tickIndex]) => tickIndex);

/** A fixed step of 0.25 s keeps every sum exact; a Tick Interval of 1 s is then 4 frames of `tick()`. */
const STEP = 0.25;

async function intervalRuntime(scripts: CompiledScript[]) {
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: STEP });
  await runtime.loadScripts(scripts);
  runtime.start();
  return runtime;
}

/** Eight actors of one Class with a 1 s interval, ticked 8 frames of 0.25 s, then two of them destroyed and 8 more. */
async function staggerScenario() {
  const runtime = await intervalRuntime([intervalTicker("Crowd", { tickInterval: 1 })]);
  try {
    const actors = Array.from({ length: 8 }, () => runtime.spawnScriptedActor({ classId: "Crowd" })!);
    for (let step = 0; step < 8; step++) runtime.tick();
    // Destruction clears an actor's variables, so its log is kept from here.
    const before = actors.map(actor => [...logOf(actor)]);
    runtime.getWorld().destroyActor(actors[0]!.guid);
    runtime.getWorld().destroyActor(actors[5]!.guid);
    for (let step = 0; step < 8; step++) runtime.tick();
    return { before, logs: actors.map((actor, index) => actor.destroyed ? before[index]! : logOf(actor)) };
  } finally {
    runtime.stop();
  }
}

describe("Actor Defaults Tick Interval", () => {
  it("spreads one Class's actors evenly over the interval and keeps each one's phase when others are destroyed", async () => {
    const { before, logs } = await staggerScenario();
    const ticks = (log: TickLog) => log.map(([tickIndex]) => tickIndex);
    const perFrame = new Map<number, number>();
    for (const log of before) for (const tickIndex of ticks(log)) perFrame.set(tickIndex, (perFrame.get(tickIndex) ?? 0) + 1);
    // Eight actors ticking once a second, four frames a second: two on each frame, never all on one.
    expect([...perFrame].sort(([a], [b]) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(tickIndex => [tickIndex, 2]));
    // Spawn orders 1 and 2 start half and three quarters of an interval from their first Event Tick (phases 1/2
    // and 1/4), so they tick on frames 1, 5, 9, 13 and 2, 6, 10, 14, before and after the destroys.
    expect(ticks(logs[1]!)).toEqual([1, 5, 9, 13]);
    expect(ticks(logs[2]!)).toEqual([2, 6, 10, 14]);
    // Each tick but the first covers the whole interval; the first covers the frames since the actor spawned.
    expect(logs[1]!.map(([, delta]) => delta)).toEqual([0.5, 1, 1, 1]);
    expect(logs[2]![0]).toEqual([2, 0.75, 0.75]);
    // Spawn order 0 (phase 0) waits one whole interval; spawn order 3 (phase 3/4) ticks on its first frame.
    expect(logs[0]!).toEqual([[3, 1, 1], [7, 1, 1]]);
    expect(logs[3]![0]).toEqual([0, 0.25, 0.25]);
  });

  it("repeats the same ticks and deltas in two runs of one scenario", async () => {
    const first = await staggerScenario();
    const second = await staggerScenario();
    expect(second.logs).toEqual(first.logs);
    // Eight actors twice in the first 8 steps, the six survivors twice in the next 8.
    expect(first.logs.flat()).toHaveLength(28);
  });

  it("counts the interval in game time, across a time dilation change and a game pause", async () => {
    const runtime = await intervalRuntime([intervalTicker("Slow", { tickInterval: 1 }), intervalTicker("Fast")]);
    try {
      // Spawned first (phase 0), so its first Event Tick waits one whole second of game time.
      const slow = runtime.spawnScriptedActor({ classId: "Slow" })!;
      const fast = runtime.spawnScriptedActor({ classId: "Fast" })!;
      runtime.tick(); runtime.tick(); runtime.tick();
      runtime.setTimeDilation(0.5);
      runtime.tick(); runtime.tick();
      runtime.setGamePaused(true);
      runtime.tick(); runtime.tick();
      runtime.setGamePaused(false);
      for (let frame = 0; frame < 8; frame++) runtime.tick();
      // Frame 4 reaches 1 s: three full frames and two dilated ones. The next second takes eight dilated frames after
      // the pause, which added nothing: frame 14.
      expect(logOf(slow)).toEqual([[4, 1, 1], [14, 1, 1]]);
      // The unthrottled actor in the same world still reads one frame, from Get Delta Seconds too.
      expect(logOf(fast)).toEqual([
        [0, 0.25, 0.25], [1, 0.25, 0.25], [2, 0.25, 0.25],
        ...[3, 4, 7, 8, 9, 10, 11, 12, 13, 14].map(tickIndex => [tickIndex, 0.125, 0.125]),
      ]);
    } finally {
      runtime.stop();
    }
  });

  it("dispatches input every frame while Event Tick waits for its interval", async () => {
    const input = `export function onInput(ctx) {
        const keys = ctx.self.getVariable("keys") ?? [];
        keys.push(ctx.tickIndex + ":" + ctx.getPressedKeys().join(","));
        ctx.self.setVariable("keys", keys);
      }`;
    const runtime = await intervalRuntime([intervalTicker("Pilot", { tickInterval: 1 }, input)]);
    try {
      const pilot = runtime.spawnScriptedActor({ classId: "Pilot" })!;
      runtime.tick();
      runtime.pushInput([{ kind: "key", tick: 1, code: "Space", phase: "down" }]);
      runtime.tick();
      runtime.pushInput([{ kind: "key", tick: 2, code: "Space", phase: "up" }]);
      runtime.tick(); runtime.tick(); runtime.tick();
      expect(tickIndices(pilot)).toEqual([3]);
      // The press and the release both land before its Event Tick, each seen on the frame it happens.
      expect(pilot.getVariable("keys")).toEqual(["0:", "1:Space", "2:", "3:", "4:"]);
    } finally {
      runtime.stop();
    }
  });

  it("ticks on the first frame at or past each due time, keeping the phase, so the deltas add up to the time passed", async () => {
    const runtime = await intervalRuntime([
      intervalTicker("Short", { tickInterval: 0.1 }),
      intervalTicker("Under", { tickInterval: 0.6 }),
      intervalTicker("Over", { tickInterval: 0.65 }),
    ]);
    try {
      const [short, under, over] = ["Short", "Under", "Over"].map(classId => runtime.spawnScriptedActor({ classId })!);
      for (let frame = 0; frame < 11; frame++) runtime.tick();
      // Shorter than a frame: every frame, each with that frame's delta.
      expect(logOf(short!)).toEqual(Array.from({ length: 11 }, (_, tickIndex) => [tickIndex, 0.25, 0.25]));
      // Spawn order 1 (phase 1/2): due at 0.3, 0.9, 1.5, 2.1 and 2.7 s, so the frames ending at 0.5, 1, 1.5, 2.25 and
      // 2.75 s. An overshoot does not push the next due time back, so the deltas average the interval.
      expect(logOf(under!)).toEqual([[1, 0.5, 0.5], [3, 0.5, 0.5], [5, 0.5, 0.5], [8, 0.75, 0.75], [10, 0.5, 0.5]]);
      // Spawn order 2 (phase 1/4): due at 0.4875, 1.1375, 1.7875 and 2.4375 s.
      expect(logOf(over!)).toEqual([[1, 0.5, 0.5], [4, 0.75, 0.75], [7, 0.75, 0.75], [9, 0.5, 0.5]]);
      // Each actor's deltas add up to the time from its spawn to the end of its last Event Tick's frame.
      expect(logOf(under!).reduce((sum, [, delta]) => sum + delta, 0)).toBe(2.75);
      expect(logOf(over!).reduce((sum, [, delta]) => sum + delta, 0)).toBe(2.5);
    } finally {
      runtime.stop();
    }
  });
});

describe("Tick Interval at the display's frame rate", () => {
  async function frameRuntime(scripts: CompiledScript[]) {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    await runtime.loadScripts(scripts);
    runtime.start();
    return runtime;
  }

  it.each([
    // Phase 0: due at 0.5, 1, 1.5 and 2 s, on the frames that end there.
    { hz: 144, ticks: [71, 143, 215, 287] },
    { hz: 60, ticks: [29, 59, 89, 119] },
    { hz: 30, ticks: [14, 29, 44, 59] },
  ])("ticks every 0.5 s at $hz Hz, each Delta Seconds the time since the last", async ({ hz, ticks }) => {
    const runtime = await frameRuntime([intervalTicker("Half", { tickInterval: 0.5 })]);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "Half" })!;
      for (let frame = 0; frame < 2 * hz; frame++) runtime.frame(1 / hz);
      const log = logOf(actor);
      expect(log.map(([tickIndex]) => tickIndex)).toEqual(ticks);
      for (const [, delta, read] of log) {
        expect(delta).toBeCloseTo(0.5, 12);
        expect(read).toBe(delta);
      }
      // The deltas add up to the two seconds that passed.
      expect(log.reduce((sum, [, delta]) => sum + delta, 0)).toBeCloseTo(2, 12);
    } finally {
      runtime.stop();
    }
  });

  it("puts eight actors of one Class on eight different frames at 144 Hz, the same in every run", async () => {
    const firstTicks = async () => {
      const runtime = await frameRuntime([intervalTicker("Crowd", { tickInterval: 0.5 })]);
      try {
        const actors = Array.from({ length: 8 }, () => runtime.spawnScriptedActor({ classId: "Crowd" })!);
        for (let frame = 0; frame < 72; frame++) runtime.frame(1 / 144);
        return actors.map(actor => logOf(actor)[0]?.[0]);
      } finally {
        runtime.stop();
      }
    };
    // Phases 0, 1/2, 1/4, 3/4, 1/8, 5/8, 3/8 and 7/8 of the interval before the first due time.
    const first = await firstTicks();
    expect(first).toEqual([71, 35, 53, 17, 62, 26, 44, 8]);
    expect(await firstTicks()).toEqual(first);
  });

  it("applies a changed interval at once, keeping the current wait unless the new interval is shorter", async () => {
    const runtime = await intervalRuntime([intervalTicker("Tuned", { tickInterval: 1 })]);
    try {
      const actor = runtime.spawnScriptedActor({ classId: "Tuned" })!;
      runtime.tick(); runtime.tick();
      // Half a second left of the first wait; a 0.25 s interval cuts it to 0.25 s.
      actor.tickInterval = 0.25;
      runtime.tick(); runtime.tick(); runtime.tick();
      // 0 is every frame.
      actor.tickInterval = 0;
      runtime.tick(); runtime.tick();
      // From every frame, a new interval starts afresh: one whole interval at phase 0.
      actor.tickInterval = 2;
      for (let frame = 0; frame < 8; frame++) runtime.tick();
      expect(logOf(actor)).toEqual([
        [2, 0.75, 0.75], [3, 0.25, 0.25], [4, 0.25, 0.25], [5, 0.25, 0.25], [6, 0.25, 0.25], [14, 2, 2],
      ]);
    } finally {
      runtime.stop();
    }
  });
});

/** A Class with a 1 s Tick Interval whose Event Tick logs as `intervalTicker`'s, then runs `body`; `extra` declares `functions`. */
function scriptedTicker(classId: string, body: string, extra = "", isAsync = false, functions: string[] = []): CompiledScript {
  return {
    assetGuid: classId.toLowerCase(), classId, parentClassId: "Actor", anchors: [], actorDefaults: { tickInterval: 1 },
    entryPoints: [{ name: "onTick", event: "onTick", isAsync }, ...functions.map(name => ({ name, isAsync: false }))],
    source: `export ${isAsync ? "async " : ""}function onTick(ctx) {
        const log = ctx.self.getVariable("log") ?? [];
        log.push([ctx.tickIndex, ctx.deltaSeconds, ctx.getDeltaSeconds()]);
        ctx.self.setVariable("log", log);
        ${body}
      }
${extra}`,
  };
}

const settle = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };

describe("Get Delta Seconds around a Tick Interval Event Tick", () => {
  it("reads the world step again in a Delay that resumes after the tick that started it", async () => {
    const runtime = await intervalRuntime([scriptedTicker("Waiter", `
        if (ctx.tickIndex !== 3) return;
        await ctx.delay(0.5);
        ctx.self.setVariable("resumed", ctx.getDeltaSeconds());`, "", true)]);
    try {
      const waiter = runtime.spawnScriptedActor({ classId: "Waiter" })!;
      for (let step = 0; step < 8; step++) { runtime.tick(); await settle(); }
      expect(logOf(waiter)[0]).toEqual([3, 1, 1]);
      // The Delay started in the tick that read 1 s resumes on a later frame, which reads one frame.
      expect(waiter.getVariable("resumed")).toBe(0.25);
    } finally {
      runtime.stop();
    }
  });

  it("stops reading an Event Tick's delta once it throws or trips the infinite loop guard", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: STEP, loopCount: 5 });
    await runtime.loadScripts([
      scriptedTicker("Faulty", `
        if (ctx.tickIndex === 3) throw new Error("tick failed");
        if (ctx.tickIndex === 7) for (;;) ctx.checkInfiniteLoop();`),
      intervalTicker("Steady"),
    ]);
    runtime.start();
    try {
      const faulty = runtime.spawnScriptedActor({ classId: "Faulty" })!;
      const steady = runtime.spawnScriptedActor({ classId: "Steady" })!;
      for (let step = 0; step < 10; step++) runtime.tick();
      expect(tickIndices(faulty)).toEqual([3, 7]);
      expect(logOf(faulty)[0]).toEqual([3, 1, 1]);
      // Later in the frame whose Event Tick threw, and on the frame after the loop aborted frame 7's actors.
      expect(logOf(steady).filter(([tickIndex]) => tickIndex === 3 || tickIndex === 8)).toEqual([[3, 0.25, 0.25], [8, 0.25, 0.25]]);
    } finally {
      runtime.stop();
    }
  });

  it("gives a function called from the Event Tick the caller's delta, and Begin Play of an actor it spawns one step", async () => {
    const runtime = await intervalRuntime([
      scriptedTicker("Caller", `
        if (ctx.tickIndex !== 3) return;
        ctx.invokeFunction(ctx.self.getVariable("callee"), "Probe", {});
        ctx.spawnActor("Spawned");`),
      scriptedTicker("Callee", "", `export function Probe(ctx) { ctx.self.setVariable("probed", ctx.getDeltaSeconds()); }`, false, ["Probe"]),
      {
        assetGuid: "spawned", classId: "Spawned", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
        source: `export function begin(ctx) { ctx.self.setVariable("began", ctx.getDeltaSeconds()); }`,
      },
    ]);
    try {
      const caller = runtime.spawnScriptedActor({ classId: "Caller" })!;
      // Spawn order 1 (phase 1/2) puts the callee's own Event Ticks on frames 1 and 5, never on frame 3.
      const callee = runtime.spawnScriptedActor({ classId: "Callee" })!;
      caller.setVariable("callee", callee);
      for (let frame = 0; frame < 5; frame++) runtime.tick();
      expect(tickIndices(callee)).toEqual([1]);
      // Called synchronously from the caller's 1 s Event Tick, the function runs as part of that tick.
      expect(callee.getVariable("probed")).toBe(1);
      // A spawn made mid-tick begins play after the actors phase, outside the Event Tick.
      const spawned = runtime.getWorld().getActors().filter(actor => actor.classId === "Spawned");
      expect(spawned.map(actor => actor.getVariable("began"))).toEqual([0.25]);
    } finally {
      runtime.stop();
    }
  });

  it("runs only the input events of a Class with a Tick Interval and no Event Tick", async () => {
    const runtime = await intervalRuntime([{
      assetGuid: "listener", classId: "Listener", parentClassId: "Actor", anchors: [], actorDefaults: { tickInterval: 1 },
      entryPoints: [{ name: "onInput", event: "onInput", isAsync: false }],
      source: `export function onInput(ctx) { ctx.self.setVariable("inputs", (ctx.self.getVariable("inputs") ?? 0) + 1); }`,
    }]);
    try {
      const listener = runtime.spawnScriptedActor({ classId: "Listener" })!;
      for (let step = 0; step < 6; step++) runtime.tick();
      expect(listener.getVariable("inputs")).toBe(6);
      expect(listener.tickInterval).toBe(1);
      // With no Event Tick, no schedule runs.
      expect(listener.tickIntervalScheduled).toBe(0);
    } finally {
      runtime.stop();
    }
  });
});
