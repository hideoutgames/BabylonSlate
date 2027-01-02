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
  flattenAudioReverbField,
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
      fine: Uint8Array.from({ length: 48 }, (_, at) => at >= 12 && at < 36 ? at : 0),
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
        bits: new Uint8Array([0b0001]), faces: new Uint8Array(12), fine: new Uint8Array(48),
      },
    });
    // The twelve bytes of its faces, and the twelve of its slanted cell.
    const decoded = decodeAudioReverbChunk(packed.subarray(0, packed.byteLength - 24));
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

  /** What a listener at `at` hears of the reverb baked from `geometry`. */
  function reverbAt(geometry: Parameters<typeof bakeAudioReverb>[0]) {
    const field = decodeAudioReverbChunk(bakeAudioReverb(geometry))!;
    return (x: number, y: number, z: number) => interpolateAudioReverb({ x, y, z }, field.probes, field.occupancy);
  }
  /** The same shell with its corner moved to (x, y, z). */
  const moved = (geometry: ReturnType<typeof shell>, x: number, y: number, z: number) => geometry.triangles.map((t) => ({
    ax: t.ax + x, ay: t.ay + y, az: t.az + z, bx: t.bx + x, by: t.by + y, bz: t.bz + z, cx: t.cx + x, cy: t.cy + y, cz: t.cz + z,
  }));
  /** A 15 cm thick floor of `size` with its top at y = 0. */
  const ground = (size: number) => moved(shell(size, 15, size), 0, -15, 0);

  it("bakes a closed room as closed whatever its size, from a closet to a hall", () => {
    const rounded = ({ wet, decay, damping }: ReturnType<typeof interpolateAudioReverb>) => [wet, decay, damping].map((value) => Number(value.toFixed(6)));
    expect(rounded(reverbAt(shell(2400, 1600, 2400))(1200, 800, 1200))).toEqual([0.5, 0.7, 0.7]);
    // Far walls lie on the border of the last cells, which rounding must not lose, in levels with cells of 2 m and of more.
    for (const [width, height, length] of [[600, 600, 600], [400, 300, 500], [260, 424, 268], [2350, 1550, 2350], [2400, 300, 1600], [7100, 700, 5300]] as const) {
      const at = reverbAt(shell(width, height, length));
      for (const [x, z] of [[width / 2, length / 2], [40, 40]] as const) {
        expect([width, height, length, x, ...rounded(at(x, 170, z))]).toEqual([width, height, length, x, 0.5, 0.7, 0.7]);
      }
    }
  });

  it("bakes every room of a building of ordinary storeys as closed, and the ground around it as open", () => {
    // 3 × 2 rooms of 5 × 6 m on two storeys of 2.7 m, walls and slabs 15 cm thick, on ground 4 m wider all around.
    const across = [0, 1, 2, 3].map((n) => n * 515), along = [0, 1, 2].map((n) => n * 615), up = [285, 570];
    const triangles = [...moved(shell(2360, 15, 2045), -400, -15, -400), ...up.flatMap((y) => moved(shell(1560, 15, 1245), 0, y - 15, 0)),
      ...across.flatMap((x) => moved(shell(15, 570, 1245), x, 0, 0)), ...along.flatMap((z) => moved(shell(1560, 570, 15), 0, 0, z))];
    const at = reverbAt({ triangles });
    for (const x of across.slice(0, 3)) for (const z of along.slice(0, 2)) for (const y of [0, 285]) {
      for (const [dx, dz] of [[265, 315], [60, 70], [470, 560]] as const) expect([x, y, z, dx, at(x + dx, y + 170, z + dz).wet]).toEqual([x, y, z, dx, 0.5]);
    }
    for (const [x, z] of [[-90, 600], [-350, -330], [1900, 710], [700, 1590]] as const) expect([x, z, at(x, 170, z).wet < 0.3]).toEqual([x, z, true]);
  });

  it("hardly ever jumps as the listener walks through a closed room of about two of a large level's cells", () => {
    // 6 × 8 m in a level 60 m across, whose cells lose parts of the room's walls.
    const room = [0, 500].flatMap((y) => moved(shell(600, 15, 800), 0, y, 0))
      .concat([0, 585].flatMap((x) => moved(shell(15, 500, 800), x, 0, 0)), [0, 785].flatMap((z) => moved(shell(600, 500, 15), 0, 0, z)));
    const at = reverbAt({ triangles: [...moved(shell(6000, 15, 6000), -2700, -15, -2600), ...room] });
    let jumps = 0;
    for (let x = 60; x <= 540; x += 60) for (let z = 60; z < 740; z += 10) {
      if (Math.abs(at(x, 170, z + 10).wet - at(x, 170, z).wet) > 0.15) jumps += 1;
    }
    expect(jumps).toBeLessThan(10);
  });

  it("hears the ground under a bridge, a roof on posts, a canopy or a porch as open, and beside a house in a large level", () => {
    const under = reverbAt({ triangles: [...ground(4000), ...moved(shell(200, 2000, 200), 100, 0, 100), ...moved(shell(2800, 40, 400), 600, 1200, 1400)] });
    for (const y of [120, 170, 195]) expect([y, under(2000, y, 1600).wet < 0.3]).toEqual([y, true]);
    expect(reverbAt({ triangles: [...ground(3000), ...moved(shell(3000, 20, 3000), 0, 280, 0)] })(1530, 170, 1410).wet).toBeLessThan(0.3);
    // A canopy in a walled yard, and a porch.
    const yard = [...ground(4500), ...[0, 4480].flatMap((at) => [...moved(shell(20, 300, 4500), at, 0, 0), ...moved(shell(4500, 300, 20), 0, 0, at)])];
    expect(reverbAt({ triangles: [...yard, ...moved(shell(1000, 15, 800), 1800, 450, 1700)] })(2330, 170, 2070).wet).toBeLessThan(0.3);
    const porch = reverbAt({ triangles: [...ground(5000), ...moved(shell(1000, 300, 800), 2000, 0, 2000), ...moved(shell(1000, 15, 300), 2000, 280, 1700)] });
    for (const x of [2200, 2530, 2810]) expect([x, porch(x, 170, 1840).wet < 0.3]).toEqual([x, true]);
    const house = reverbAt({ triangles: [...ground(10_000), ...moved(shell(1000, 370, 1000), 4000, 0, 4000)] });
    for (const x of [3950, 3850, 3750]) expect([x, house(x, 170, 4500).wet < 0.3]).toEqual([x, true]);
    expect(house(4500, 170, 4500).wet).toBeCloseTo(0.5, 6);
  });

  it("bakes a room turned off the axes as closed over most of its floor", () => {
    for (const degrees of [15, 30, 45]) {
      const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180);
      const turn = (x: number, z: number) => [1500 + (x - 300) * cos + (z - 300) * sin, 1500 - (x - 300) * sin + (z - 300) * cos] as const;
      const room = shell(600, 300, 600).triangles.map((t) => {
        const [ax, az] = turn(t.ax, t.az), [bx, bz] = turn(t.bx, t.bz), [cx, cz] = turn(t.cx, t.cz);
        return { ...t, ax, az, bx, bz, cx, cz };
      });
      // Whatever order the ceiling and the slanted walls come in.
      const at = reverbAt({ triangles: degrees === 30 ? [...room.reverse(), ...ground(3000)] : [...ground(3000), ...room] });
// The cells cannot follow its walls exactly: most of the floor has to do.
      const floor = [60, 180, 300, 420, 540].flatMap((x) => [60, 180, 300, 420, 540].map((z) => turn(x, z)));
      expect([degrees, floor.filter(([x, z]) => at(x, 170, z).wet === 0.5).length >= 18]).toEqual([degrees, true]);
    }
  });

  it("closes a room in a 2D Scene by its walls on X and Y, whatever their depth, and not by a backdrop", () => {
    // Four walls 300 units behind the plane, without a front or a back: a room seen from above, or cut open from the side.
    const walls = (depth: number) => [[0, 0, 1000, 15], [0, 985, 1000, 15], [0, 0, 15, 1000], [985, 0, 15, 1000]].flatMap(([x, y, width, height]) =>
      moved(shell(width!, height!, 200), x!, y!, depth));
    const wetAt = (triangles: ReturnType<typeof walls>, flat: boolean) => {
      const baked = decodeAudioReverbChunk(bakeAudioReverb({ triangles }))!;
      const field = flat ? flattenAudioReverbField(baked) : baked;
      return (x: number, y: number) => interpolateAudioReverb({ x, y, z: 0 }, field.probes, field.occupancy).wet;
    };
    const room = wetAt(walls(300), true);
    expect([room(500, 500), room(200, 300)]).toEqual([0.5, 0.5]);
    expect(room(-1500, 500)).toBeLessThan(0.3);
    // Heard from the plane in depth, those walls close nothing in.
    expect(wetAt(walls(300), false)(500, 500)).toBeLessThan(0.3);
    // A backdrop behind everything faces along Z.
    expect(wetAt(moved(shell(3000, 3000, 20), -1000, -1000, 400), true)(500, 500)).toBeLessThan(0.3);
  });

  describe("under slanted roofs", () => {
    type Triangles = ReturnType<typeof moved>;
    /** How much of a closed room's reverb a listener hears, 0 to 1, with none in the open around it. */
    const closedAt = (triangles: Triangles) => {
      const { occupancy } = decodeAudioReverbChunk(bakeAudioReverb({ triangles }))!;
      const open = { x: 0, y: 0, z: 0, volume: 1, openness: 1, wet: 0, decay: 0, damping: 0 };
      return (x: number, y: number, z: number) => interpolateAudioReverb({ x, y, z }, [open], occupancy).wet / 0.5;
    };
    /** `triangles` risen by `rise` for each unit along x from `from`: a level slab becomes one half of a pitched roof. */
    const risen = (triangles: Triangles, rise: number, from: number): Triangles => triangles.map((t) => ({
      ...t, ay: t.ay + (t.ax - from) * rise, by: t.by + (t.bx - from) * rise, cy: t.cy + (t.cx - from) * rise,
    }));
    /** A pitched roof over (0, 0) to (width, length) whose underside stands at `eaves` over its long sides, with eaves of 30 cm. */
    const pitchedRoof = (width: number, length: number, eaves: number, rise: number): Triangles => [
      ...risen(moved(shell(width / 2 + 30, 15, length + 60), -30, eaves, -30), rise, 0),
      ...risen(moved(shell(width / 2 + 30, 15, length + 60), width / 2, eaves, -30), -rise, width),
    ];
    /** Four walls of `height` and, over the short sides, the gables of a roof of that rise. */
    const gabledWalls = (width: number, length: number, height: number, rise: number): Triangles => [
      ...[0, width - 15].flatMap((x) => moved(shell(15, height, length), x, 0, 0)),
      ...[0, length - 15].flatMap((z) => [...moved(shell(width, height, 15), 0, 0, z), ...[z, z + 15].map((at) =>
        ({ ax: 0, ay: height, az: at, bx: width, by: height, bz: at, cx: width / 2, cy: height + rise * width / 2, cz: at }))]),
    ];
    /** `triangles` turned by `degrees` around the middle of a floor of `width` × `length`, which goes to (x, z). */
    const placed = (triangles: Triangles, width: number, length: number, degrees: number, x: number, z: number) => {
      const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180);
      const turn = (px: number, pz: number) => [x + (px - width / 2) * cos + (pz - length / 2) * sin, z - (px - width / 2) * sin + (pz - length / 2) * cos] as const;
      return { turn, triangles: triangles.map((t) => {
        const [ax, az] = turn(t.ax, t.az), [bx, bz] = turn(t.bx, t.bz), [cx, cz] = turn(t.cx, t.cz);
        return { ...t, ax, az, bx, bz, cx, cz };
      }) };
    };

    it("bakes an attic as closed wherever the listener fits, and holds as they walk through it", () => {
      const width = 800, length = 1000, floor = 270;
      for (const rise of [0.7, 1.2]) for (const degrees of [0, 30]) for (const [x, z] of [[1500, 1500], [1573, 1641]] as const) {
        const eaves = floor + 40;
        const house = placed([...gabledWalls(width, length, eaves, rise), ...pitchedRoof(width, length, eaves, rise),
          ...moved(shell(width, 15, length), 0, floor - 15, 0)], width, length, degrees, x, z);
        const at = closedAt([...ground(3000), ...house.triangles]);
        const closed = (px: number, pz: number) => { const [wx, wz] = house.turn(px, pz); return at(wx, floor + 170, wz); };
        // Up to 30 cm under the roof on both sides.
        const reach = width / 2 - (170 + 30 - 40) / rise;
        let spots = 0, whole = 0, jumps = 0;
        for (let px = width / 2 - reach; px <= width / 2 + reach; px += reach / 5) for (let pz = 40; pz <= length - 50; pz += 10) {
          spots += 1;
          if (closed(px, pz) === 1) whole += 1;
          if (Math.abs(closed(px, pz + 10) - closed(px, pz)) > 0.3) jumps += 1;
        }
        expect([rise, degrees, x, whole / spots > 0.97, jumps / spots < 0.01]).toEqual([rise, degrees, x, true, true]);
      }
      // Eight bakes: two to five seconds on a hosted runner that also measures coverage.
    }, 30_000);

    it("bakes a hall open to its slanted or vaulted roof as closed", () => {
      const width = 900, length = 1200, walls = 300;
      const vault = Array.from({ length: 12 }, (_, step) => [step, step + 1].map((n) => n * Math.PI / 12)
        .map((angle) => [width / 2 - Math.cos(angle) * width / 2, walls + Math.sin(angle) * width / 2] as const)).flatMap(([a, b]) => [
        { ax: a![0], ay: a![1], az: 0, bx: b![0], by: b![1], bz: 0, cx: b![0], cy: b![1], cz: length },
        { ax: a![0], ay: a![1], az: 0, bx: b![0], by: b![1], bz: length, cx: a![0], cy: a![1], cz: length },
      ]);
      const ends = [0, length - 15].flatMap((z) => moved(shell(width, walls + width / 2, 15), 0, 0, z));
      const halls: [string, Triangles][] = [
        ["pitched", [...gabledWalls(width, length, walls, 0.8), ...pitchedRoof(width, length, walls, 0.8)]],
        ["vaulted", [...gabledWalls(width, length, walls, 0), ...vault, ...ends]],
      ];
      for (const [name, roof] of halls) {
        const at = closedAt([...ground(3000), ...placed(roof, width, length, 0, 1530, 1470).triangles]);
        for (const x of [-400, -200, 0, 200, 400]) for (const z of [-540, -270, 0, 270, 540]) {
          expect([name, x, z, at(1530 + x, 170, 1470 + z)]).toEqual([name, x, z, 1]);
        }
      }
    });

    it("hears a pitched roof on posts, a ramp and the ground beside a gabled house as open", () => {
      for (const [x, z] of [[1500, 1500], [1573, 1641]] as const) {
        for (const rise of [0.5, 1]) {
          const posts = [[0, 0], [785, 0], [0, 985], [785, 985]].flatMap(([px, pz]) => moved(shell(15, 300, 15), px!, 0, pz!));
          const roof = placed([...posts, ...pitchedRoof(800, 1000, 300, rise)], 800, 1000, 0, x, z);
          const at = closedAt([...ground(3000), ...roof.triangles]);
          for (const px of [40, 220, 400, 580, 760]) for (const pz of [60, 280, 500, 720, 940]) {
            const [wx, wz] = roof.turn(px, pz);
            expect([rise, x, px, pz, at(wx, 170, wz)]).toEqual([rise, x, px, pz, 0]);
          }
          // On top of the roof.
          for (const px of [100, 390, 700]) {
            const [wx, wz] = roof.turn(px, 500);
            expect([rise, x, px, at(wx, 315 + 170 + Math.min(px, 800 - px) * rise, wz)]).toEqual([rise, x, px, 0]);
          }
        }
        const house = placed([...gabledWalls(800, 1000, 270, 1), ...pitchedRoof(800, 1000, 270, 1)], 800, 1000, 0, x, z);
        const beside = closedAt([...ground(3000), ...house.triangles]);
        for (const px of [-200, -80, 880, 1000]) for (const pz of [100, 500, 900]) {
          const [wx, wz] = house.turn(px, pz);
          expect([x, px, pz, beside(wx, 170, wz)]).toEqual([x, px, pz, 0]);
        }
        const ramp = closedAt([...ground(3000), ...risen(moved(shell(600, 15, 300), x, 0, z), 0.7, x)]);
        for (const along of [-60, 30, 150, 300, 450, 570]) {
          expect([x, along, ramp(x + along, 170, z - 40)]).toEqual([x, along, 0]);
          if (along > 0) expect([x, along, ramp(x + along, along * 0.7 + 185, z + 150)]).toEqual([x, along, 0]);
        }
      }
    });

    it("hears the streets of a large town turned off the axes as open", () => {
      // 300 m across, whose cells are 12.5 × 18.75 m: boxes of 10 × 6 × 10 m, 8 m apart, around the middle.
      for (const degrees of [15, 45]) {
        const places = Array.from({ length: 49 }, (_, n) => [(n % 7 - 3) * 1800, (Math.floor(n / 7) - 3) * 1800] as const);
        const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180);
        const turn = (px: number, pz: number) => [15000 + px * cos + pz * sin, 15000 - px * sin + pz * cos] as const;
        const at = closedAt([...ground(30_000), ...places.flatMap(([px, pz]) => placed(shell(1000, 600, 1000).triangles, 1000, 1000, degrees, ...turn(px, pz)).triangles)]);
        const heard = places.flatMap(([px, pz]) => [-300, 0, 300].flatMap((along) => [[px + 900, pz + along], [px + 600, pz + along], [px + along, pz + 900]]))
          .map(([px, pz]) => { const [wx, wz] = turn(px!, pz!); return at(wx, 170, wz); });
        expect([degrees, heard.filter((closed) => closed > 0).length]).toEqual([degrees, 0]);
      }
    });

    it("keeps a level full of slanted walls within the chunk's budget", () => {
      // 46 × 32 m and 46 m tall, with zigzag walls 2 m apart: more slanted cells than the chunk holds closely.
      const walls = Array.from({ length: 21 }, (_, n) => n * 200).flatMap((x) => Array.from({ length: 8 }, (_, n) => n * 400).flatMap((z, turn) => {
        const from = turn % 2 ? x + 400 : x, to = turn % 2 ? x : x + 400;
        return [{ ax: from, ay: 0, az: z, bx: to, by: 0, bz: z + 400, cx: to, cy: 4600, cz: z + 400 },
          { ax: from, ay: 0, az: z, bx: to, by: 4600, bz: z + 400, cx: from, cy: 4600, cz: z }];
      }));
      const bytes = bakeAudioReverb({ triangles: walls });
      expect(bytes.byteLength).toBeLessThanOrEqual(REVERB_CHUNK_BUDGET_BYTES);
      expect(decodeAudioReverbChunk(bytes)?.occupancy).toBeDefined();
    });
  });

  it("hears a slope under the open sky as open, and rooms without a roof", () => {
    for (const rise of [0.35, 1]) {
      const top = 2000 * rise;
      const slope = reverbAt({ triangles: [{ ax: 0, ay: 0, az: 0, bx: 2000, by: top, bz: 0, cx: 0, cy: 0, cz: 2000 }, { ax: 2000, ay: top, az: 0, bx: 2000, by: top, bz: 2000, cx: 0, cy: 0, cz: 2000 }] });
      for (const x of [420, 770, 1000, 1390]) expect([rise, x, slope(x, x * rise + 170, 1000).wet < 0.3]).toEqual([rise, x, true]);
    }
    const walls = [0, 385].flatMap((at) => [...moved(shell(15, 300, 400), at, 0, 0), ...moved(shell(400, 300, 15), 0, 0, at)]);
    expect(reverbAt({ triangles: [...ground(1000), ...walls] })(200, 170, 200).wet).toBeLessThan(0.3);
  });

  it("keeps a level open around the solid props and closed rooms in it, and each room closed", () => {
    const open = reverbAt({ triangles: [...ground(3000), ...moved(shell(20, 500, 20), 0, 0, 0)] })(2500, 170, 2500);
    expect(open.wet).toBeLessThan(0.2);
    for (const size of [500, 800, 1000]) {
      const at = reverbAt({ triangles: [...ground(3000), ...moved(shell(size, size, size), 1000, 0, 1000)] });
      // In the far corner, and 1 m from the wall.
      for (const [x, z] of [[2730, 2410], [890, 1230], [1110 + size, 1230]] as const) {
        expect([size, x, at(x, 170, z).wet < 0.3]).toEqual([size, x, true]);
      }
      const inside = at(1000 + size / 2, size / 2, 1000 + size / 2);
      expect(inside.wet).toBeCloseTo(0.5, 6);
      expect(inside.decay).toBeCloseTo(0.7, 6);
    }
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

    it("counts a wall in a level no taller than one storey", async () => {
      for (const height of [250, 300, 350]) {
        const walls = [0, 1000, 2000].flatMap((x) => moved(shell(15, height, 2000), x, 0, 0));
        const occupancy = decodeAudioReverbChunk(bakeAudioReverb({ triangles: [...ground(2015), ...walls] }))!.occupancy;
        expect([height, occlusionFactor({ x: 500, y: 100, z: 700 }, { x: 1500, y: 150, z: 900 }, occupancy)]).toEqual([height, 0.5]);
        expect([height, occlusionFactor({ x: 200, y: 100, z: 700 }, { x: 800, y: 150, z: 900 }, occupancy)]).toEqual([height, 0]);
      }
    });

    it("counts a floor between two storeys and the walls of a level from outside it", async () => {
      const factor = await level([]);
      expect(factor([100, -400, 0], [200, 250, 0])).toBe(0.5);
      expect(factor([-1600, 100, 0], [-800, 100, 0])).toBe(0.5);
    });

    it("counts a thick wall once in a low level, whose cells are shorter", async () => {
      const occupancy = decodeAudioReverbChunk(bakeAudioReverb({ triangles: [...ground(2000), ...moved(shell(80, 270, 2000), 900, 0, 0)] }))!.occupancy;
      for (let x = 480; x <= 680; x += 40) expect([x, occlusionFactor({ x, y: 120, z: 700 }, { x: x + 700, y: 150, z: 930 }, occupancy)]).toEqual([x, 0.5]);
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
