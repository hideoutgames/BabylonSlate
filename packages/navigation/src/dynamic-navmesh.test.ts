import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FloatArray, IntArray, Raw, RecastChunkyTriMesh, recastConfigDefaults } from "@recast-navigation/core";
import { buildTiledNavMeshRcConfig, generateTileNavMeshData } from "@recast-navigation/generators";
import { solidBlockerMesh } from "./blockers";
import { DynamicNavMesh } from "./dynamic-navmesh";
import { DYNAMIC_NAVMESH } from "./dynamic-tuning";
import { createNavigationBackend, initNavigation } from "./recast-backend";
import { navMeshRecastConfig } from "./recast-config";
import { NavTileBuilder, tileBorderCells } from "./tile-builder";
import { NavTileInput, type NavTileSource } from "./tile-input";
import { NavMeshSource, NavTriangleIndex } from "./tile-model";
import { NavHeightSource, NavTriangleSource, NavVolumeSource } from "./tile-sources";
import { DEFAULT_NAV_MESH_SETTINGS, type NavigationBackend, type NavPoint } from "./types";

/** A flat floor in centimetres, facing up. */
const floor = (x0: number, z0: number, x1: number, z1: number, y = 0) =>
  new NavTriangleSource([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], [0, 3, 2, 0, 2, 1]);
const box = (x: number, z: number, sx: number, sz: number, height = 200) => {
  const { positions, indices } = solidBlockerMesh({ kind: "box", pose: { x, y: height / 2, z }, size: { x: sx, y: height, z: sz } });
  return new NavTriangleSource(positions, indices);
};
const at = (x: number, z: number, y = 0): NavPoint => ({ x, y, z });

const open: Array<{ nav: NavigationBackend; mesh: DynamicNavMesh }> = [];
/** An index made in one go. */
function indexOf(positions: Float32Array, indices: Uint16Array | Uint32Array): NavTriangleIndex {
  const making = NavTriangleIndex.make({ positions, indices, normals: null });
  for (;;) { const step = making.next(); if (step.done) return step.value; }
}
function dynamic(properties: Record<string, unknown> = {}) {
  const faults: string[] = [];
  const nav = createNavigationBackend(), mesh = new DynamicNavMesh(nav, properties, (fault, place) => { faults.push(place ? `${fault} ${place.x}, ${place.z}` : fault); });
  open.push({ nav, mesh });
  return { nav, mesh, faults };
}
// The places below count tiles from the origin.
beforeAll(() => { (DYNAMIC_NAVMESH as { firstCell: number }).firstCell = 0; return initNavigation(); });
afterEach(async () => {
  for (const { nav, mesh } of open.splice(0)) { mesh.dispose(); nav.dispose(); }
  // The last backend that lets go unloads Recast.
  await initNavigation();
});

describe("a tile", () => {
  const config = navMeshRecastConfig(DEFAULT_NAV_MESH_SETTINGS), side = 32 * 20;
  /** A floor over four tiles with boxes, as plain triangles for Recast's own generator and as sources. */
  const parts: Array<{ positions: number[]; indices: number[] }> = [
    { positions: [-900, 0, -900, 900, 0, -900, 900, 0, 900, -900, 0, 900], indices: [0, 3, 2, 0, 2, 1] },
    ...[[-300, -200], [40, 10], [610, -560], [-20, 620]].map(([x, z]) =>
      solidBlockerMesh({ kind: "box", pose: { x: x!, y: 60, z: z! }, size: { x: 130, y: 120, z: 90 } })),
  ];

  /** The same tile from Recast's generator, which gets the whole level at once. */
  function reference(x: number, z: number): Uint8Array | null {
    const merged = { positions: [] as number[], indices: [] as number[] };
    for (const part of parts) {
      const base = merged.positions.length / 3;
      merged.positions.push(...part.positions);
      merged.indices.push(...part.indices.map((index) => index + base));
    }
    const positions = new FloatArray(), indices = new IntArray(), chunks = new RecastChunkyTriMesh();
    positions.copy(merged.positions);
    indices.copy(merged.indices);
    chunks.init(positions, indices, merged.indices.length / 3, 1024);
    const low: [number, number, number] = [-900, 0, -900], high: [number, number, number] = [900, 140, 900];
    const made = buildTiledNavMeshRcConfig({ recastConfig: { ...recastConfigDefaults, ...config, tileSize: 32 }, navMeshBounds: [low, high] });
    const result = generateTileNavMeshData(positions, indices, made.config, chunks,
      { x, y: z, bmin: [x * side, 0, z * side], bmax: [(x + 1) * side, 140, (z + 1) * side] }, { buildBvTree: true });
    return result.success && result.data ? result.data.toTypedArray() as Uint8Array : null;
  }

  it("builds made-up tiles once before the game is shown, keeps nothing of them, and builds the same after", async () => {
    await initNavigation();
    const backend = createNavigationBackend(), warm = new DynamicNavMesh(backend, { type: "dynamic" }, () => { throw new Error("A made-up tile is no fault of the level."); });
    const { builder } = warm as unknown as { builder: { build(input: { triangleCount: number }, ...rest: unknown[]): unknown } }, made: [number, unknown][] = [], build = builder.build.bind(builder);
    builder.build = (input, ...rest) => { const count = input.triangleCount, tile = build(input, ...rest); made.push([count, tile]); return tile; };
    const freed = vi.spyOn(Raw, "destroy");
    let turns = 0;
    for (const work = warm.warmUp(); !work.next().done;) turns++;
    // Each as dense as a room of dense Models, with room between them for the loading screen.
    expect([made.length, made.every(([count, tile]) => count > 2000 && tile !== null && tile !== "polygons"), turns > made.length]).toEqual([DYNAMIC_NAVMESH.warmTiles, true, true]);
    expect(made.every(([, tile]) => freed.mock.calls.some(([object]) => object === tile))).toBe(true);
    freed.mockRestore();
    expect([warm.built, warm.cost, warm.changes, warm.waiting, warm.building]).toEqual([0, 0, 0, 0, false]);
    // Another Scene of the same session.
    expect(warm.warmUp().next().done).toBe(true);
    warm.dispose();
    backend.dispose();
  });

  it("is byte for byte the one Recast's own generator makes, one after the other from the same buffers", () => {
    const builder = new NavTileBuilder(config, 0, 32, 512), input = new NavTileInput(), border = tileBorderCells(config) * 20;
    const sources = parts.map(({ positions, indices }) => new NavTriangleSource(positions, indices));
    let walkable = 0;
    for (let z = -2; z <= 1; z++) for (let x = -2; x <= 1; x++) {
      input.clear();
      for (const source of sources) {
        if (source.maxX < x * side - border || source.minX > (x + 1) * side + border || source.maxZ < z * side - border || source.minZ > (z + 1) * side + border) continue;
        source.write(input);
      }
      const data = builder.build(input, x, z, 0, 120);
      const expected = reference(x, z);
      if (!data || data === "polygons") { expect([data, expected]).toEqual([null, null]); continue; }
      walkable += 1;
      const pointer = data.getDataPointer();
      expect(Raw.Module.HEAPU8.slice(pointer, pointer + data.size), `tile ${x}, ${z}`).toEqual(expected);
      Raw.destroy(data);
    }
    expect(walkable).toBe(16);
    builder.dispose();
  });

  it("frees what it made: the next block of Recast's memory lies where it did after thousands of tiles", () => {
    const { mesh } = dynamic(), crate = box(300, 300, 100, 100);
    mesh.add(floor(0, 0, 600, 600));
    const around = () => { mesh.add(crate); mesh.build(9); mesh.remove(crate); mesh.build(9); };
    const block = () => { const pointer = Raw.Module._malloc(4_000_000); Raw.Module._free(pointer); return pointer; };
    for (let round = 0; round < 50; round++) around();
    const before = block();
    for (let round = 0; round < 500; round++) around();
    expect(mesh.built).toBeGreaterThan(1000);
    // A leak of one 16-byte object a tile would move it by more.
    expect(block() - before).toBeLessThan(mesh.built * 8);
  }, 30_000);
});

describe("DynamicNavMesh", () => {
  it("joins tiles into one mesh, at negative places and across a turned floor's tiles too", () => {
    const { nav, mesh } = dynamic();
    // The same strip, turned by 30 degrees.
    const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const turned = (x: number, z: number) => [x * cos - z * sin, 0, x * sin + z * cos];
    mesh.add(new NavTriangleSource([...turned(-2500, -200), ...turned(2500, -200), ...turned(2500, 200), ...turned(-2500, 200)], [0, 3, 2, 0, 2, 1]));
    mesh.build(Infinity);
    const [fromX, , fromZ] = turned(-2400, 0), [toX, , toZ] = turned(2400, 0);
    const path = nav.findPath(at(fromX!, fromZ!), at(toX!, toZ!));
    expect(path.at(-1)!.x).toBeCloseTo(toX!, 0);
    expect(path.at(-1)!.z).toBeCloseTo(toZ!, 0);
  });

  it("closes ground a source stands on and opens it again, building the tiles it touches and no other", () => {
    const { nav, mesh } = dynamic(), crate = box(960, 960, 200, 200);
    mesh.add(floor(0, 0, 1910, 1910));
    mesh.build(Infinity);
    const whole = mesh.built, revision = nav.navMeshRevision();
    expect(nav.closestPoint(at(960, 960))).toMatchObject({ x: 960, z: 960 });
    mesh.add(crate);
    expect(mesh.waiting).toBe(1);
    mesh.build(Infinity);
    expect(mesh.built - whole).toBe(1);
    expect(nav.navMeshRevision()).toBeGreaterThan(revision);
    expect(Math.abs(nav.closestPoint(at(960, 960))!.x - 960) + Math.abs(nav.closestPoint(at(960, 960))!.z - 960)).toBeGreaterThan(100);
    mesh.remove(crate);
    mesh.build(Infinity);
    expect(nav.closestPoint(at(960, 960))).toMatchObject({ x: 960, z: 960 });
  });

  it("takes ground away with its source, and leaves none where nothing is walkable", () => {
    const { nav, mesh } = dynamic(), room = floor(0, 0, 600, 600);
    mesh.add(room);
    mesh.build(Infinity);
    expect(nav.closestPoint(at(300, 300))).not.toBeNull();
    mesh.remove(room);
    mesh.build(Infinity);
    expect(nav.closestPoint(at(300, 300))).toBeNull();
  });

  it("still finds ways over a tile that was built more often than Detour's tile counter reaches", () => {
    const { nav, mesh } = dynamic(), crate = box(300, 300, 50, 50);
    mesh.add(floor(0, 0, 1200, 600));
    mesh.build(Infinity);
    for (let round = 0; round < 1100; round++) {
      if (round % 2) mesh.remove(crate);
      else mesh.add(crate);
      mesh.build(Infinity);
      if (round % 100 === 1) expect(nav.findPath(at(100, 300), at(1100, 300)).at(-1)?.x, `round ${round}`).toBeCloseTo(1100, 0);
    }
  }, 30_000);

  it("lets an agent walk on while every tile of its mesh is built again under it", () => {
    const { nav, mesh } = dynamic(), ground = floor(0, 0, 2500, 600);
    mesh.add(ground);
    mesh.build(Infinity);
    const agent = nav.addAgent(at(200, 300));
    nav.setAgentTarget(agent, at(2300, 300));
    let last = 200;
    for (let second = 0; second < 5; second++) {
      for (let tick = 0; tick < 60; tick++) {
        nav.stepCrowd(1 / 60);
        if (tick % 10 === 0) { mesh.remove(ground); mesh.add(ground); mesh.build(Infinity); }
      }
      const { x } = nav.agentPosition(agent)!;
      expect(x - last, `second ${second + 1}`).toBeGreaterThan(200);
      last = x;
    }
  });

  it("builds only inside its Bounds, and leaves out what lies over or under them", () => {
    const { nav, mesh } = dynamic({ bakeBoundsEnabled: true, bakeBoundsMin: { x: 0, y: -100, z: 0 }, bakeBoundsMax: { x: 640, y: 100, z: 640 } });
    mesh.add(floor(-2000, -2000, 2000, 2000));
    mesh.add(floor(0, 0, 600, 600, 900));
    expect(mesh.waiting).toBe(1);
    mesh.build(Infinity);
    expect(nav.closestPoint(at(300, 300, 900))).toBeNull();
    expect(nav.closestPoint(at(300, 300))).not.toBeNull();
  });

  it("leaves a tile that cannot be built empty, says where once, and goes on with the others", () => {
    const { nav, mesh, faults } = dynamic();
    mesh.add(floor(0, 0, 3000, 600));
    const create = vi.spyOn(Raw.Recast, "createHeightfield").mockReturnValueOnce(false).mockReturnValueOnce(false);
    mesh.demand.near.push(1000, 300);
    expect(mesh.build(1)).toBe(1);
    expect([faults, mesh.unknownNear(1000, 300, 0), nav.closestPoint(at(1000, 300))]).toEqual([["failed 960, 320"], false, null]);
    mesh.build(Infinity);
    create.mockRestore();
    expect([mesh.waiting, faults.length]).toEqual([0, 1]);
    expect(nav.closestPoint(at(2600, 300))).not.toBeNull();
    const built = mesh.built;
    mesh.build();
    expect(mesh.built).toBe(built);
    // What comes near it has it built again.
    mesh.add(floor(900, 200, 1100, 400));
    mesh.build(Infinity);
    expect(nav.closestPoint(at(1000, 300))).not.toBeNull();
  });

  it("fails the tile of a source that cannot be read once, and builds it again without that source", () => {
    const { nav, mesh, faults } = dynamic(), broken: NavTileSource = Object.assign(box(300, 300, 50, 50), { write: () => { throw new Error("no triangles"); } });
    mesh.add(floor(130, 130, 500, 500));
    mesh.add(broken);
    for (let tick = 0; tick < 3; tick++) expect(() => mesh.build()).not.toThrow();
    expect([mesh.built, mesh.waiting, faults]).toEqual([1, 0, ["failed 320, 320"]]);
    mesh.remove(broken);
    mesh.build();
    expect(nav.closestPoint(at(300, 300))).not.toBeNull();
  });

  it("takes away the ground of a tile that Detour takes no more", () => {
    const { nav, mesh, faults } = dynamic(), crate = box(300, 300, 100, 100);
    mesh.add(floor(130, 130, 500, 500));
    mesh.build(Infinity);
    const put = vi.spyOn(mesh as unknown as { putTile(): void }, "putTile").mockImplementationOnce(() => { throw new Error("full"); });
    mesh.add(crate);
    expect(() => mesh.build(Infinity)).not.toThrow();
    put.mockRestore();
    expect([mesh.waiting, faults, nav.closestPoint(at(450, 450))]).toEqual([0, ["failed 320, 320"], null]);
  });

  it("says once when the level has more tiles than the mesh holds, and keeps the ground near the player", () => {
    (DYNAMIC_NAVMESH as { maxTiles: number }).maxTiles = 64;
    try {
      const { nav, mesh, faults } = dynamic();
      mesh.add(floor(-60_000, -60_000, 60_000, 60_000));
      mesh.add(floor(-60_000, -60_000, 60_000, 60_000));
      mesh.demand.playerX = 30_000;
      mesh.build(200);
      expect([faults, nav.closestPoint(at(30_000, 0)) === null, nav.closestPoint(at(0, 0))]).toEqual([["tiles"], false, null]);
      mesh.demand.playerX = 0;
      mesh.build(200);
      expect([faults, nav.closestPoint(at(30_000, 0)), nav.closestPoint(at(0, 0)) === null]).toEqual([["tiles"], null, false]);
    } finally { (DYNAMIC_NAVMESH as { maxTiles: number }).maxTiles = 8192; }
  });

  it("finds the ground on top of a floor that is kilometres deep, past what Recast can count", () => {
    const { nav, mesh } = dynamic(), { positions, indices } = solidBlockerMesh({ kind: "box", pose: at(0, 0, -500_000), size: { x: 2000, y: 1_000_000, z: 2000 } });
    mesh.add(new NavTriangleSource(positions, indices));
    mesh.build(Infinity);
    expect(nav.closestPoint(at(300, 300))).toMatchObject({ x: 300, z: 300 });
  });

  it("asks each source once for each of its tiles, whatever the level's size", () => {
    const { mesh } = dynamic();
    const asked = { near: 0, far: 0 };
    const counting = (source: NavTriangleSource, name: keyof typeof asked): NavTileSource =>
      Object.assign(source, { write(input: NavTileInput) { asked[name] += 1; NavTriangleSource.prototype.write.call(source, input); } });
    mesh.add(counting(floor(130, 130, 500, 500), "near"));
    for (let n = 0; n < 50; n++) mesh.add(counting(floor(10_370 + n * 640, 130, 10_740 + n * 640, 500), "far"));
    mesh.demand.near.push(300, 300);
    mesh.build(1);
    expect(asked).toEqual({ near: 1, far: 0 });
    mesh.build(Infinity);
    expect(asked).toEqual({ near: 1, far: 50 });
  });
});

describe("NavHeightSource", () => {
  const SAMPLES = 65, SIZE = 6400;
  const identity = (x = 0, y = 0, z = 0) => [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z];
  const hills = Float32Array.from({ length: SAMPLES * SAMPLES }, (_, i) => 60 * Math.sin((i % SAMPLES) / 5) * Math.cos(Math.floor(i / SAMPLES) / 7));
  const landscape = (world = identity(), local = identity(), heights = hills) =>
    new NavHeightSource({ heights, samplesX: SAMPLES, samplesZ: SAMPLES, width: SIZE, depth: SIZE, world, local });

  it("gives a tile the cells under it, its border included, and no others", () => {
    const input = new NavTileInput();
    // 1 m cells from -3200: a tile from 0 to 640 with a border of 120 reaches into 10 cells a side.
    landscape().write(input, -120, -120, 760, 760);
    expect([input.triangleCount, input.vertexCount]).toEqual([2 * 10 * 10, 11 * 11]);
    input.clear();
    landscape().write(input, 4000, 0, 4640, 640);
    expect(input.triangleCount).toBe(0);
  });

  it("is ground agents walk on, at its heights, moved, turned and mirrored", () => {
    for (const [name, world, local] of [
      ["in place", identity(1000, 300, -500), identity(-1000, -300, 500)],
      // A quarter turn about Y takes local X to -Z and local Z to X.
      ["turned", [0, 0, -1, 0, 1, 0, 1, 0, 0, 1000, 300, -500], [0, 0, 1, 0, 1, 0, -1, 0, 0, -500, -300, -1000]],
      ["mirrored", [-1, 0, 0, 0, 1, 0, 0, 0, 1, 1000, 300, -500], [-1, 0, 0, 0, 1, 0, 0, 0, 1, 1000, -300, 500]],
    ] as const) {
      const { nav, mesh } = dynamic();
      mesh.add(landscape([...world], [...local]));
      mesh.build(Infinity);
      // Sample (40, 20) lies at local 800, -1200.
      const height = hills[20 * SAMPLES + 40]!;
      const [x, y, z] = [0, 1, 2].map((axis) => 800 * world[axis]! + height * world[3 + axis]! - 1200 * world[6 + axis]! + world[9 + axis]!);
      const ground = nav.closestPoint({ x: x!, y: y!, z: z! });
      expect(ground, name).not.toBeNull();
      // Recast rounds ground up by at most a cell height, and its detail mesh may be one more off.
      expect(Math.abs(ground!.y - y!), name).toBeLessThan(40);
      expect(nav.findPath(at(-1500, -2500, 300), at(3500, 1500, 300)).length, name).toBeGreaterThan(0);
    }
  });
});

describe("NavMeshSource", () => {
  /** A bumpy plate of 2 x 60 x 60 triangles, 30 m wide, in its own space. */
  const SIDE = 61, plate = () => {
    const positions = new Float32Array(SIDE * SIDE * 3), indices: number[] = [];
    for (let z = 0; z < SIDE; z++) for (let x = 0; x < SIDE; x++) positions.set([x * 50 - 1500, 30 * Math.sin(x / 4) * Math.cos(z / 5), z * 50 - 1500], (z * SIDE + x) * 3);
    for (let z = 0; z + 1 < SIDE; z++) for (let x = 0; x + 1 < SIDE; x++) { const a = z * SIDE + x; indices.push(a, a + SIDE, a + 1, a + 1, a + SIDE, a + SIDE + 1); }
    return { positions, indices: new Uint16Array(indices) };
  };
  const [cos, sin] = [Math.cos(0.5), Math.sin(0.5)];
  /** Turned about Y, mirrored in X, and moved. */
  const world = [-cos, 0, sin, 0, 1, 0, sin, 0, cos, 700, 100, -400];
  const local = (() => {
    // A turn with a mirror is its own transpose's inverse.
    const t = [world[0]!, world[3]!, world[6]!, world[1]!, world[4]!, world[7]!, world[2]!, world[5]!, world[8]!];
    return [...t, ...[0, 1, 2].map((axis) => -(700 * t[axis]! + 100 * t[3 + axis]! - 400 * t[6 + axis]!))];
  })();

  it("keeps every triangle once, in cells whose boxes hold them", () => {
    const { positions, indices } = plate(), index = indexOf(positions, indices);
    const triples = (list: ArrayLike<number>) => Array.from({ length: list.length / 3 }, (_, n) => `${list[n * 3]},${list[n * 3 + 1]},${list[n * 3 + 2]}`).sort();
    expect(triples(index.indices)).toEqual(triples(indices));
    expect(index.starts.length).toBeGreaterThan(50);
    for (let cell = 0; cell + 1 < index.starts.length; cell++) for (let corner = index.starts[cell]! * 3; corner < index.starts[cell + 1]! * 3; corner++) {
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[index.indices[corner]! * 3 + axis]!;
        expect(value >= index.bounds[cell * 6 + axis]! && value <= index.bounds[cell * 6 + 3 + axis]!).toBe(true);
      }
    }
  });

  it("gives a flat mesh to its tiles at every height, scale and turn", () => {
    const index = indexOf(new Float32Array([-500, 0, -500, 500, 0, -500, 500, 0, 500, -500, 0, 500]), new Uint16Array([0, 3, 2, 0, 2, 1])), input = new NavTileInput(), missing: string[] = [];
    for (let n = 0; n < 400; n++) {
      const c = Math.cos(n), s = Math.sin(n), scale = 0.3 + n * 0.013, y = n * 1.7 - 300;
      const inverse = [c / scale, 0, s / scale, 0, 1 / scale, 0, -s / scale, 0, c / scale];
      input.clear();
      new NavMeshSource(index, [c * scale, 0, -s * scale, 0, scale, 0, s * scale, 0, c * scale, 7, y, -11],
        [...inverse, ...[0, 1, 2].map((axis) => -(7 * inverse[axis]! - 11 * inverse[6 + axis]!) - (axis === 1 ? y / scale : 0))]).write(input, -50, -50, 50, 50);
      if (input.triangleCount === 0) missing.push(`${scale} at ${y}`);
    }
    expect(missing).toEqual([]);
  });

  it("gives a tile its own triangles, whatever the mesh's size, and the ground all of them would give", () => {
    const { positions, indices } = plate(), index = indexOf(positions, indices), source = new NavMeshSource(index, world, local);
    const input = new NavTileInput();
    source.write(input, 580, -760, 1460, 120);
    // 8.8 m squared of 50 cm cells is 620 triangles, and some over the edge.
    expect(input.triangleCount).toBeGreaterThan(600);
    expect(input.triangleCount).toBeLessThan(800);
    const placed = new Float32Array(positions.length), turned: number[] = [];
    for (let i = 0; i < positions.length; i += 3) for (let axis = 0; axis < 3; axis++) placed[i + axis] = positions[i]! * world[axis]! + positions[i + 1]! * world[3 + axis]! + positions[i + 2]! * world[6 + axis]! + world[9 + axis]!;
    for (let i = 0; i < indices.length; i += 3) turned.push(indices[i]!, indices[i + 2]!, indices[i + 1]!);
    const a = dynamic(), b = dynamic();
    a.mesh.add(source);
    b.mesh.add(new NavTriangleSource(placed, turned));
    a.mesh.build(Infinity);
    b.mesh.build(Infinity);
    for (const [x, z] of [[700, -400], [-300, 300], [1500, 400], [200, -1500]] as const) expect(a.nav.closestPoint(at(x, z, 100)), `${x}, ${z}`).toEqual(b.nav.closestPoint(at(x, z, 100)));
  });
});

describe("NavVolumeSource", () => {
  const config = navMeshRecastConfig(DEFAULT_NAV_MESH_SETTINGS);
  const wall = (area: number, cost: number, z: number, length: number) =>
    new NavVolumeSource(solidBlockerMesh({ kind: "box", pose: at(1000, z, 50), size: { x: 200, y: 100, z: length } }).positions, config, area, cost);

  it("closes the ground inside it, agents' radius clear, and opens it again", () => {
    const { nav, mesh } = dynamic(), closed = wall(0, 0, 500, 600);
    mesh.add(floor(0, 0, 2000, 1000));
    mesh.add(closed);
    mesh.build(Infinity);
    // No top to walk on either.
    expect(Math.abs(nav.closestPoint(at(1000, 500))!.x - 1000)).toBeGreaterThanOrEqual(140);
    expect(Math.max(...nav.findPath(at(200, 500), at(1800, 500)).map((point) => Math.abs(point.z - 500)))).toBeGreaterThan(300);
    mesh.remove(closed);
    mesh.build(Infinity);
    expect(nav.findPath(at(200, 500), at(1800, 500))).toHaveLength(2);
  });

  it("has agents go round dear ground, and through it where a wall leaves no other way", () => {
    const { nav, mesh } = dynamic();
    mesh.add(floor(0, 0, 2000, 1000));
    mesh.add(wall(mesh.costArea(20), 20, 400, 700));
    mesh.build(Infinity);
    const aside = () => Math.max(...nav.findPath(at(200, 400), at(1800, 400)).map((point) => point.z));
    expect(aside()).toBeGreaterThan(740);
    mesh.add(wall(0, 0, 900, 400));
    mesh.build(Infinity);
    expect(nav.findPath(at(200, 400), at(1800, 400)).length).toBeGreaterThan(1);
    expect(aside()).toBeLessThan(740);
  });

  it("gives a price the same area each time, and the nearest one once Detour has no more", () => {
    const { mesh } = dynamic();
    const areas = Array.from({ length: 62 }, (_, n) => mesh.costArea(n + 2));
    expect(new Set(areas).size).toBe(62);
    expect([mesh.costArea(5), mesh.costArea(5.2), mesh.costArea(900)]).toEqual([areas[3], areas[3], areas[61]]);
  });
});

describe("GroundWays", () => {
  /** Builds and searches as a tick does, until the answer is no, a route is there or `most` ticks went by. */
  const ask = ({ nav, mesh }: ReturnType<typeof dynamic>, from: NavPoint, to: NavPoint, most = 3000) => {
    for (let ticks = 1; ticks <= most; ticks++) {
      const end = nav.findPath(from, to).at(-1);
      if (end && Math.hypot(end.x - to.x, end.z - to.z) < 50) return { way: true, ticks };
      if (mesh.polygonAt(from) && mesh.polygonAt(to) && !mesh.ways.mayJoin(from, to)) return { way: false, ticks };
      mesh.demand.clear();
      mesh.demand.near.push(from.x, from.z, to.x, to.z);
      mesh.demand.ways.push(from.x, from.z, to.x, to.z);
      mesh.ways.work();
      mesh.build();
    }
    return { way: null, ticks: most };
  };

  it("finds the bridge far to the side of a canyon before it looks at the rest of the level", () => {
    const level = dynamic();
    level.mesh.add(floor(-12_000, -1500, 12_000, 0));
    level.mesh.add(floor(-12_000, 1500, 12_000, 3000));
    // 100 m beside the straight way.
    level.mesh.add(floor(10_000, -200, 10_400, 1700));
    level.mesh.add(floor(-60_000, 30_000, 60_000, 90_000));
    const { way, ticks } = ask(level, at(0, -800), at(0, 2200));
    expect(way).toBe(true);
    expect(ticks).toBeLessThan(250);
  });

  it.each([["off an island", 700, 5000], ["to an island", 5000, 700]] as const)("knows soon that no way leads %s, however much of the land is still to come", (_name, from, to) => {
    const level = dynamic();
    level.mesh.add(floor(0, 0, 1500, 1500));
    level.mesh.add(floor(3000, -20_000, 43_000, 20_000));
    const { way, ticks } = ask(level, at(from, 700), at(to, 700));
    expect(way).toBe(false);
    // The tiles under both ends and around them, and a few ticks for the island's polygons.
    expect(ticks).toBeLessThan(60);
    expect(level.mesh.building).toBe(true);
  });

  it("shares one search between all who are on the same ground, and looks at few polygons a tick", () => {
    const level = dynamic(), { mesh } = level;
    mesh.add(floor(0, 0, 6000, 6000));
    mesh.add(floor(9000, 0, 12_000, 6000));
    mesh.add(floor(-60_000, 30_000, 60_000, 90_000));
    mesh.demand.near.push(3000, 3000, 10_000, 3000);
    while (mesh.unknownNear(3000, 3000, 3000) || mesh.unknownNear(10_500, 3000, 1500)) mesh.build();
    const visits = vi.spyOn(mesh.detour.navMesh, "getTileAndPolyByRefUnsafe");
    let most = 0, asked = 0;
    for (let tick = 0; tick < 200; tick++) {
      visits.mockClear();
      asked = 0;
      for (let n = 0; n < 100; n++) if (mesh.ways.mayJoin(at(300 + n * 50, 300), at(10_000, 3000))) asked++;
      mesh.ways.work();
      most = Math.max(most, visits.mock.calls.length);
    }
    expect([asked, most <= DYNAMIC_NAVMESH.searchPerStep]).toEqual([0, true]);
  });

  it("searches anew when a tile it came over is built again", () => {
    const level = dynamic(), { mesh } = level, bridge = floor(1400, 500, 3100, 900);
    mesh.add(floor(0, 0, 1500, 1500));
    mesh.add(floor(3000, 0, 4500, 1500));
    mesh.add(floor(-60_000, 30_000, 60_000, 90_000));
    expect(ask(level, at(700, 700), at(3700, 700)).way).toBe(false);
    mesh.add(bridge);
    mesh.demand.clear();
    mesh.demand.near.push(1000, 700);
    for (let n = 0; n < 4; n++) mesh.build();
    // The island has an open end now, which the search from before knew nothing of.
    expect(mesh.ways.mayJoin(at(700, 700), at(3700, 700))).toBe(true);
    expect(ask(level, at(700, 700), at(3700, 700)).way).toBe(true);
  });
});
