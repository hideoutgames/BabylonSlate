import { describe, expect, it } from "vitest";
import { FRAME_WATCHDOG_MS, FrameDeltaSmoother, HostFrameDriver, type FrameSignal, type HostFrameTarget } from "./frame-signal";

const RATES = [59.94, 60, 90, 120, 144];

/** Deterministic noise in [0, 1) for `n`. */
function noise(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Feeds `frames` vsync timestamps at `hz` (whole milliseconds when `quantized`, as WebKit's coarse timers give). */
function smooth(smoother: FrameDeltaSmoother, hz: number, frames: number, options: { quantized: boolean; startMs?: number }) {
  const interval = 1000 / hz;
  const start = options.startMs ?? 1234.567;
  const stamp = (k: number) => (options.quantized ? Math.floor(start + k * interval) : start + k * interval);
  const outputs: number[] = [];
  let real = 0;
  let shown = 0;
  let worstDrift = 0;
  for (let k = 1; k <= frames; k++) {
    const delta = stamp(k) - stamp(k - 1);
    const output = smoother.next(delta);
    outputs.push(output);
    real += delta;
    shown += output;
    worstDrift = Math.max(worstDrift, Math.abs(real - shown));
  }
  return { outputs, worstDrift };
}

describe("FrameDeltaSmoother", () => {
  it.each(RATES)("gives the same delta every frame at %s Hz through 1 ms timestamps, within one interval of real time", (hz) => {
    const smoother = new FrameDeltaSmoother();
    const { outputs, worstDrift } = smooth(smoother, hz, Math.round(hz * 10), { quantized: true });
    // The first seconds measure the display; from then on every frame is the same, bit for bit.
    const settled = outputs.slice(Math.round(hz * 4));
    expect(new Set(settled).size).toBe(1);
    expect(settled[0]).toBeCloseTo(1000 / hz, 9);
    expect(worstDrift).toBeLessThan(1000 / hz);
    expect(Math.abs(smoother.residualMs)).toBeLessThanOrEqual(0.15 * (1000 / hz) + 1e-9);
  });

  it.each(RATES)("gives the same delta every frame at %s Hz from exact timestamps", (hz) => {
    const { outputs } = smooth(new FrameDeltaSmoother(), hz, Math.round(hz * 6), { quantized: false });
    const settled = outputs.slice(Math.round(hz * 4));
    expect(new Set(settled).size).toBe(1);
    expect(settled[0]).toBeCloseTo(1000 / hz, 9);
  });

  it("passes a missed vsync as exactly two intervals and a stall as the time it took", () => {
    const smoother = new FrameDeltaSmoother();
    smooth(smoother, 60, 600, { quantized: true });
    expect(smoother.next(1000 / 30)).toBeCloseTo(2000 / 60, 9);
    expect(smoother.next(1000 / 60)).toBeCloseTo(1000 / 60, 9);
    // 0.6 of an interval late is no whole number of intervals: passed on as it is, with the residual carried so far.
    const carried = smoother.residualMs;
    expect(smoother.next(1.6 * (1000 / 60))).toBeCloseTo(1.6 * (1000 / 60) + carried, 9);
    expect(smoother.residualMs).toBe(0);
  });

  it("measures the display again when its refresh rate changes", () => {
    const smoother = new FrameDeltaSmoother();
    const before = smooth(smoother, 60, 300, { quantized: true });
    expect(before.outputs.at(-1)).toBeCloseTo(1000 / 60, 9);
    const after = smooth(smoother, 144, 144 * 6, { quantized: true, startMs: 9876.5 });
    const settled = after.outputs.slice(144 * 4);
    expect(new Set(settled).size).toBe(1);
    expect(settled[0]).toBeCloseTo(1000 / 144, 9);
  });

  // A ProMotion display ramping between 120 and 60 Hz, and Low Power Mode halving the animation-frame rate mid-session
  // (WebKit throttles 60 to 30 and 120 to 60), each way and back, through 1 ms timestamps.
  it.each([
    [120, 60],
    [60, 30],
    [60, 120],
    [30, 60],
  ])("follows a display that goes from %s to %s Hz and back with every delta whole intervals of the new rate", (from, to) => {
    const smoother = new FrameDeltaSmoother();
    let startMs = 1234.567;
    let fastest = 0;
    for (const hz of [from, to, from]) {
      const { outputs, worstDrift } = smooth(smoother, hz, hz * 3, { quantized: true, startMs });
      startMs += 3000 + 0.25;
      fastest = Math.max(fastest, hz);
      // Within a second of the change every frame passes on exactly one frame of the new rate.
      const settled = outputs.slice(hz);
      expect(new Set(settled).size).toBe(1);
      expect(settled[0]).toBeCloseTo(1000 / hz, 9);
      expect(worstDrift).toBeLessThan(2 * (1000 / Math.min(from, to)));
      // A slower rate whose frames are whole multiples of the measured interval keeps the finer measurement (two
      // intervals a frame), so going back needs no new measurement; a faster rate is measured again.
      expect(smoother.intervalMs).toBeCloseTo(1000 / fastest, 9);
    }
  });

  it("forgets the residual on reset but keeps the measured interval", () => {
    const smoother = new FrameDeltaSmoother();
    smooth(smoother, 120, 120 * 5, { quantized: true });
    smoother.reset();
    expect(smoother.residualMs).toBe(0);
    expect(smoother.next(1000 / 120)).toBeCloseTo(1000 / 120, 9);
    expect(smoother.next(0)).toBe(0);
  });
});

/**
 * A page drawing at `hz` and a game worker that answers each frame signal `latency(serial)` milliseconds after it was
 * sent. Each vsync runs the render loop's game-frame hooks around a sample that reads the newest answered frame, as
 * Play does; events are processed in time order.
 */
function simulate(hz: number, vsyncs: number, latency: (serial: number) => number | null) {
  const interval = 1000 / hz;
  let now = 0;
  const stalls: Array<{ serial: number; waited: number }> = [];
  const driver = new HostFrameDriver({ takeInput: () => null, now: () => now, timeOrigin: 0, onStall: (serial, waited) => stalls.push({ serial, waited }) });
  const sent: Array<FrameSignal & { at: number }> = [];
  const answers: Array<{ at: number; serial: number }> = [];
  let newest = 0;
  const target: HostFrameTarget = {
    synchronous: false,
    send: (signal) => {
      sent.push({ ...signal, at: now });
      const wait = latency(signal.serial);
      if (wait !== null) answers.push({ at: now + wait, serial: signal.serial });
    },
  };
  driver.attach(target);
  const shown: number[] = [];
  const paired: boolean[] = [];
  for (let k = 1; k <= vsyncs; k++) {
    const vsync = k * interval;
    for (;;) {
      answers.sort((a, b) => a.at - b.at);
      const answer = answers[0];
      if (!answer || answer.at > vsync) break;
      answers.shift();
      now = answer.at;
      newest = Math.max(newest, answer.serial);
      driver.frameDone(answer.serial);
    }
    now = vsync;
    driver.beforeSample(vsync);
    shown.push(newest);
    paired.push(driver.paired());
    driver.afterSample(vsync);
  }
  return { sent, shown, paired, stalls, driver, interval, answer: (serial: number) => driver.frameDone(serial) };
}

describe("HostFrameDriver", () => {
  it.each([60, 144])("shows logic frame k on frame k + 1, every frame, at %s Hz with 0.2 to 0.9 of a frame of worker latency", (hz) => {
    const interval = 1000 / hz;
    const { sent, shown, paired, stalls } = simulate(hz, hz * 3, (serial) => interval * (0.2 + 0.7 * noise(serial)));
    // Frame k + 1 presents the answer to the signal frame k sent: no repeat, no skip.
    for (let k = 1; k < shown.length; k++) expect(shown[k]).toBe(k);
    expect(paired.slice(1).every(Boolean)).toBe(true);
    expect(sent).toHaveLength(hz * 3);
    // Each signal stands for its vsync; after the first, each carries one interval.
    sent.forEach((signal, index) => expect(signal.frameTimeMs).toBeCloseTo((index + 1) * interval, 9));
    expect(sent[0]!.deltaSeconds).toBe(0);
    for (const signal of sent.slice(1)) expect(signal.deltaSeconds).toBeCloseTo(interval / 1000, 12);
    expect(stalls).toEqual([]);
  });

  it("sends a late frame from its answer, standing for the missed vsync, so no logic frame is lost", () => {
    const hz = 60;
    const interval = 1000 / hz;
    const { sent, shown, paired } = simulate(hz, 30, (serial) => (serial === 10 ? interval * 1.05 : interval * 0.5));
    // Signal 10 answers just after vsync 11: frame 11 repeats frame 9's pose and is not paired. Frame 11's signal and
    // its answer both land before vsync 12, which shows it: motion catches up, and every logic frame ran.
    expect(shown.slice(9, 13)).toEqual([9, 9, 11, 12]);
    expect(paired[10]).toBe(false);
    expect(paired[11]).toBe(true);
    // Frame 11's signal leaves from the answer, at once, standing for vsync 11.
    const late = sent[10]!;
    expect(late.serial).toBe(11);
    expect(late.at).toBeCloseTo(10 * interval + interval * 1.05, 9);
    expect(late.frameTimeMs).toBeCloseTo(11 * interval, 9);
    // One signal per vsync, each one interval on.
    expect(sent).toHaveLength(30);
    for (const signal of sent.slice(1)) expect(signal.deltaSeconds).toBeCloseTo(interval / 1000, 12);
    for (let k = 12; k < shown.length; k++) expect(shown[k]).toBe(k);
  });

  it("folds the time of vsyncs missed while a frame runs long into the next signal", () => {
    const hz = 60;
    const interval = 1000 / hz;
    const { sent } = simulate(hz, 20, (serial) => (serial === 5 ? interval * 2.5 : interval * 0.3));
    // Signal 5 left at vsync 5 and answers between vsyncs 7 and 8; the frame it frees stands for vsync 7.
    expect(sent[5]!.frameTimeMs).toBeCloseTo(7 * interval, 9);
    expect(sent[5]!.deltaSeconds).toBeCloseTo((2 * interval) / 1000, 12);
    expect(sent[6]!.deltaSeconds).toBeCloseTo(interval / 1000, 12);
  });

  it("tells how long the game took to answer and how many frames found it still busy", () => {
    // 50 Hz: a prompt game answers within each frame; one that takes 30 ms is still busy at every other frame or more.
    const prompt = simulate(50, 50, () => 5).driver.pace;
    expect(prompt).toMatchObject({ ticks: 50, busyTicks: 0 });
    expect(prompt.answerMs).toBeCloseTo(5);
    const slow = simulate(50, 50, () => 30).driver.pace;
    expect(slow.answerMs).toBeCloseTo(30);
    expect(slow.busyTicks).toBeGreaterThanOrEqual(25);
  });

  it("restores the credit when an answer never comes, reports it, and ignores the stale answer later", () => {
    const hz = 60;
    const interval = 1000 / hz;
    const { sent, stalls, driver, answer } = simulate(hz, 40, (serial) => (serial === 3 ? null : interval * 0.4));
    expect(stalls).toHaveLength(1);
    expect(stalls[0]!.serial).toBe(3);
    expect(stalls[0]!.waited).toBeGreaterThanOrEqual(FRAME_WATCHDOG_MS);
    // Signal 3 left at vsync 3; the first vsync 250 ms later sends the next one, and frames go on.
    const resumed = sent[3]!;
    expect(resumed.serial).toBe(4);
    let vsync = 4;
    while (vsync * interval - 3 * interval < FRAME_WATCHDOG_MS) vsync++;
    expect(resumed.frameTimeMs).toBe(vsync * interval);
    expect(sent.length).toBeGreaterThan(20);
    const outstanding = driver.serial;
    answer(3);
    expect(driver.paired()).toBe(false);
    answer(outstanding);
    expect(driver.paired()).toBe(true);
  });

  it("runs an in-process frame before the sample, carrying the frame's input, and sends none while suspended", () => {
    const runs: Array<{ serial: number; deltaSeconds: number; input: number }> = [];
    const order: string[] = [];
    const inputs = new Map([[2, new ArrayBuffer(4)]]);
    const driver = new HostFrameDriver({ takeInput: (serial) => inputs.get(serial) ?? null, timeOrigin: 1000 });
    driver.attach({
      synchronous: true,
      send: (signal) => {
        order.push(`run ${signal.serial}`);
        runs.push({ serial: signal.serial, deltaSeconds: signal.deltaSeconds, input: signal.input?.byteLength ?? -1 });
      },
    });
    const frame = (at: number) => {
      driver.beforeSample(at);
      order.push(`sample ${driver.paired()}`);
      driver.afterSample(at);
    };
    frame(10);
    frame(20);
    driver.setSuspended(true);
    frame(30);
    driver.setSuspended(false);
    frame(40);
    expect(order).toEqual(["run 1", "sample true", "run 2", "sample true", "sample true", "run 3", "sample true"]);
    // The first frame and the first after a resume carry no elapsed time.
    expect(runs).toEqual([
      { serial: 1, deltaSeconds: 0, input: -1 },
      { serial: 2, deltaSeconds: 0.01, input: 4 },
      { serial: 3, deltaSeconds: 0, input: -1 },
    ]);
  });
});
