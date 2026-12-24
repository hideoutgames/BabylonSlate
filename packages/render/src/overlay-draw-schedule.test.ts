import { createSeededRng } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { DrawSchedule, overlaps, type DrawBounds } from "./overlay-draw-schedule";

type Draw = DrawBounds & { kind: number };
const box = (kind: number, minX: number, minY: number, width: number, height: number): Draw => ({ kind, minX, minY, maxX: minX + width - 1, maxY: minY + height - 1 });

const covers = ({ minX, minY, maxX, maxY }: DrawBounds) => minX <= maxX && minY <= maxY;
const share = (a: DrawBounds, b: DrawBounds) => covers(a) && covers(b) && overlaps(a, b);

/** The batches of `draws`, checked: every draw in one, of its kind alone, and overlapping draws in their order. */
function batches(schedule: DrawSchedule, draws: readonly Draw[]): number {
  const kinds = Math.max(0, ...draws.map(({ kind }) => kind + 1));
  const count = schedule.schedule(draws, draws.length, (index) => draws[index]!.kind, kinds), { seats } = schedule;
  const kindOf = new Map<number, number>();
  for (let later = 0; later < draws.length; later += 1) {
    const seat = seats[later]!;
    if (seat < 0 || seat >= count) throw new Error(`draw ${later} is in batch ${seat} of ${count}`);
    if ((kindOf.get(seat) ?? draws[later]!.kind) !== draws[later]!.kind) throw new Error(`batch ${seat} mixes kinds`);
    kindOf.set(seat, draws[later]!.kind);
    for (let earlier = 0; earlier < later; earlier += 1)
      if (share(draws[earlier]!, draws[later]!) && seats[earlier]! > seat) throw new Error(`draw ${later} goes before draw ${earlier}, which it covers`);
  }
  if (kindOf.size !== count) throw new Error(`${count} batches, ${kindOf.size} in use`);
  return count;
}

/** The fewest batches any order gives: a search over which kind goes next. */
function fewest(draws: readonly Draw[]): number {
  const known = new Map<number, number>();
  const all = 2 ** draws.length - 1;
  const from = (gone: number): number => {
    if (gone === all) return 0;
    const seen = known.get(gone);
    if (seen !== undefined) return seen;
    let best = Infinity;
    for (const kind of new Set(draws.map((draw) => draw.kind))) {
      let next = gone;
      draws.forEach((draw, index) => {
        if (draw.kind !== kind || next & (1 << index)) return;
        if (draws.every((other, before) => before >= index || next & (1 << before) || !overlaps(other, draw))) next |= 1 << index;
      });
      if (next !== gone) best = Math.min(best, 1 + from(next));
    }
    known.set(gone, best);
    return best;
  };
  return from(0);
}

describe("DrawSchedule", () => {
  it("keeps the order of draws that overlap, whatever their kinds, sizes and places", () => {
    // One schedule for all, whose arrays are kept: a stale value would show.
    const schedule = new DrawSchedule(), rng = createSeededRng(11), pick = (limit: number) => Math.floor(rng.nextFloat() * limit);
    for (let round = 0; round < 400; round += 1) {
      const count = pick(round % 40 === 0 ? 400 : 40), kinds = 1 + pick(8), reach = 20 + pick(200);
      const draws = Array.from({ length: count }, (): Draw => {
        const roll = rng.nextFloat();
        // Now and then one that may be anywhere, one that covers nothing, and one under everything.
        if (roll < 0.02) return { kind: pick(kinds), minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };
        if (roll < 0.05) return { kind: pick(kinds), minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        if (roll < 0.07) return box(pick(kinds), 0, 0, reach * 2, reach * 2);
        return box(pick(kinds), pick(reach) - 10, pick(reach) - 10, 1 + pick(30), 1 + pick(12));
      });
      expect(() => batches(schedule, draws), `round ${round}`).not.toThrow();
    }
  });

  it("orders piles of draws all over each other by work near their number", () => {
    const schedule = new DrawSchedule(), rng = createSeededRng(3), pick = (limit: number) => Math.floor(rng.nextFloat() * limit);
    let read = 0;
    /** `draw`, counting each time it is compared or placed. */
    const counted = (draw: Draw): Draw => Object.defineProperty({ ...draw }, "minX", { get: () => { read += 1; return draw.minX; } });
    const piles: Record<string, (index: number) => Draw> = {
      fullScreen: (index) => box(index % 12, 0, 0, 1920, 1080),
      anywhere: (index) => ({ kind: index % 12, minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity }),
      large: () => box(pick(12), pick(1620), pick(780), 300, 300),
    };
    for (const [name, make] of Object.entries(piles)) {
      const draws = Array.from({ length: 1500 }, (_, index) => make(index));
      expect(() => batches(schedule, draws), name).not.toThrow();
      const reading = draws.map(counted);
      read = 0;
      schedule.schedule(reading, reading.length, (index) => reading[index]!.kind, 12);
      expect(read / draws.length, name).toBeLessThan(name === "large" ? 700 : 60);
      read = 0;
      expect(schedule.eachOverlap(reading, reading.length, () => {}), name).toBe(false);
      expect(read / draws.length, name).toBeLessThan(40);
    }
  });

  it("finds the fewest batches, or one or two more, in small passes", () => {
    const schedule = new DrawSchedule(), rng = createSeededRng(5), pick = (limit: number) => Math.floor(rng.nextFloat() * limit);
    let made = 0, best = 0;
    for (let round = 0; round < 300; round += 1) {
      const draws = Array.from({ length: 4 + pick(9) }, () => box(pick(4), pick(40), pick(40), 4 + pick(20), 4 + pick(12)));
      const count = batches(schedule, draws), least = fewest(draws);
      expect(count - least).toBeLessThanOrEqual(2);
      made += count;
      best += least;
    }
    expect(made / best).toBeLessThan(1.02);
  });

  it("puts rows of a background and a label each in two batches, and as many more as things lie over them", () => {
    const schedule = new DrawSchedule();
    const rows = Array.from({ length: 20 }, (_, row) => [box(0, 0, row * 10, 100, 10), box(1, 5, row * 10 + 2, 40, 6)]).flat();
    expect(batches(schedule, rows)).toBe(2);
    // A tooltip over some of them, with its own background and label.
    expect(batches(schedule, [...rows, box(0, 20, 35, 50, 30), box(1, 25, 40, 30, 8)])).toBe(4);
    expect(batches(schedule, [])).toBe(0);
  });
});
