import { describe, expect, it } from "vitest";
import { NavTileDemand, NavTileGrid } from "./tile-grid";
import type { NavTileSource } from "./tile-input";

/** Tiles of 100 with a border of 10; a source covers the given rectangle. */
const grid = (maxTiles = 1000, limits: ConstructorParameters<typeof NavTileGrid>[3] = null) => new NavTileGrid(100, 10, maxTiles, limits);
const area = (minX: number, minZ: number, maxX: number, maxZ: number): NavTileSource =>
  ({ minX, minY: 0, minZ, maxX, maxY: 0, maxZ, write: () => {} });

/** Builds everything that waits, and lists the tiles in the order they came. */
function order(tiles: NavTileGrid, demand: NavTileDemand, rings = 1): string[] {
  const out: string[] = [];
  for (let tile = tiles.next(demand, rings); tile; tile = tiles.next(demand, rings)) {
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
    expect([tiles.waiting, tiles.unbuilt]).toEqual([0, 0]);
  });

  it("builds again only what a source that leaves reached into, and forgets a tile with nothing left", () => {
    const tiles = grid(), demand = new NavTileDemand();
    const floor = area(0, 0, 289, 50), crate = area(150, 20, 160, 30), far = area(520, 20, 560, 40);
    for (const source of [floor, crate, far]) tiles.add(source);
    order(tiles, demand);
    tiles.remove(crate);
    // Built before, so its ground is still known.
    expect([tiles.waiting, tiles.unbuilt]).toEqual([1, 0]);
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
    const first = tiles.next(demand, 1)!;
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

  it("holds as many tiles as it may, the nearest to the player, and still takes sources for the ones it has", () => {
    const tiles = grid(9), demand = new NavTileDemand();
    tiles.add(area(-1e5, -1e5, 1e5, 1e5), 550, 550);
    expect([tiles.waiting, tiles.overflowed]).toEqual([9, true]);
    tiles.add(area(-1e5, -1e5, 1e5, 1e5), 550, 550);
    expect([tiles.at(5, 5)?.sources.length, tiles.at(7, 5)]).toEqual([2, undefined]);
    expect(order(tiles, demand).sort()).toEqual(["4,4", "4,5", "4,6", "5,4", "5,5", "5,6", "6,4", "6,5", "6,6"]);
  });
});
