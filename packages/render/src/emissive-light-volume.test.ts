import { afterEach, describe, expect, it, vi } from "vitest";
import { EMISSIVE_CELL_SIZE, EMISSIVE_CELLS, EMISSIVE_FADE, EMISSIVE_FRAME_WORK, EMISSIVE_REACH, EMISSIVE_TEXTURE_DEPTH, EmissiveLightVolume, type EmissiveSource } from "./emissive-light-volume";

const [GX, GY, GZ] = EMISSIVE_CELLS, LAYERS = GZ + 2, M = EMISSIVE_CELL_SIZE;
const ahead = { x: 0, y: 0, z: 0 };
const wrap = (value: number, count: number) => ((value % count) + count) % count;
const unhalf = (held: number) => (held & 0x8000 ? -1 : 1) * (held & 0x7c00 ? 2 ** (((held >> 10) & 31) - 15) * (1 + (held & 1023) / 1024) : 0);

/** A box of half sizes `half` (metres) at `at` (metres). */
const source = (at: [number, number, number], over: Partial<EmissiveSource> & { half?: [number, number, number] } = {}): EmissiveSource => ({
  box: [...at.map((value) => value * M), 1, 0, 0, 0, 1, 0, 0, 0, 1, ...(over.half ?? [0.3, 0.3, 0.3]).map((value) => value * M)],
  color: over.color ?? [2, 1, 0.5], range: over.range ?? 5 * M,
});

/** A volume with the texture its uploads leave on the GPU. */
function volume() {
  const texture = new Uint16Array(GX * GY * EMISSIVE_TEXTURE_DEPTH * 4);
  let uploads = 0;
  const made: EmissiveLightVolume = new EmissiveLightVolume((x, y, z, w, h, d) => {
    uploads++;
    for (let c = z; c < z + d; c++) for (let b = y; b < y + h; b++) {
      const from = ((c * GY + b) * GX + x) * 4;
      texture.set(made.data.subarray(from, from + w * 4), from);
    }
  });
  /** The light and its direction in the cell that holds a place in metres, as the shader finds it. */
  const at = (x: number, y: number, z: number) => {
    const texel = (((wrap(Math.floor(z), GZ) + 1) * GY + wrap(Math.floor(y), GY)) * GX + wrap(Math.floor(x), GX)) * 4;
    const read = (from: number) => [0, 1, 2].map((part) => unhalf(texture[from + part]!)) as [number, number, number];
    return { light: read(texel), toward: read(texel + LAYERS * GY * GX * 4) };
  };
  return { made, texture, at, uploads: () => uploads };
}
/** Runs frames from `eye` until nothing waits; returns how many it took. */
function settle(made: EmissiveLightVolume, eye: { x: number; y: number; z: number }): number {
  for (let frames = 1; frames < 500; frames++) {
    const before = made.work;
    made.update(eye, ahead);
    if (made.work === before && made.waiting === 0 && made.strength === 1) return frames;
  }
  throw new Error("The volume never settles.");
}
const lamps = Array.from({ length: 20 }, (_, index) => source([(index * 37) % 50 - 25, index % 5, (index * 23) % 50 - 25]));

describe("the light volume of glowing Materials", () => {
  it("holds a light that fades with distance, ends at its range and comes from the object", () => {
    const { made, at } = volume();
    made.set("lamp", source([0.5, 0.5, 0.5]));
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    const near = at(1.5, 0.5, 0.5), far = at(4.5, 0.5, 0.5), past = at(6.5, 0.5, 0.5);
    expect(near.light[0]).toBeGreaterThan(far.light[0] * 4);
    expect(far.light[0]).toBeGreaterThan(0);
    expect(past.light).toEqual([0, 0, 0]);
    expect(near.light[0] / near.light[1]).toBeCloseTo(2, 2);
    // From the cell towards the lamp: to -x.
    expect(near.toward[0]).toBeLessThan(0);
    expect(near.toward[1]).toBeCloseTo(0);
  });

  it("lights the floor an object stands on from above, more the nearer, as a surface there finds it", () => {
    const { made, at } = volume();
    // A box of 1.2 m on a floor at its foot, 0.6 m below its middle.
    made.set("lamp", source([0.5, 0.5, 0.5], { half: [0.6, 0.6, 0.6], color: [1, 1, 1] }));
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    /** What the shader makes of the light at a place of the floor: between the cells about it, for a surface that faces up. */
    const floor = (x: number) => {
      let light = 0, up = 0;
      const y = -0.1, parts = (value: number): [number, number][] => { const low = Math.floor(value - 0.5), share = value - 0.5 - low; return [[low, 1 - share], [low + 1, share]]; };
      for (const [cx, wx] of parts(x)) for (const [cy, wy] of parts(y)) { const cell = at(cx + 0.5, cy + 0.5, 0.5); light += cell.light[0] * wx * wy; up += cell.toward[1] * wx * wy; }
      return { light, facing: up / light };
    };
    const places = [1.5, 2, 2.5, 3, 3.5, 4].map(floor);
    for (const { facing } of places) expect(facing).toBeGreaterThan(0.1);
    const drawn = places.map(({ light, facing }) => light * facing);
    expect(drawn[0]).toBeGreaterThan(0.03);
    for (let index = 1; index < drawn.length; index++) expect(drawn[index]).toBeLessThan(drawn[index - 1]!);
  });

  it("lights along the whole of a long object, and never beyond the object's own glow beside it", () => {
    const { made, at } = volume();
    made.set("tube", source([0.5, 0.5, 0.5], { half: [6, 0.05, 0.05], color: [1, 1, 1] }));
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    const beside = [-5, 0, 5].map((x) => at(x, 1.5, 0.5).light[0]);
    for (const light of beside) expect(light).toBeCloseTo(beside[0]!, 2);
    // 1 as a half float: the light at the surface itself is the brightest there is.
    expect(made.data.subarray(0, made.data.length / 2).every((held) => held <= 0x3c00)).toBe(true);
  });

  it("follows the camera with the same texels as a volume built where the camera stands", () => {
    const moved = volume(), fresh = volume();
    for (const [index, lamp] of lamps.entries()) { moved.made.set(index, lamp); fresh.made.set(index, lamp); }
    const end = { x: 11 * M, y: 2.6 * M, z: -13 * M };
    for (const eye of [{ x: 0, y: 0, z: 0 }, { x: 4 * M, y: 3 * M, z: -5 * M }, { x: 13 * M, y: 1 * M, z: -9 * M }, end]) settle(moved.made, eye);
    // The window lags by up to a step: build the fresh one where the moved one is.
    fresh.made.update({ x: moved.made.middle(0), y: moved.made.middle(1), z: moved.made.middle(2) }, ahead);
    expect(moved.texture).toEqual(fresh.texture);
    expect(moved.texture).toEqual(moved.made.data);
  });

  it("fades every place in and out with the camera's own movement, and only where the window holds its cells", () => {
    const { made } = volume(), { max, min, abs } = Math, axes = [0, 1, 2] as const;
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    /** The share of the light a place shows, as the shader works it out. */
    const shown = (place: number[]) => max(0, min(1, min(...axes.map((axis) => (EMISSIVE_REACH[axis] - abs(place[axis]! - made.centre(axis))) / EMISSIVE_FADE))));
    const places = [[31.5, 0, 0], [-31.5, 0, 0], [0, 15.5, 0], [0, -15.5, 0], [0, 0, 31.5], [0, 0, -31.5], [20, 9, -20]].map((place) => place.map((value) => value * M));
    const camera = [0, 0, 0];
    let last = places.map(shown), lit = 0;
    for (const [axis, way] of [[0, 1], [1, 1], [2, 1], [0, -1], [1, -1], [2, -1]] as const) for (let frame = 0; frame < 300; frame++) {
      camera[axis]! += way * 0.05 * M;
      made.update({ x: camera[0]!, y: camera[1]!, z: camera[2]! }, ahead);
      const now = places.map(shown);
      for (const [index, share] of now.entries()) {
        expect(abs(share - last[index]!)).toBeLessThan(0.05 * M / EMISSIVE_FADE + 1e-6);
        if (share > 0) { lit++; for (const at of axes) expect(abs(places[index]![at]! - made.middle(at)) / M).toBeLessThanOrEqual(EMISSIVE_CELLS[at] / 2 - 0.5); }
      }
      last = now;
    }
    expect(lit).toBeGreaterThan(500);
  });

  it("catches up with a fast camera over some frames, within their share, and shows nothing the window has not reached", () => {
    const moved = volume(), { made } = moved;
    for (const [index, lamp] of lamps.entries()) made.set(index, lamp);
    settle(made, { x: 0, y: 0, z: 0 });
    const eye = { x: 12 * M, y: -6 * M, z: 14 * M };
    let frames = 0;
    for (let before = -1; before !== made.work; frames++) {
      before = made.work;
      made.update(eye, ahead);
      expect(made.work - before).toBeLessThan(EMISSIVE_FRAME_WORK * 1.5);
      for (const axis of [0, 1, 2] as const) expect(Math.abs(made.centre(axis) - made.middle(axis))).toBeLessThanOrEqual(M + 1e-6);
    }
    expect(frames).toBeGreaterThan(3);
    expect([made.strength, made.centre(0), made.centre(1), made.centre(2)]).toEqual([1, eye.x, eye.y, eye.z]);
    const fresh = volume();
    for (const [index, lamp] of lamps.entries()) fresh.made.set(index, lamp);
    fresh.made.update({ x: made.middle(0), y: made.middle(1), z: made.middle(2) }, ahead);
    expect(moved.texture).toEqual(fresh.texture);
  });

  it("has nothing wait for a light that moves where the window does not reach, and draws it once the camera comes", () => {
    const { made, texture } = volume(), away = (step: number) => source([200 + step, 1, 3]);
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    const { work, revision } = made;
    for (let step = 0; step < 40; step++) { made.set("far", away(step)); made.update({ x: 0, y: 0, z: 0 }, ahead); }
    expect([made.lights, made.waiting, made.work, made.revision]).toEqual([1, 0, work, revision]);
    settle(made, { x: 238 * M, y: 0, z: 0 });
    const fresh = volume();
    fresh.made.set("far", away(39));
    fresh.made.update({ x: 238 * M, y: 0, z: 0 }, ahead);
    expect(texture).toEqual(fresh.texture);
  });

  it("does no work and uploads nothing while nothing changes, also when the camera sways within a step", () => {
    const { made, uploads } = volume();
    for (const [index, lamp] of lamps.entries()) made.set(index, lamp);
    settle(made, { x: 0, y: 0, z: 0 });
    const work = made.work, sent = uploads(), { revision } = made;
    for (const x of [0.9, -0.9, 0.4, 0.9]) made.update({ x: x * M, y: 0, z: 0 }, ahead);
    for (const [index, lamp] of lamps.entries()) made.set(index, { ...lamp, box: lamp.box.map((value, at) => at < 3 ? value + 2 : value) });
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    expect([made.work, uploads(), made.waiting, made.revision]).toEqual([work, sent, 0, revision]);
  });

  it("draws lights that moved nearest first, within a frame's share, and each in the end", () => {
    const { made, at } = volume();
    const row = Array.from({ length: 24 }, (_, index) => index - 12);
    const place = (index: number, y: number) => source([row[index]! * 2 + 0.5, y, 0.5], { range: 8 * M });
    for (const index of row.keys()) made.set(index, place(index, 0.5));
    const eye = { x: 0, y: 0, z: 0 };
    settle(made, eye);
    for (const index of row.keys()) made.set(index, place(index, 4.5));
    const before = made.work;
    made.update(eye, ahead);
    // One layer of cells may go past the share, never a whole light.
    expect(made.work - before).toBeLessThan(EMISSIVE_FRAME_WORK * 1.5);
    expect(made.waiting).toBeGreaterThan(0);
    expect(settle(made, eye)).toBeGreaterThan(2);
    const fresh = volume();
    for (const index of row.keys()) fresh.made.set(index, place(index, 4.5));
    fresh.made.update(eye, ahead);
    expect(at(0.5, 4.5, 0.5)).toEqual(fresh.at(0.5, 4.5, 0.5));
    expect(made.data).toEqual(fresh.made.data);
  });

  it("works overlapping lights out together: the light of eight pulsing lamps of a long range follows them closely", () => {
    const { made, at } = volume(), eye = { x: 0, y: 1.5 * M, z: -10 * M }, forward = { x: 0, y: 0, z: 1 };
    const place = (index: number): [number, number, number] => [index % 2 ? 3.5 : -2.5, 2.5, index * 4 - 15.5];
    const pulse = (frame: number) => { for (let index = 0; index < 8; index++) { const now = 1 + 0.5 * Math.sin(frame / 6 + index); made.set(index, source(place(index), { range: 10 * M, color: [2 * now, now, now / 2] })); } };
    pulse(0);
    made.update(eye, forward);
    const seen = Array.from({ length: 8 }, () => ({ light: 0, since: 0, longest: 0 }));
    for (let frame = 1; frame <= 240; frame++) {
      pulse(frame);
      const before = made.work;
      made.update(eye, forward);
      expect(made.work - before).toBeLessThan(EMISSIVE_FRAME_WORK * 1.5);
      // The first seconds hold no falloff yet.
      for (const [index, lamp] of seen.entries()) {
        const [light] = at(...place(index)).light;
        lamp.since = light === lamp.light ? lamp.since + 1 : 0;
        if (frame >= 60) lamp.longest = Math.max(lamp.longest, lamp.since);
        lamp.light = light;
      }
    }
    for (const { longest } of seen) expect(longest).toBeLessThanOrEqual(8);
  });

  it("holds the same texels after many passes with kept falloffs as a volume built at once", () => {
    const moved = volume(), colour = (index: number, step: number): EmissiveSource => ({ ...lamps[index]!, range: (4 + index % 5) * M, color: [1 + (index + step) % 3, 1, 0.5] });
    const eye = { x: 0, y: 0, z: 0 };
    for (let step = 0; step < 40; step++) {
      // Some pulse, one wanders among them, and the rest stand still.
      for (const index of lamps.keys()) if (step === 0 || index % 2) moved.made.set(index, colour(index, step));
      moved.made.set("walker", source([step / 8 - 2, 1, 2]));
      moved.made.update(eye, ahead);
    }
    settle(moved.made, eye);
    const fresh = volume();
    for (const index of lamps.keys()) fresh.made.set(index, colour(index, index % 2 ? 39 : 0));
    fresh.made.set("walker", source([39 / 8 - 2, 1, 2]));
    fresh.made.update(eye, ahead);
    expect(moved.texture).toEqual(fresh.texture);
  });

  it.each(["go on pulsing", "rest"])("keeps no more, and follows pulsing lights no later, in the tenth room than in the first, where those left behind %s", (left) => {
    const { made, at } = volume(), place = (room: number, index: number): [number, number, number] => [room * 70 + (index % 4) * 5 - 7.5, 2.5, (index >> 2) * 5 - 7.5];
    const pulse = (frame: number, here: number) => { for (let room = 0; room < 10; room++) if (room === here || frame === 0 || left !== "rest") for (let index = 0; index < 16; index++) { const now = 1 + 0.5 * Math.sin(frame / 5 + index); made.set(room * 16 + index, source(place(room, index), { range: 10 * M, color: [now, now, now] })); } };
    let frame = 0;
    const rooms = Array.from({ length: 10 }, (_, room) => {
      let changes = 0, last = 0;
      for (let step = 0; step < 200; step++) {
        pulse(frame++, room);
        made.update({ x: room * 70 * M, y: 1.5 * M, z: 0 }, ahead);
        const [light] = at(...place(room, 5)).light;
        if (step >= 100 && light !== last) changes++;
        last = light;
      }
      return { changes, kept: made.keptBytes };
    });
    expect(rooms[0]!.changes).toBeGreaterThan(15);
    for (const { changes, kept } of rooms) {
      expect(changes).toBeGreaterThan(rooms[0]!.changes * 0.8);
      expect(kept).toBeGreaterThan(0);
      expect(kept).toBeLessThan(rooms[0]!.kept * 1.1);
    }
    for (let light = 0; light < 160; light++) made.set(light, null);
    settle(made, { x: 630 * M, y: 1.5 * M, z: 0 });
    expect(made.keptBytes).toBe(0);
  });

  it("lets the falloff go that was not used for the longest when there is no room for more, and draws the same light", () => {
    const moved = volume(), eye = { x: 0, y: 0, z: 0 }, half = (side: number) => Array.from({ length: 16 }, (_, index) => side * 16 + index);
    // Two groups of sixteen whose falloffs do not fit together, in turns.
    const lamp = (index: number, step: number) => source([(index < 16 ? -17 : 17) + index % 4, index % 3, (index % 16 >> 2) * 3 - 5], { range: 15 * M, color: [1 + (step + index) % 3, 1, 1] });
    for (const index of [...half(0), ...half(1)]) moved.made.set(index, lamp(index, 0));
    let most = 0;
    for (let step = 1; step <= 6; step++) for (let pass = 0; pass < 3; pass++) {
      for (const index of half(step % 2)) moved.made.set(index, lamp(index, step * 3 + pass));
      for (let frames = 0; frames < 200 && (frames === 0 || moved.made.waiting > 0); frames++) { moved.made.update(eye, ahead); most = Math.max(most, moved.made.keptBytes); }
    }
    settle(moved.made, eye);
    expect(most).toBeGreaterThan(8_000_000);
    expect(most).toBeLessThanOrEqual(12_000_000);
    const fresh = volume();
    for (const index of half(0)) fresh.made.set(index, lamp(index, 6 * 3 + 2));
    for (const index of half(1)) fresh.made.set(index, lamp(index, 5 * 3 + 2));
    fresh.made.update(eye, ahead);
    expect(moved.texture).toEqual(fresh.texture);
  });

  it("gives a far light its turn while a near one never rests", () => {
    const { made, at } = volume();
    const near = (step: number) => source([2 + step % 2, 1, 2], { range: 15 * M });
    made.set("near", near(0));
    made.set("far", source([25.5, 0.5, 0.5]));
    settle(made, { x: 0, y: 0, z: 0 });
    made.set("far", source([25.5, 6.5, 0.5]));
    for (let frame = 1; frame < 120; frame++) { made.set("near", near(frame)); made.update({ x: 0, y: 0, z: 0 }, ahead); }
    expect(at(25.5, 6.5, 0.5).light[0]).toBeGreaterThan(at(25.5, 0.5, 0.5).light[0]);
  });

  it("lets go of a light that went out, moved away or was removed", () => {
    const { made, texture } = volume();
    made.set("a", source([3, 1, 3]));
    made.set("b", source([-3, 1, 3]));
    made.set("c", source([0, 1, -3]));
    settle(made, { x: 0, y: 0, z: 0 });
    made.set("a", null);
    made.set("b", source([-3, 1, 3], { color: [0, 0, 0] }));
    made.set("c", source([400, 1, -3]));
    settle(made, { x: 0, y: 0, z: 0 });
    expect(texture.every((held) => (held & 0x7fff) === 0)).toBe(true);
  });

  it("goes dark after a jump, builds the new place over some frames and then rises", () => {
    const { made, texture } = volume();
    for (const [index, lamp] of lamps.entries()) made.set(index, { ...lamp, box: lamp.box.map((value, at) => at === 0 ? value + 500 * M : value) });
    settle(made, { x: 0, y: 0, z: 0 });
    made.update({ x: 500 * M, y: 0, z: 0 }, ahead);
    expect(made.strength).toBe(0);
    expect(settle(made, { x: 500 * M, y: 0, z: 0 })).toBeGreaterThan(15);
    const fresh = volume();
    for (const [index, lamp] of lamps.entries()) fresh.made.set(index, { ...lamp, box: lamp.box.map((value, at) => at === 0 ? value + 500 * M : value) });
    fresh.made.update({ x: 500 * M, y: 0, z: 0 }, ahead);
    expect(texture).toEqual(fresh.texture);
  });

  it("builds at once under a loading screen, whatever jumps there, until the Scene shows", () => {
    const { made } = volume();
    for (const [index, lamp] of lamps.entries()) made.set(index, lamp);
    made.restart();
    made.update({ x: 900 * M, y: 0, z: 0 }, ahead);
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    expect([made.strength, made.waiting]).toEqual([1, 0]);
    made.settle();
    made.update({ x: 900 * M, y: 0, z: 0 }, ahead);
    expect(made.strength).toBe(0);
  });

  it("sends the whole texture again after a lost context, and goes on with a frame's share", () => {
    const { made, texture } = volume();
    for (const [index, lamp] of lamps.entries()) made.set(index, lamp);
    settle(made, { x: 0, y: 0, z: 0 });
    texture.fill(0);
    made.rebuild();
    made.update({ x: 0, y: 0, z: 0 }, ahead);
    expect(texture).toEqual(made.data);
    made.update({ x: 900 * M, y: 0, z: 0 }, ahead);
    expect(made.strength).toBe(0);
  });
});

describe("without half floats of the engine's own", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it("writes the same light, to the last bit but one", async () => {
    const lit = async () => {
      vi.resetModules();
      const { EmissiveLightVolume: Volume } = await import("./emissive-light-volume");
      const made = new Volume(() => {});
      for (const [index, lamp] of lamps.entries()) made.set(index, lamp);
      made.update({ x: 0, y: 0, z: 0 }, ahead);
      return made.data;
    };
    const own = await lit();
    vi.stubGlobal("Float16Array", undefined);
    const written = await lit();
    expect(written.some((held) => held > 0)).toBe(true);
    let apart = 0;
    for (let index = 0; index < own.length; index++) apart = Math.max(apart, Math.abs(unhalf(own[index]!) - unhalf(written[index]!)));
    expect(apart).toBeLessThan(0.002);
  });
});
