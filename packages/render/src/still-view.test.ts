import { describe, expect, it } from "vitest";
import { RenderScheduler } from "./render-scheduler";

const VSYNC = 1000 / 60;

/** An idle editor viewport at 60 FPS with Half Rate When Idle on, whose owner records its frames. */
function idleView() {
  const scheduler = new RenderScheduler();
  scheduler.setAlwaysRender(true);
  scheduler.setFrameCap(60);
  scheduler.setIdleHalfRate(true);
  scheduler.holdStillPictures();
  return scheduler;
}

/** 60 Hz display callbacks in [from, to); each drawn frame is recorded as `picture(now)` where the scheduler asks. */
function drive(scheduler: RenderScheduler, from: number, to: number, picture: (now: number) => number | null, duringFrame?: (now: number) => void) {
  const drawn: number[] = [];
  let recorded = 0;
  for (let vsync = Math.ceil(from / VSYNC - 1e-9); vsync * VSYNC < to; vsync += 1) {
    const now = vsync * VSYNC;
    if (!scheduler.shouldRender(now)) {
      scheduler.noteUndrawnFrame(VSYNC);
      continue;
    }
    const records = scheduler.recordsFrame(now);
    scheduler.takeFrameDelta(VSYNC);
    duringFrame?.(now);
    scheduler.noteRendered(now);
    if (records) {
      recorded += 1;
      scheduler.noteRecorded(now, picture(now));
    }
    drawn.push(now);
  }
  return { drawn, recorded };
}

const STILL = () => 7;

describe("an idle view that stands still", () => {
  it("draws one check a second once half a second of its frames came out alike", () => {
    const scheduler = idleView();
    drive(scheduler, 0, 3000, STILL);
    expect(scheduler.gateState(3000)).toMatchObject({ halfRate: true, still: true });
    const before = scheduler.stats();
    const { drawn } = drive(scheduler, 3000, 13_000, STILL);
    expect(drawn).toHaveLength(10);
    const after = scheduler.stats();
    expect(after.renderedFrames - before.renderedFrames).toBe(10);
    // Every other due frame was answered with the picture the view holds.
    expect(after.stillFrames - before.stillFrames).toBe(290);
  });

  it("draws on at half rate while each frame differs, and records only a few of them", () => {
    const scheduler = idleView();
    drive(scheduler, 0, 3000, (now) => now);
    const { drawn, recorded } = drive(scheduler, 3000, 63_000, (now) => now);
    expect(drawn).toHaveLength(1800);
    expect(recorded).toBeLessThan(60);
    expect(scheduler.stats().stillFrames).toBe(0);
  });

  it("never holds content that changes several times a second", () => {
    // A flipbook at 4 FPS: runs of equal frames, none half a second long.
    const scheduler = idleView();
    drive(scheduler, 0, 30_000, (now) => Math.floor(now / 250));
    expect(scheduler.stats().stillFrames).toBe(0);
  });

  it("draws on where frames make GPU objects or cannot be recorded", () => {
    const scheduler = idleView();
    drive(scheduler, 0, 30_000, () => null);
    expect(scheduler.stats().stillFrames).toBe(0);
  });

  it("draws on while its frames ask for another, though they come out alike", () => {
    const scheduler = idleView();
    drive(scheduler, 0, 30_000, STILL, () => scheduler.invalidate("asset"));
    expect(scheduler.stats().stillFrames).toBe(0);
  });

  it("draws every frame again from the first check that comes out different", () => {
    const scheduler = idleView();
    drive(scheduler, 0, 4000, STILL);
    expect(scheduler.gateState(4000).still).toBe(true);
    // Something starts to move without telling the scheduler.
    const { drawn } = drive(scheduler, 4000, 6000, (now) => now);
    expect(drawn[0]!).toBeLessThan(5000);
    expect(drawn.length).toBeGreaterThan(28);
  });

  it.each([
    ["an invalidation", (scheduler: RenderScheduler) => scheduler.invalidate("camera")],
    ["input", (scheduler: RenderScheduler) => scheduler.noteActivity()],
    ["a render lease", (scheduler: RenderScheduler) => { scheduler.acquireContinuous("viewport-joystick")(); }],
    ["the view being shown again", (scheduler: RenderScheduler) => { scheduler.setVisible(false); scheduler.setVisible(true); }],
  ] as const)("draws at the next full-rate slot on %s", (_signal, signal) => {
    const scheduler = idleView();
    drive(scheduler, 0, 4000, STILL);
    const now = 4000 + VSYNC;
    signal(scheduler);
    const { drawn } = drive(scheduler, now, now + 890, STILL);
    expect(drawn[0]! - now).toBeLessThan(2 * VSYNC);
    expect(drawn.length).toBeGreaterThanOrEqual(52);
    expect(scheduler.gateState(now + 890).still).toBe(false);
  });

  it("hands the frame that ends a hold its own time, not the time held", () => {
    const scheduler = idleView();
    const { drawn } = drive(scheduler, 0, 4000, STILL);
    const held = drawn.at(-1)! + 40 * VSYNC;
    for (let now = drawn.at(-1)! + VSYNC; now < held; now += VSYNC) {
      expect(scheduler.shouldRender(now)).toBe(false);
      scheduler.noteUndrawnFrame(VSYNC);
    }
    scheduler.invalidate("camera");
    expect(scheduler.shouldRender(held + VSYNC)).toBe(true);
    expect(scheduler.takeFrameDelta(VSYNC)).toBeCloseTo(VSYNC, 6);
  });

  it("never holds with Half Rate When Idle off", () => {
    const scheduler = idleView();
    scheduler.setIdleHalfRate(false);
    const { drawn, recorded } = drive(scheduler, 0, 5000, STILL);
    expect(drawn).toHaveLength(300);
    expect(recorded).toBe(0);
  });
});

describe("a change nothing told the scheduler of", () => {
  it("ends the hold at the next due frame, and is asked for only while the view holds", () => {
    const scheduler = idleView();
    let asked = 0, released = 0, pending = false;
    scheduler.holdStillPictures({ pending: () => { asked += 1; return pending; }, release: () => { released += 1; } });
    drive(scheduler, 0, 1400, STILL);
    expect(asked).toBe(0);
    drive(scheduler, 1400, 4000, STILL);
    expect(asked).toBeGreaterThan(0);
    pending = true;
    const { drawn } = drive(scheduler, 4000, 4100, STILL);
    expect(drawn[0]! - 4000).toBeLessThan(3 * VSYNC);
    // Every drawn frame lets the reader go.
    expect(released).toBe(scheduler.stats().renderedFrames);
    expect(scheduler.gateState(4100).still).toBe(false);
  });
});
