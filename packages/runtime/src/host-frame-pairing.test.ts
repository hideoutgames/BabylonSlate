import { describe, expect, it } from "vitest";
import { HostFrameDriver, type CommandMessage, type HostFrameTarget } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, createMeshComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

const SPEED = 3;
/** Event Tick adds Speed × Delta Seconds to a value and writes it to a material parameter: one command per frame. */
const accumulator: CompiledScript = {
  assetGuid: "accumulator", classId: "Accumulator", parentClassId: "Actor", anchors: [],
  source: `export function onTick(ctx) {
    const value = (ctx.getVariable("value") || 0) + ${SPEED} * ctx.getDeltaSeconds();
    ctx.setVariable("value", value);
    const material = ctx.callComponentFunction(ctx.getComponentById(ctx.self, "mesh"), "getMaterialObject", {}).material;
    ctx.setMaterialFloatParameter(material, "Gain", value);
  }`,
  entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
};

async function accumulatorRuntime(onCommand: (command: CommandMessage) => void) {
  const mesh = createMeshComponent("mesh", "box");
  mesh.properties.materialGuid = "mat";
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    playScene: { name: "Frames", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
      actors: [createActor("counter", "Counter", { classId: "Accumulator", components: [mesh] })] },
    materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: { Gain: { kind: "float", value: 0 } } } },
    onCommand });
  await runtime.loadScripts([accumulator]);
  runtime.realizePlayWorld();
  runtime.start();
  return runtime;
}

/** Deterministic noise in [0, 1) for `n`. */
function noise(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Play a script-driven value through the page's frame driver for `seconds` at `hz`, with vsync timestamps in whole
 * milliseconds (WebKit's coarse timers). Worker mode delivers each frame's commands and its answer 0.2 to 0.9 of a
 * frame after the signal, as messages; in-process runs the frame inside the tick. Returns, per rendered frame, the
 * values that arrived since the frame before and the newest value the frame shows.
 */
async function play(hz: number, seconds: number, worker: boolean) {
  const interval = 1000 / hz;
  let now = 0;
  const pending: Array<{ at: number; deliver: () => void }> = [];
  const arrived: number[] = [];
  let consumed = 0;
  let shown = 0;
  let outgoing: CommandMessage[] = [];
  const runtime = await accumulatorRuntime((command) => outgoing.push(command));
  const receive = (commands: readonly CommandMessage[]) => {
    for (const command of commands) {
      if (command.type === "setMaterialParameter" && command.parameter.kind === "float") arrived.push(command.parameter.value as number);
    }
  };
  const driver = new HostFrameDriver({ takeInput: () => null, now: () => now, timeOrigin: 0 });
  const target: HostFrameTarget = worker ? {
    synchronous: false,
    send: (signal) => {
      // The worker runs the frame; its commands, then its answer, reach the page as one message later.
      const serial = signal.serial;
      const delta = signal.deltaSeconds;
      const frameTimeMs = signal.frameTimeMs;
      pending.push({ at: now + interval * (0.2 + 0.7 * noise(serial)), deliver: () => {
        outgoing = [];
        runtime.frame(delta, { frameTimeMs });
        receive(outgoing);
        driver.frameDone(serial);
      } });
    },
  } : {
    synchronous: true,
    send: (signal) => {
      outgoing = [];
      runtime.frame(signal.deltaSeconds, { frameTimeMs: signal.frameTimeMs });
      receive(outgoing);
    },
  };
  driver.attach(target);
  const frames: Array<{ fresh: number[]; shown: number; paired: boolean }> = [];
  const stamp = (k: number) => Math.floor(1234.5 + k * interval);
  try {
    for (let k = 1; k <= Math.round(hz * seconds); k++) {
      const vsync = stamp(k);
      for (;;) {
        pending.sort((a, b) => a.at - b.at);
        const next = pending[0];
        if (!next || next.at > vsync) break;
        pending.shift();
        now = next.at;
        next.deliver();
      }
      now = vsync;
      driver.beforeSample(vsync);
      // The frame samples: it shows the newest value that has arrived.
      const fresh = arrived.slice(consumed);
      consumed = arrived.length;
      if (fresh.length > 0) shown = fresh.at(-1)!;
      frames.push({ fresh, shown, paired: driver.paired() });
      driver.afterSample(vsync);
    }
  } finally { runtime.stop(); }
  return { frames, interval };
}

describe("script-driven values through the page's frame driver", () => {
  it.each([
    [59.94, true], [90, true], [120, true], [144, true],
    [59.94, false], [144, false],
  ])("shows exactly one new value per rendered frame, each a constant step on, at %s Hz (worker: %s)", async (hz, worker) => {
    const { frames, interval } = await play(hz, 6, worker);
    // The first seconds measure the display; after that every rendered frame brings one value, one interval on.
    const settled = frames.slice(Math.round(hz * 4.5));
    for (const frame of settled) {
      expect(frame.fresh).toHaveLength(1);
      expect(frame.paired).toBe(true);
    }
    const steps = settled.slice(1).map((frame, index) => frame.shown - settled[index]!.shown);
    for (const step of steps) expect(step).toBeCloseTo(steps[0]!, 12);
    expect(steps[0]).toBeCloseTo((SPEED * interval) / 1000, 12);
  });
});
