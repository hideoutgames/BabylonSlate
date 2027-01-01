import { describe, expect, it, vi } from "vitest";
import { NavTileDemand, NavTileGrid, type NavTile } from "./tile-grid";
import type { NavTileSource } from "./tile-input";

/** Tiles of 100 with a border of 10; a source covers the given rectangle. */
const grid = (maxTiles = 1000, limits: ConstructorParameters<typeof NavTileGrid>[4] = null, letGo: (tile: NavTile) => void = () => {}) =>
  new NavTileGrid(0, 100, 10, maxTiles, limits, letGo);
const area = (minX: number, minZ: number, maxX: number, maxZ: number): NavTileSource =>
  ({ minX, minY: 0, minZ, maxX, maxY: 0, maxZ, write: () => {}, same: () => false });

/** Builds everything that waits, and lists the tiles in the order they came. */
function order(tiles: NavTileGrid, demand: NavTileDemand, most = Infinity, wayRings = 0): string[] {
  const out: string[] = [];
  for (let tile = tiles.next(demand, 1, wayRings); tile && out.length < most; tile = tiles.next(demand, 1, wayRings)) {
    out.push(`${tile.x},${tile.z}`);
    tiles.done(tile);
  }
  return out;
}

describe("NavTileGrid", () => {
  it("has the tiles a source reaches into wait, its border and negative places included, each once however many changes came", () => {
    const tiles = grid(), demand = new NavTileDemand();
    tiles.add(area(20, 20, 95, 80));
    expect(tiles.waiting).toBe(2);
    tiles.add(area(-50, 20, 20, 80));
    tiles.add(area(-50, 30, 20, 70));
    expect(order(tiles, demand).sort()).toEqual(["-1,0", "0,0", "1,0"]);
    expect([tiles.waiting, tiles.settled]).toEqual([0, true]);
  });

  it("builds again only what a source that leaves reached into, and forgets a tile with nothing left", () => {
    const tiles = grid(), demand = new NavTileDemand();
    const floor = area(0, 0, 289, 50), crate = area(150, 20, 160, 30), far = area(520, 20, 560, 40);
    for (const source of [floor, crate, far]) tiles.add(source);
    order(tiles, demand);
    tiles.remove(crate);
    // Built before, so its ground is still known.
    expect([tiles.waiting, tiles.unknownNear(150, 50, 100)]).toEqual([1, false]);
    expect(order(tiles, demand)).toEqual(["1,0"]);
    tiles.remove(far);
    expect(order(tiles, demand)).toEqual(["5,0"]);
    expect(tiles.at(5, 0)).toBeUndefined();
  });

  it("gives tiles under agents first, then around them, then on the way of one without a route, then nearest to the player", () => {
    const tiles = grid(), demand = new NavTileDemand();
    tiles.add(area(-10, 20, 1180, 80)); // tiles -1 to 11 in a row
    demand.near.push(250, 50, 850, 50);
    demand.ways.push(850, 50, 1150, 50);
    demand.playerX = 50;
    demand.playerZ = 50;
    expect(order(tiles, demand)).toEqual(["2,0", "8,0", "1,0", "3,0", "7,0", "9,0", "10,0", "11,0", "0,0", "-1,0", "4,0", "5,0", "6,0"]);
  });

  it("sorts again as the player moves into another tile", () => {
    const tiles = grid(), demand = new NavTileDemand();
    tiles.add(area(15, 20, 980, 80));
    const first = tiles.next(demand, 1, 0)!;
    tiles.done(first);
    demand.playerX = 950;
    demand.playerZ = 50;
    expect([first.x, order(tiles, demand)[0]]).toEqual([0, "9,0"]);
  });

  it("says where ground may still appear: near a tile never built, not near one that waits to be built again", () => {
    const tiles = grid(), demand = new NavTileDemand(), floor = area(15, 20, 80, 80);
    tiles.add(floor);
    expect([tiles.unknownNear(150, 50, 40), tiles.unknownNear(150, 50, 60), tiles.unknownNear(50, 50, 0)]).toEqual([false, true, true]);
    order(tiles, demand);
    tiles.remove(floor);
    expect([tiles.waiting, tiles.unknownNear(50, 50, 60)]).toEqual([1, false]);
  });

  it("keeps to its limits, and a limit on a tile's edge takes no tile beyond", () => {
    const tiles = grid(1000, { minX: 100, minZ: 0, maxX: 300, maxZ: 100 });
    tiles.add(area(-500, -500, 500, 500));
    expect(order(tiles, new NavTileDemand()).sort()).toEqual(["1,0", "2,0"]);
  });

  it("has the ground around the player when the level has more than the mesh can hold, whichever source came first", () => {
    const tiles = grid(9), demand = new NavTileDemand();
    demand.playerX = demand.playerZ = 550;
    // The first takes every place, far from the player; the floor under them comes after it.
    tiles.add(area(5020, 20, 5880, 80));
    tiles.add(area(410, 410, 690, 690));
    expect(order(tiles, demand, 30).slice(-9).sort()).toEqual(["4,4", "4,5", "4,6", "5,4", "5,5", "5,6", "6,4", "6,5", "6,6"]);
    expect(tiles.full).toBe(true);
  });

  it("lets go of the farthest tiles for nearer ones as the player moves, of none around an agent, and then rests", () => {
    const gone: string[] = [], tiles = grid(50, null, (tile) => { gone.push(`${tile.x},${tile.z}`); }), demand = new NavTileDemand();
    tiles.add(area(-1e6, 20, 1e6, 80));
    demand.playerX = demand.playerZ = 50;
    order(tiles, demand);
    const held = () => [...Array(400).keys()].map((n) => n - 100).filter((x) => tiles.at(x, 0)?.built);
    expect([held()[0], held().length]).toEqual([-25, 50]);
    demand.near.push(-1950, 50);
    demand.playerX = 20_050;
    order(tiles, demand);
    expect(held().filter((x) => x > 100)).toEqual(Array.from({ length: 47 }, (_, n) => 177 + n));
    expect(held().filter((x) => x < 100)).toEqual([-21, -20, -19, -18].filter((x) => tiles.at(x, 0)));
    expect(held()).toEqual(expect.arrayContaining([-21, -20, -19]));
    expect(gone).toContain("10,0");
    expect(tiles.next(demand, 1, 0)).toBeNull();
    // Gone ground is not known to be none: a walk there waits for it.
    expect(tiles.unknownNear(1050, 50, 0)).toBe(true);
  });

  it("counts a floor of any size in with no more steps than the mesh has tiles, and one that goes as well", () => {
    const tiles = grid(200), demand = new NavTileDemand(), plain = area(-1e6, -1e6, 1e6, 1e6);
    const steps = vi.spyOn(Map.prototype, "get");
    tiles.add(plain);
    const first = order(tiles, demand, 1)[0];
    const counted = steps.mock.calls.length;
    tiles.remove(plain);
    const removed = steps.mock.calls.length - counted;
    steps.mockRestore();
    expect(first).toBe("0,0");
    expect(counted).toBeLessThan(200);
    expect(removed).toBeLessThan(200);
    order(tiles, demand);
    expect([tiles.at(0, 0), tiles.settled]).toEqual([undefined, true]);
  });

  it("keeps the way of an agent far from the player in a full mesh, and then rests", () => {
    const gone: string[] = [], tiles = grid(1200, null, (tile) => { gone.push(`${tile.x},${tile.z}`); }), demand = new NavTileDemand();
    tiles.add(area(-1e5, -1e5, 1e5, 1e5));
    order(tiles, demand);
    // 90 m from the player, who has 17 tiles to each side: a way of 40 tiles with five beside it in each place.
    demand.near.push(9050, 50);
    demand.ways.push(9050, 50, 13_050, 50);
    const built = order(tiles, demand, 5000, 8).length;
    expect(built).toBeLessThan(600);
    // The ends have the corners of each ring.
    for (let x = 90; x <= 130; x++) for (let z = -2; z <= 2; z++) expect(tiles.at(x, z)?.built, `${x}, ${z}`).toBe(true);
    expect([tiles.building, tiles.next(demand, 1, 8)]).toEqual([false, null]);
    // A route that is being walked stays as well, when another agent asks for room.
    demand.clear();
    demand.routes.push(9050, 50, 13_050, 50);
    demand.near.push(-20_050, 50);
    order(tiles, demand, 5000, 8);
    for (let x = 90; x <= 130; x++) expect(tiles.at(x, 0)?.built, `${x}`).toBe(true);
    expect(gone.length).toBeGreaterThan(0);
  });

  it("looks along a built way once, and along few of many, until a tile of the level changes", () => {
    const tiles = grid(10_000), demand = new NavTileDemand(), crate = area(20, 20, 80, 80), plain = Array.from({ length: 30 }, (_, n) => area(-1500, n * 100 + 20, 1480, n * 100 + 80));
    for (const row of plain) tiles.add(row);
    order(tiles, demand);
    // Something far away waits for as long as this looks.
    tiles.add(area(90_020, 90_020, 90_080, 90_080));
    for (let n = 0; n < 100; n++) demand.ways.push(n * 10, 50, n * 10, 2500);
    const visits = vi.spyOn(tiles, "at");
    const look = () => { visits.mockClear(); tiles.next(demand, 1, 8); return visits.mock.calls.length; };
    const first = look();
    for (let n = 0; n < 40; n++) look();
    expect(look()).toBe(0);
    // Four strips of 17 by 41, each square a few times; all hundred would be 750,000.
    expect(first).toBeLessThan(32_000);
    tiles.add(crate);
    expect(tiles.next(demand, 1, 8)).toMatchObject({ x: 0, z: 0 });
  });

  it("is full no longer when what was too much has gone", () => {
    const tiles = grid(100), demand = new NavTileDemand(), plain = area(-1e5, -1e5, 1e5, 1e5);
    tiles.add(area(20, 20, 480, 480));
    tiles.add(plain);
    order(tiles, demand);
    expect([tiles.full, tiles.settled]).toEqual([true, false]);
    tiles.remove(plain);
    order(tiles, demand);
    expect([tiles.full, tiles.settled, tiles.at(4, 4)?.built]).toEqual([false, true, true]);
  });

  it("finds the first tiles of a level far from the player without walking the rings between", () => {
    const tiles = grid(5000), demand = new NavTileDemand();
    tiles.add(area(600_020, 20, 604_980, 4980));
    demand.playerX = demand.playerZ = 50;
    const visits = vi.spyOn(tiles, "at");
    expect(tiles.next(demand, 1, 8)).not.toBeNull();
    expect(visits.mock.calls.length).toBeLessThan(200);
  });
});
