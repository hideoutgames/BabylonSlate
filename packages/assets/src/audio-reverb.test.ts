import { describe, expect, it } from "vitest";
import {
  AUDIO_MAX_PROBES,
  AUDIO_OCCUPANCY_GRID_MAX_X,
  AUDIO_OCCUPANCY_GRID_MAX_Y,
  AUDIO_OCCUPANCY_GRID_MAX_Z,
} from "./audio-payload";
import {
  bakeAudioReverb,
  collectStaticAudioGeometry,
  decodeAudioReverbChunk,
  encodeAudioReverbChunk,
  geometryHashForAudioBake,
  interpolateAudioReverb,
  isDryAudioReverbFallback,
  occlusionFactor,
} from "./audio-reverb";
import { createActor, createMeshComponent, identitySerializedTransform } from "@haptic/core";

/** `audioReverb` chunk budget from .agents/reference/architecture/audio.md. */
const REVERB_CHUNK_BUDGET_BYTES = 64 * 1024;

function boxActor(
  id: string,
  position: [number, number, number],
  options?: { dynamic?: boolean; scale?: [number, number, number] },
) {
  const components = [createMeshComponent(`${id}-mesh`, "box")];
  if (options?.dynamic) {
    components.push({
      id: `${id}-body`,
      classId: "RigidBodyComponent",
      properties: { motionType: "dynamic", mass: 1 },
    });
  }
  return createActor(id, id, {
    transform: {
      ...identitySerializedTransform(),
      position,
      scale: options?.scale ?? [4, 4, 4],
    },
    components,
  });
}

describe("audio reverb chunk", () => {
  it("round-trips probes and marks a dry fallback", () => {
    const baked = {
      dryFallback: false,
      geometryHash: "abc",
      probes: [
        {
          x: 1,
          y: 2,
          z: 3,
          volume: 8,
          openness: 0.2,
          decay: 0.4,
          damping: 0.5,
          wet: 0.3,
        },
      ],
    };
    const bytes = encodeAudioReverbChunk(baked);
    expect(decodeAudioReverbChunk(bytes)).toEqual(baked);
    const dry = encodeAudioReverbChunk({
      dryFallback: true,
      geometryHash: "abc",
      probes: [],
    });
    const decoded = decodeAudioReverbChunk(dry);
    expect(decoded?.dryFallback).toBe(true);
    expect(isDryAudioReverbFallback(decoded)).toBe(true);
  });

  it("reads no field from a chunk whose format word is not the current one", () => {
    const bytes = encodeAudioReverbChunk({ dryFallback: false, geometryHash: "abc", probes: [] });
    expect(decodeAudioReverbChunk(bytes)).not.toBeNull();
    // The format word follows the four magic bytes.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const format = view.getUint32(4, true);
    for (const other of [format - 1, format + 1]) {
      view.setUint32(4, other, true);
      expect(decodeAudioReverbChunk(bytes)).toBeNull();
    }
  });

  it("persists occupancy and treats a chunk without it as unoccluded", () => {
    const bits = new Uint8Array(1);
    bits[0] = 0b0000_0110;
    const occupancy = {
      originX: 0,
      originY: 0,
      originZ: 0,
      voxelX: 2,
      voxelY: 2,
      voxelZ: 2,
      sizeX: 4,
      sizeY: 1,
      sizeZ: 1,
      bits,
      faces: new Uint8Array(12),
    };
    const packed = encodeAudioReverbChunk({
      dryFallback: false,
      geometryHash: "occ",
      probes: [],
      occupancy,
    });
    expect(packed.byteLength).toBeLessThanOrEqual(REVERB_CHUNK_BUDGET_BYTES);
    const decoded = decodeAudioReverbChunk(packed);
    expect(decoded?.occupancy).toEqual(occupancy);
    expect(
      occlusionFactor(
        { x: 1, y: 1, z: 1 },
        { x: 5, y: 1, z: 1 },
        decoded?.occupancy ?? null,
      ),
    ).toBe(1);
    expect(
      occlusionFactor(
        { x: 1, y: 1, z: 1 },
        { x: 3, y: 1, z: 1 },
        decoded?.occupancy ?? null,
      ),
    ).toBe(0.5);
    const withoutOccupancy = decodeAudioReverbChunk(encodeAudioReverbChunk({
      dryFallback: false,
      geometryHash: "occ",
      probes: [],
    }));
    expect(withoutOccupancy).not.toBeNull();
    expect(withoutOccupancy?.occupancy).toBeUndefined();
    expect(
      occlusionFactor(
        { x: -1, y: 1, z: 1 },
        { x: 7, y: 1, z: 1 },
        withoutOccupancy?.occupancy ?? null,
      ),
    ).toBe(0);
  });

  it("reads a chunk whose grid ends after its bits as one without occupancy, with its probes", () => {
    const probe = { x: 1, y: 2, z: 3, volume: 8, openness: 0.2, decay: 0.4, damping: 0.5, wet: 0.3 };
    const packed = encodeAudioReverbChunk({
      dryFallback: false,
      geometryHash: "occ",
      probes: [probe],
      occupancy: {
        originX: 0, originY: 0, originZ: 0, voxelX: 2, voxelY: 2, voxelZ: 2, sizeX: 4, sizeY: 1, sizeZ: 1,
        bits: new Uint8Array([0b0110]), faces: new Uint8Array(12),
      },
    });
    const decoded = decodeAudioReverbChunk(packed.subarray(0, packed.byteLength - 12));
    expect(decoded?.probes).toEqual([probe]);
    expect(decoded?.occupancy).toBeUndefined();
  });
});

describe("audio reverb bake", () => {
  it("bakes identical static geometry to byte-identical chunks", async () => {
    const actors = [boxActor("wall", [0, 0, 0])];
    const a = await collectStaticAudioGeometry({ actors });
    const b = await collectStaticAudioGeometry({ actors });
    expect(geometryHashForAudioBake(a)).toBe(geometryHashForAudioBake(b));
    const first = bakeAudioReverb(a);
    const second = bakeAudioReverb(b);
    expect(first).toEqual(second);
    expect(first.byteLength).toBeLessThanOrEqual(REVERB_CHUNK_BUDGET_BYTES);
  });

  it("invalidates when static mesh actors move", async () => {
    const before = await collectStaticAudioGeometry({
      actors: [boxActor("wall", [0, 0, 0])],
    });
    const after = await collectStaticAudioGeometry({
      actors: [boxActor("wall", [10, 0, 0])],
    });
    expect(geometryHashForAudioBake(before)).not.toBe(
      geometryHashForAudioBake(after),
    );
  });

  it("collects each primitive's own shape, placed through its actor and component parents", async () => {
    const bounds = (triangles: Awaited<ReturnType<typeof collectStaticAudioGeometry>>["triangles"]) => {
      const xs = triangles.flatMap((t) => [t.ax, t.bx, t.cx]);
      const ys = triangles.flatMap((t) => [t.ay, t.by, t.cy]);
      const zs = triangles.flatMap((t) => [t.az, t.bz, t.cz]);
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)];
    };
    const room = createActor("room", "room", {
      transform: { ...identitySerializedTransform(), position: [1000, 0, 0] },
      components: [],
    });
    const floor = createActor("floor", "floor", {
      parentId: "room",
      transform: { ...identitySerializedTransform(), position: [0, -100, 0] },
      components: [
        { id: "pivot", classId: "SceneComponent", properties: {}, parentId: null, transform: { ...identitySerializedTransform(), position: [0, 0, 200] } },
        { ...createMeshComponent("floor-mesh", "ground"), parentId: "pivot" },
      ],
    });
    const geometry = await collectStaticAudioGeometry({ actors: [room, floor] });
    const [minX, maxX, minY, maxY, minZ, maxZ] = bounds(geometry.triangles);
    // The 10 m ground, 2 cm thick, in centimetres.
    expect([minX, maxX]).toEqual([500, 1500]);
    expect(minY).toBeCloseTo(-101);
    expect(maxY).toBeCloseTo(-99);
    expect([minZ, maxZ]).toEqual([-300, 700]);

    const sphere = await collectStaticAudioGeometry({
      actors: [createActor("ball", "ball", { components: [createMeshComponent("ball-mesh", "sphere")] })],
    });
    expect(Math.max(...bounds(sphere.triangles).map(Math.abs))).toBeCloseTo(75);
  });

  it("marks only the voxels a slanted wall touches, not its bounding box", () => {
    // A 4 m high wall along the diagonal x = z from (0, 0, 0) to (20, 0, 20) m, in centimetres.
    const wall = {
      triangles: [
        { ax: 0, ay: 0, az: 0, bx: 2000, by: 0, bz: 2000, cx: 2000, cy: 400, cz: 2000 },
        { ax: 0, ay: 0, az: 0, bx: 2000, by: 400, bz: 2000, cx: 0, cy: 400, cz: 0 },
      ],
    };
    const field = decodeAudioReverbChunk(bakeAudioReverb(wall));
    expect(isDryAudioReverbFallback(field)).toBe(false);
    const occupancy = field!.occupancy!;
    let occupied = 0;
    for (const byte of occupancy.bits) for (let bit = 0; bit < 8; bit += 1) occupied += (byte >> bit) & 1;
    const cells = occupancy.sizeX * occupancy.sizeY * occupancy.sizeZ;
    expect(occupied).toBeGreaterThan(0);
    expect(occupied).toBeLessThan(cells / 2);
  });

  /** Six faces without thickness around (0, 0, 0) to (width, height, length), in centimetres. */
  function shell(width: number, height: number, length: number) {
    const corner = (index: number) => [index & 1 ? width : 0, index & 2 ? height : 0, index & 4 ? length : 0] as const;
    const triangles = [[0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 3, 2], [4, 5, 7, 6]].flatMap((quad) =>
      [[0, 1, 2], [0, 2, 3]].map((order) => {
        const [a, b, c] = order.map((at) => corner(quad[at]!)) as [ReturnType<typeof corner>, ReturnType<typeof corner>, ReturnType<typeof corner>];
        return { ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], cx: c[0], cy: c[1], cz: c[2] };
      }));
    return { triangles };
  }

  it("closes a room whose far walls lie exactly on the border of its last cells", () => {
    const openness = (width: number, height: number, length: number) =>
      Math.min(...decodeAudioReverbChunk(bakeAudioReverb(shell(width, height, length)))!.probes.map((probe) => probe.openness));
    expect(openness(2350, 1550, 2350)).toBeLessThan(0.7);
    expect(openness(2400, 1600, 2400)).toBeLessThan(0.7);
  });

  it("bakes the smallest closed room as enclosed as a large one, and an open floor as open", () => {
    const probes = (geometry: Parameters<typeof bakeAudioReverb>[0]) => decodeAudioReverbChunk(bakeAudioReverb(geometry))!.probes;
    // 6 m across is three cells: its only empty cell has a wall on every side.
    const [small, ...others] = probes(shell(600, 600, 600));
    expect(others).toEqual([]);
    const large = probes(shell(2400, 1600, 2400)).reduce((most, probe) => (probe.openness < most.openness ? probe : most));
    expect(small).toMatchObject({ openness: 0, wet: large.wet, decay: large.decay });
    const floor = { ax: 0, ay: 0, az: 0, bx: 3000, by: 0, bz: 0, cx: 0, cy: 0, cz: 3000 };
    const post = { ax: 0, ay: 0, az: 0, bx: 0, by: 800, bz: 0, cx: 0, cy: 0, cz: 200 };
    for (const probe of probes({ triangles: [floor, post] })) expect(probe.openness).toBeGreaterThan(0.6);
  });

  describe("muffling between two points", () => {
    /** A 30 m floor with its top at y = 0, with walls 6 m tall and `thickness` thick across x at the given places. */
    async function level(walls: number[], thickness = 15) {
      const slab = (id: string, position: [number, number, number], size: [number, number, number]) =>
        boxActor(id, position, { scale: [size[0] / 150, size[1] / 150, size[2] / 150] });
      const actors = [slab("floor", [0, -7.5, 0], [3000, 15, 3000]), slab("far", [-1200, 300, 0], [15, 600, 3000]),
        ...walls.map((x, index) => slab(`wall ${index}`, [x, 300, 0], [thickness, 600, 3000]))];
      const occupancy = decodeAudioReverbChunk(bakeAudioReverb(await collectStaticAudioGeometry({ actors })))!.occupancy!;
      return (from: [number, number, number], to: [number, number, number]) =>
        occlusionFactor({ x: from[0], y: from[1], z: from[2] }, { x: to[0], y: to[1], z: to[2] }, occupancy);
    }

    it("is none along a floor, however near it the points are", async () => {
      const factor = await level([]);
      for (const y of [10, 50, 100, 170, 450]) expect(factor([-350, y, 30], [450, y, 30])).toBe(0);
      expect(factor([-350, 50, 30], [450, 170, 700])).toBe(0);
    });

    it("counts each wall once, wherever it lies in its cells, from either side", async () => {
      // One position per 20 cm over more than a cell, so a wall also straddles or touches a cell's border.
      for (let x = 0; x <= 220; x += 20) {
        const factor = await level([x]);
        expect([x, factor([-350, 50, 30], [450, 120, 30])]).toEqual([x, 0.5]);
        expect([x, factor([450, 450, 700], [-350, 60, -500])]).toEqual([x, 0.5]);
        // Beside the wall, along it.
        expect([x, factor([x - 40, 100, -700], [x - 40, 100, 700])]).toEqual([x, 0]);
      }
      const factor = await level([0, 500]);
      expect(factor([-350, 50, 30], [850, 50, 30])).toBe(1);
    });

    it("is none along a floor laid from tiles, whose edges meet in the cells", async () => {
      const tiles = [-600, -300, 0, 300, 600].map((x, index) => boxActor(`tile ${index}`, [x, -7.5, 0], { scale: [2, 0.1, 2] }));
      const far = boxActor("far", [-1200, 300, 0], { scale: [0.1, 4, 20] });
      const occupancy = decodeAudioReverbChunk(bakeAudioReverb(await collectStaticAudioGeometry({ actors: [...tiles, far] })))!.occupancy!;
      expect(occlusionFactor({ x: -700, y: 60, z: 30 }, { x: 700, y: 60, z: 30 }, occupancy)).toBe(0);
    });

    it("counts a floor meshed finer than the cells like one large face", () => {
      const triangles = [];
      for (let x = -400; x < 400; x += 50) for (let z = -400; z < 400; z += 50) triangles.push(
        { ax: x, ay: 0, az: z, bx: x + 50, by: 0, bz: z, cx: x, cy: 0, cz: z + 50 },
        { ax: x + 50, ay: 0, az: z, bx: x + 50, by: 0, bz: z + 50, cx: x, cy: 0, cz: z + 50 });
      // A wall to give the grid height.
      triangles.push({ ax: -400, ay: -400, az: -400, bx: -400, by: 400, bz: -400, cx: -400, cy: -400, cz: 400 });
      const occupancy = decodeAudioReverbChunk(bakeAudioReverb({ triangles }))!.occupancy!;
      expect(occlusionFactor({ x: 30, y: -300, z: 30 }, { x: 130, y: 300, z: 30 }, occupancy)).toBe(0.5);
      expect(occlusionFactor({ x: -300, y: 60, z: 30 }, { x: 300, y: 60, z: 30 }, occupancy)).toBe(0);
    });

    it("counts a floor between two storeys and the walls of a level from outside it", async () => {
      const factor = await level([]);
      expect(factor([100, -400, 0], [200, 250, 0])).toBe(0.5);
      expect(factor([-1600, 100, 0], [-800, 100, 0])).toBe(0.5);
    });

    it("counts them however far outside the level the sound or the listener is", async () => {
      const factor = await level([0]);
      for (const away of [2000, 20_000, 500_000]) {
        // Through the wall at the level's end, and through both.
        expect([away, factor([-away, 100, 30], [-800, 100, 30])]).toEqual([away, 0.5]);
        expect([away, factor([-800, 100, 30], [-away, 100, 30])]).toEqual([away, 0.5]);
        expect([away, factor([-away, 100, 30], [away, 100, 40])]).toEqual([away, 1]);
        // Past the level, above it and along its floor.
        expect([away, factor([-away, 100, away], [away, 100, away])]).toEqual([away, 0]);
        expect([away, factor([-away, 2000, 0], [away, 2000, 0])]).toEqual([away, 0]);
        expect([away, factor([300, 100, -away], [300, 100, away])]).toEqual([away, 0]);
      }
    });
  });

  it("ignores dynamic rigid bodies when hashing geometry", async () => {
    const staticOnly = await collectStaticAudioGeometry({
      actors: [boxActor("wall", [0, 0, 0])],
    });
    const withDynamic = await collectStaticAudioGeometry({
      actors: [
        boxActor("wall", [0, 0, 0]),
        boxActor("crate", [20, 0, 0], { dynamic: true }),
      ],
    });
    expect(geometryHashForAudioBake(staticOnly)).toBe(
      geometryHashForAudioBake(withDynamic),
    );
  });

  it("enforces occupancy, probe, and chunk budgets", async () => {
    const actors = [];
    for (let i = 0; i < 40; i += 1) {
      actors.push(boxActor(`w${i}`, [i * 6, 0, (i % 5) * 6]));
    }
    const geometry = await collectStaticAudioGeometry({ actors });
    const field = decodeAudioReverbChunk(bakeAudioReverb(geometry));
    expect(field).toBeTruthy();
    expect(field!.probes.length).toBeLessThanOrEqual(AUDIO_MAX_PROBES);
    expect(field!.occupancy).toBeTruthy();
    expect(field!.occupancy!.bits.byteLength).toBeGreaterThan(0);
    expect(field!.occupancy!.sizeX).toBeLessThanOrEqual(AUDIO_OCCUPANCY_GRID_MAX_X);
    expect(field!.occupancy!.sizeY).toBeLessThanOrEqual(AUDIO_OCCUPANCY_GRID_MAX_Y);
    expect(field!.occupancy!.sizeZ).toBeLessThanOrEqual(AUDIO_OCCUPANCY_GRID_MAX_Z);
  });

  it("yields every eight static mesh actors while collecting", async () => {
    const actors = Array.from({ length: 20 }, (_, i) =>
      boxActor(`w${i}`, [i * 3, 0, 0]),
    );
    let yields = 0;
    await collectStaticAudioGeometry({
      actors,
      yieldSlice: async () => {
        yields += 1;
      },
    });
    expect(yields).toBe(2);
  });

  it("writes a marked dry fallback when there is no static geometry", async () => {
    const geometry = await collectStaticAudioGeometry({
      actors: [boxActor("crate", [0, 0, 0], { dynamic: true })],
    });
    const bytes = bakeAudioReverb(geometry);
    const field = decodeAudioReverbChunk(bytes);
    expect(isDryAudioReverbFallback(field)).toBe(true);
  });

  it("interpolates at most two probes for the listener", () => {
    const wet = interpolateAudioReverb(
      { x: 0, y: 0, z: 0 },
      [
        { x: 0, y: 0, z: 0, volume: 1, openness: 0, decay: 0.5, damping: 0.5, wet: 0.4 },
        { x: 2, y: 0, z: 0, volume: 1, openness: 0, decay: 0.5, damping: 0.5, wet: 0.2 },
        { x: 40, y: 0, z: 0, volume: 1, openness: 1, decay: 0.1, damping: 0.1, wet: 0.9 },
      ],
    );
    expect(wet.wet).toBeGreaterThan(0.2);
    expect(wet.wet).toBeLessThanOrEqual(0.4);
    expect(wet.decay).toBe(0.5);
    expect(wet.damping).toBe(0.5);
  });

  it("blends decay and damping from the two nearest probes", () => {
    const profile = interpolateAudioReverb(
      { x: 1, y: 0, z: 0 },
      [
        { x: 0, y: 0, z: 0, volume: 1, openness: 0, decay: 0.2, damping: 0.2, wet: 0.1 },
        { x: 2, y: 0, z: 0, volume: 1, openness: 0, decay: 0.8, damping: 0.8, wet: 0.5 },
      ],
    );
    expect(profile.decay).toBeCloseTo(0.5, 5);
    expect(profile.damping).toBeCloseTo(0.5, 5);
    expect(profile.wet).toBeCloseTo(0.3, 5);
  });
});
