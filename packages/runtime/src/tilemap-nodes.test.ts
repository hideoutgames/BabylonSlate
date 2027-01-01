import { describe, expect, it, vi } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type TilemapPayload } from "@haptic/assets";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire, type GraphScenario } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** 16 px tiles at 16 px per unit (one unit per cell); tile 1 is a full solid box. */
const tileset = normalizeTilesetPayload({
  tileWidth: 16,
  tileHeight: 16,
  tiles: [{ id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }],
});

/** A 64 × 64 map whose Ground layer holds tile 1 at cells (0..3, 0). */
function groundMap(): TilemapPayload {
  let map: TilemapPayload = { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tileset-1", firstGid: 1, tileCount: 1 }], tileWidth: 16, tileHeight: 16 };
  for (let x = 0; x < 4; x++) map = setTile(map, "layer-1", x, 0, 1);
  return map;
}

const tilemapActor = (id: string, x: number, classId = "Probe"): SerializedActor => createActor(id, id, {
  classId,
  transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [{ id: `${id}-tiles`, classId: "TilemapComponent", properties: { assetGuid: "map-1" } }],
});

/** Begin Play runs `steps` in order, each followed by a Print of `[nodeId, pinId]` outputs listed after it. */
function beginPlay(steps: Array<GraphNode | [string, string]>, sources: GraphNode[], wires: GraphEdge[] = []): LogicGraph {
  const nodes: GraphNode[] = [graphNode(registry, "begin", "flow.event.beginPlay"), ...sources];
  const edges: GraphEdge[] = [...wires];
  let previous = "begin";
  steps.forEach((step, index) => {
    const node = Array.isArray(step) ? graphNode(registry, `print${index}`, "debug.print") : step;
    nodes.push(node);
    edges.push(wire(previous, "execOut", node.id, "execIn"));
    if (Array.isArray(step)) edges.push(wire(step[0], step[1], node.id, "value"));
    previous = node.id;
  });
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function play(logic: LogicGraph, map = groundMap(), tiles = tileset): Promise<GraphScenario> {
  return startGraphScenario({
    scripts: [
      compileClassScript({ registry, classId: "Probe", graph: logic }),
      compileClassScript({ registry, classId: "Other", graph: { id: "event-graph", kind: "event", nodes: [], edges: [] } }),
      compileClassScript({ registry, classId: "Plain", graph: { id: "event-graph", kind: "event", nodes: [], edges: [] } }),
    ],
    actors: [tilemapActor("probe", 100), tilemapActor("other", -100, "Other"), createActor("plain", "plain", { classId: "Plain" })],
    runtime: { physicsWorld: "2d", pixelsPerUnit: 16, tilemaps: { "map-1": map }, tilesets: { "tileset-1": tiles } },
  });
}

const printed = (scenario: GraphScenario) => scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
/** The cells of each `setTilemapCells`, in order. */
const sentCells = (scenario: GraphScenario) => scenario.commands.flatMap((command) => command.type === "setTilemapCells" ? [command.writes] : []);
const self = () => graphNode(registry, "self", "actor.getSelf");
const targets = (...ids: string[]) => ids.map((id) => wire("self", "out", id, "target"));

describe("World to Tile and Tile to World", () => {
  it("convert between world locations and cells through the actor's transform, out of bounds included", async () => {
    const scenario = await play(beginPlay([["inside", "x"], ["inside", "y"], ["inside", "inBounds"], ["outside", "x"], ["outside", "inBounds"], ["centre", "location"], ["centre", "inBounds"]], [
      self(),
      graphNode(registry, "inside", "tilemap.worldToTile", { "default:location": { x: 102.5, y: 0.5, z: 0 } }),
      graphNode(registry, "outside", "tilemap.worldToTile", { "default:location": { x: 99, y: 0, z: 0 } }),
      graphNode(registry, "centre", "tilemap.tileToWorld", { "default:x": 2, "default:y": 0 }),
    ], targets("inside", "outside", "centre")));
    scenario.stop();
    expect(printed(scenario)).toEqual(["2", "0", "true", "-1", "false", "{x: 102.5, y: 0.5, z: 0}", "true"]);
  });
});

describe("Get Tile, Set Tile and Clear Tile", () => {
  it("read and write the actor's own cells only, rebuild its collision and send the cells to the renderer", async () => {
    const scenario = await play(beginPlay([
      ["solid", "tileset"], ["solid", "tileId"], ["solid", "hasTile"], ["empty", "hasTile"],
      graphNode(registry, "clear", "tilemap.clearTile", { "default:x": 1, "default:y": 0 }),
      ["clear", "success"], ["solid", "hasTile"],
      graphNode(registry, "place", "tilemap.setTile", { "default:x": 1, "default:y": 2, "default:tileset": "tileset-1", "default:tileId": 1 }),
      ["place", "success"],
      graphNode(registry, "outside", "tilemap.setTile", { "default:x": 64, "default:y": 0, "default:tileset": "tileset-1" }),
      ["outside", "success"],
      ["othersSolid", "hasTile"],
    ], [
      self(),
      graphNode(registry, "solid", "tilemap.getTile", { "default:layer": "Ground", "default:x": 1, "default:y": 0 }),
      graphNode(registry, "empty", "tilemap.getTile", { "default:x": 1, "default:y": 1 }),
      graphNode(registry, "others", "actor.getOfClass", { "default:classId": "Other" }),
      graphNode(registry, "othersSolid", "tilemap.getTile", { "default:x": 1, "default:y": 0 }),
    ], [...targets("solid", "empty", "clear", "place", "outside"), wire("others", "out", "othersSolid", "target")]));
    const chains = () => scenario.runtime.getPhysicsSync()!.getBackend().listDebugColliders()
      .filter((collider) => collider.id.startsWith("tilemap:probe:")).length;
    await scenario.tick(1);
    // (0, 0), (2..3, 0) and (1, 2): the cleared cell splits the row in two, and the new tile stands alone.
    expect(chains()).toBe(3);
    expect(scenario.runtime.getPhysicsSync()!.getBackend().listDebugColliders()
      .filter((collider) => collider.id.startsWith("tilemap:other:"))).toHaveLength(1);
    scenario.stop();
    expect(printed(scenario)).toEqual(["tileset-1", "1", "true", "false", "true", "false", "true", "false", "true"]);
    expect(sentCells(scenario)).toEqual([[{ layerId: "layer-1", x: 1, y: 0, gid: 0 }, { layerId: "layer-1", x: 1, y: 2, gid: 1 }]]);
  });

  it("places a tile the Tileset gained since the map was last edited, and still refuses one it does not have", async () => {
    // The map was saved when the sheet held one tile; it holds two now.
    const scenario = await play(beginPlay([
      graphNode(registry, "place", "tilemap.setTile", { "default:x": 0, "default:y": 2, "default:tileset": "tileset-1", "default:tileId": 2 }),
      ["place", "success"], ["placed", "tileId"],
      graphNode(registry, "past", "tilemap.setTile", { "default:x": 0, "default:y": 3, "default:tileset": "tileset-1", "default:tileId": 3 }),
      ["past", "success"],
    ], [self(), graphNode(registry, "placed", "tilemap.getTile", { "default:x": 0, "default:y": 2 })], targets("place", "past", "placed")),
    groundMap(), { ...tileset, atlasWidth: 32 });
    await scenario.tick(1);
    scenario.stop();
    expect(printed(scenario)).toEqual(["true", "2", "false"]);
  });

  it("send the cells a loop writes together, in a tick and after a Delay", async () => {
    const loop = (id: string, y: number): GraphNode[] => [
      graphNode(registry, id, "flow.forLoop", { "default:firstIndex": 0, "default:lastIndex": 2 }),
      graphNode(registry, `${id}Set`, "tilemap.setTile", { "default:y": y, "default:tileset": "tileset-1", "default:tileId": 1 }),
    ];
    const body = (id: string) => [wire(id, "loopBody", `${id}Set`, "execIn"), wire(id, "index", `${id}Set`, "x"), wire("self", "out", `${id}Set`, "target")];
    const scenario = await play({ id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "begin", "flow.event.beginPlay"), self(), ...loop("now", 4), graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }), ...loop("later", 6)],
      edges: [wire("begin", "execOut", "now", "execIn"), ...body("now"), wire("now", "completed", "wait", "execIn"), wire("wait", "execOut", "later", "execIn"), ...body("later")] });
    await scenario.tick(10);
    const row = (y: number) => [0, 1, 2].map((x) => ({ layerId: "layer-1", x, y, gid: 1 }));
    expect(sentCells(scenario)).toEqual([row(4), row(6)]);
    // The painted row and the two written ones, each one chain.
    expect(scenario.runtime.getPhysicsSync()!.getBackend().listDebugColliders().filter((collider) => collider.id.startsWith("tilemap:probe:"))).toHaveLength(3);
    scenario.stop();
  });

  /** Begin Play waits, then a For Loop writes tile 1 into cells (`first`..`last`, `y`). */
  const writeLater = (first: number, last: number, y: number): LogicGraph => ({ id: "event-graph", kind: "event",
    nodes: [
      graphNode(registry, "begin", "flow.event.beginPlay"), self(), graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }),
      graphNode(registry, "loop", "flow.forLoop", { "default:firstIndex": first, "default:lastIndex": last }),
      graphNode(registry, "set", "tilemap.setTile", { "default:y": y, "default:tileset": "tileset-1", "default:tileId": 1 }),
    ],
    edges: [wire("begin", "execOut", "wait", "execIn"), wire("wait", "execOut", "loop", "execIn"), wire("loop", "loopBody", "set", "execIn"),
      wire("loop", "index", "set", "x"), wire("self", "out", "set", "target")] });

  it("send the physics world only the outline a write changed and the inside of its chunk", async () => {
    // Three lone blocks after the row, in three chunks; the new tile stands between the first two.
    let map = groundMap();
    for (const x of [10, 40, 60]) map = setTile(map, "layer-1", x, 0, 1);
    const scenario = await play(writeLater(20, 20, 0), map);
    const backend = scenario.runtime.getPhysicsSync()!.getBackend();
    const ids = () => backend.listDebugColliders().map((collider) => collider.id).filter((id) => id.startsWith("tilemap:probe:"));
    await scenario.tick(1);
    const authored = ids();
    expect(authored).toHaveLength(4);
    const changes = vi.spyOn(backend, "applyColliderChanges");
    await scenario.tick(10);
    // The new block's outline, and the inside of the first chunk, which holds it: the other chunks' insides stay.
    expect(changes.mock.calls.map(([, change]) => [change.upsert.map(({ id, shape }) => [shape.kind, id.split(":").slice(4).join(":")]), change.remove.length]))
      .toEqual([[[["chain", "4"], ["inside", "inside:0:0"]], 0]]);
    expect(ids()).toEqual(expect.arrayContaining(authored));
    expect(new Set(ids()).size).toBe(5);
    scenario.stop();
  });

  it("look up only the chunk they write once the layer is indexed, however many cells a loop writes", async () => {
    const reads = async (cells: number) => {
      let map = groundMap();
      for (let cx = 0; cx < 2; cx++) for (let cy = 0; cy < 2; cy++) map = setTile(map, "layer-1", cx * 32, cy * 32 + 9, 1);
      let count = 0;
      for (const chunk of map.layers[0]!.chunks) {
        const cx = chunk.cx;
        Object.defineProperty(chunk, "cx", { enumerable: true, get: () => { count++; return cx; } });
      }
      const scenario = await play(writeLater(1, cells, 9), map);
      await scenario.tick(1);
      count = 0;
      await scenario.tick(10);
      scenario.stop();
      expect(sentCells(scenario).flat()).toHaveLength(cells);
      return count;
    };
    expect(await reads(20)).toBe(await reads(1));
  });

  it("report a Tileset the map does not use, a layer it does not have and an actor without a Tilemap", async () => {
    const scenario = await play(beginPlay([
      graphNode(registry, "foreign", "tilemap.setTile", { "default:x": 0, "default:y": 0, "default:tileset": "tileset-2" }),
      ["foreign", "success"], ["missingLayer", "hasTile"], ["noTilemap", "hasTile"],
    ], [
      self(),
      graphNode(registry, "missingLayer", "tilemap.getTile", { "default:layer": "Sky" }),
      graphNode(registry, "plain", "actor.getOfClass", { "default:classId": "Plain" }),
      graphNode(registry, "noTilemap", "tilemap.getTile"),
    ], [...targets("foreign", "missingLayer"), wire("plain", "out", "noTilemap", "target")]));
    scenario.stop();
    expect(printed(scenario)).toEqual(["false", "false", "false"]);
    expect(scenario.diagnostics().map((diagnostic) => diagnostic.message)).toEqual([
      'Set Tile has no effect on "probe": its Tilemap does not use that Tileset.',
      'Get Tile has no effect on "probe": its Tilemap has no layer named "Sky".',
      'Get Tile has no effect on "plain": it has no Tilemap component.',
    ]);
  });
});
