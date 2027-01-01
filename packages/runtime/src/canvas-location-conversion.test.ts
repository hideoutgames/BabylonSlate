import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor, createDefaultScene, createDefaultSceneLayer,
  type SceneLayerCanvasDesign, type SerializedActor, type SerializedSceneLayer,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { ScriptContext } from "./script-context-types";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

type Point = { x: number; y: number; z: number };

/** Runs `ctx.args.run(ctx)` and hands back what it returns. */
const PROBE = {
  assetGuid: "probe", classId: "Probe", parentClassId: "SceneLayerActor", anchors: [],
  source: "export function Run(ctx) { ctx.args.out.push(ctx.args.run(ctx)); }",
  entryPoints: [{ name: "Run", event: "Run", isAsync: false }],
};
const WORLD_PROBE = { ...PROBE, assetGuid: "world-probe", classId: "WorldProbe", parentClassId: "Actor" };

const at = (x: number, y: number, scale: [number, number] = [1, 1], degrees = 0): SerializedActor["transform"] => ({
  position: [x, y, 0], scale: [...scale, 1],
  rotation: [0, 0, Math.sin(degrees * Math.PI / 360), Math.cos(degrees * Math.PI / 360)],
});
const TOP_RIGHT = { anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 };
const TOP_STRETCH = { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 };
const box = (half: number) => [
  { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
  { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: half, y: half, z: half } } } },
];

/** A 1600 × 900 canvas: a wider view draws the corner actor further right and stretches the bar. */
async function play(canvas: Partial<SceneLayerCanvasDesign> = {}) {
  const hud: SerializedSceneLayer = {
    ...createDefaultSceneLayer(), name: "HUD",
    settings: {
      ...createDefaultSceneLayer().settings, physicsEnabled: true,
      canvas: { sizeMode: "custom", customSizePx: { width: 1600, height: 900 }, rootAnchor: "center", scaling: "fitToScreen", ...canvas },
    },
    actors: [
      createActor("corner", "Corner", { classId: "SceneLayerActor", transform: at(600, 300), canvasSlot: TOP_RIGHT, components: box(20) }),
      createActor("held", "Held", { classId: "SceneLayerActor", parentId: "corner", transform: at(10, 0) }),
      createActor("bar", "Bar", { classId: "SceneLayerActor", transform: at(100, 400, [8, 0.4]), canvasSlot: TOP_STRETCH,
        components: [{ id: "panel", classId: "2DPanelComponent", properties: {} },
          { id: "collider", classId: "ColliderComponent", transform: at(25, 0), properties: { shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } } } }] }),
      createActor("turned", "Turned", { classId: "SceneLayerActor", transform: at(-300, -200, [2, 1], 30), canvasSlot: { ...TOP_RIGHT, alignmentX: 0, alignmentY: 0 },
        components: [{ id: "turned-panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("self", "Self", { classId: "Probe" }),
    ],
  };
  const commands: CommandMessage[] = [];
  const scene = createDefaultScene();
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command),
    playScene: { ...scene, actors: [createActor("world", "Crate", { classId: "WorldProbe", transform: at(5, 6) })] } });
  await runtime.loadScripts([PROBE, WORLD_PROBE]);
  runtime.realizePlayWorld();
  const layer = runtime.createSceneLayer("hud", 0)!;
  runtime.start();
  const actor = (id: string) => runtime.getWorld().findActor(id === "world" ? id : `${layer.guid}:${id}`)!;
  const run = <T>(script: (ctx: ScriptContext) => T, from = "self"): T => {
    const out: T[] = [];
    runtime.invokeScriptEvent(from === "world" ? "WorldProbe" : "Probe", "Run", actor(from), { run: script, out });
    expect(out).toHaveLength(1);
    return out[0]!;
  };
  const resize = (width: number, height = 900) => { runtime.applySceneLayerResize(width, height); runtime.tick(); };
  const roundTrips = (id: string) => {
    for (const place of [{ x: 0, y: 0, z: 0 }, { x: 600, y: 300, z: -3 }, { x: -712.5, y: 41.25, z: 2 }]) {
      const [there, back] = run((ctx): [Point, Point] => [
        ctx.drawnToCanvasLocation(actor(id), ctx.canvasToDrawnLocation(actor(id), place)),
        ctx.canvasToDrawnLocation(actor(id), ctx.drawnToCanvasLocation(actor(id), place)),
      ]);
      expectAt(there, place);
      expectAt(back, place);
    }
  };
  return { runtime, layer, actor, run, resize, roundTrips, commands };
}

const expectAt = (actual: Point, expected: Point) => {
  for (const axis of ["x", "y", "z"] as const) expect(actual[axis]).toBeCloseTo(expected[axis], 6);
};

describe("Canvas to Drawn Location and Drawn to Canvas Location", () => {
  it.each([[1600, 600, 671], [3200, 1400, 1432]])("at %i pixels wide, converts an anchored actor's own location to where its body, its child and Get Distance to have it", async (width, drawnX, distance) => {
    const { runtime, actor, run, resize } = await play();
    try {
      resize(width);
      const seen = run((ctx) => {
        const corner = actor("corner"), own = ctx.getActorWorldLocation(corner) as Point, drawn = ctx.canvasToDrawnLocation(corner, own) as Point;
        const trace = (start: Point) => ctx.lineTrace(start, { x: start.x + 1, y: start.y, z: start.z }, undefined, { ignoreSelf: false }).actor;
        return { own, drawn, back: ctx.drawnToCanvasLocation(corner, drawn) as Point, distance: Math.hypot(drawn.x, drawn.y), measured: ctx.actorDistance(ctx.self, corner) as number,
          held: ctx.getActorWorldLocation(actor("held")) as Point, body: ctx.componentTransform(corner.components[0], "world")!.position as Point,
          hit: trace(drawn), hitFromOwn: trace(own) };
      });
      expectAt(seen.own, { x: 600, y: 300, z: 0 });
      expectAt(seen.drawn, { x: drawnX, y: 300, z: 0 });
      expectAt(seen.back, seen.own);
      expectAt(seen.body, seen.drawn);
      expectAt(seen.held, { ...seen.drawn, x: drawnX + 10 });
      expect(Math.round(seen.distance)).toBe(distance);
      expect(seen.measured).toBeCloseTo(seen.distance);
      // The body is where the converted place is, and in the wide view not at the actor's own location.
      expect(seen.hit).toBe(actor("corner"));
      expect(seen.hitFromOwn).toBe(width === 1600 ? actor("corner") : null);
    } finally { runtime.stop(); }
  });

  it("moves a place with an actor whose anchors stretch it or whose Alignment is not its centre, as they move its components", async () => {
    const { runtime, actor, run, resize, roundTrips } = await play();
    try {
      resize(3200);
      // 800 of 1600 pixels at 100 on the canvas, both edges kept from the anchor lines: 2400 of 3200, still at 100. Its
      // collider 25 units along its own axis sits at 300 on the canvas and three times as far from the middle when drawn.
      expect(actor("bar").transform.scale.x).toBeCloseTo(24);
      const collider = run((ctx) => ({ converted: ctx.canvasToDrawnLocation(actor("bar"), { x: 300, y: 400, z: 0 }) as Point, drawn: ctx.componentTransform(actor("bar").components[1], "world")!.position as Point }));
      expectAt(collider.converted, { x: 700, y: 400, z: 0 });
      expectAt(collider.drawn, collider.converted);
      const turned = run((ctx) => ctx.canvasToDrawnLocation(actor("turned"), ctx.getActorWorldLocation(actor("turned"))) as Point);
      expectAt(turned, actor("turned").transform.position);
      expect(turned.x).not.toBeCloseTo(500);
      for (const id of ["bar", "turned"]) roundTrips(id);
    } finally { runtime.stop(); }
  });

  it.each([
    ["a resized window", async () => { const f = await play(); f.resize(1600); f.resize(2400); return f; }, 1000],
    ["a tall window", async () => { const f = await play(); f.resize(900, 1600); return f; }, 600],
    ["a zoomed and moved Layer Camera", async () => {
      const f = await play(); f.resize(3200);
      f.run((ctx) => { ctx.$setVariableOn(f.layer.camera, "zoom", 2); ctx.$setVariableOn(f.layer.camera, "$location", { x: 40, y: 5 }); });
      f.runtime.tick();
      expect(f.layer.camera.state).toMatchObject({ zoom: 2 });
      return f;
    }, 1400],
    ["a canvas at True Pixel Size", async () => { const f = await play({ scaling: "truePixelSize" }); f.resize(1920, 1080); return f; }, null],
    ["a canvas fitted to a larger screen", async () => { const f = await play(); f.resize(3200, 1800); return f; }, 600],
  ] as const)("round-trips and meets the body in %s", async (_name, start, drawnX) => {
    const { runtime, actor, run, roundTrips } = await start();
    try {
      const seen = run((ctx) => {
        const drawn = ctx.canvasToDrawnLocation(actor("corner"), ctx.getActorWorldLocation(actor("corner"))) as Point;
        return { drawn, held: ctx.getActorWorldLocation(actor("held")) as Point, hit: ctx.lineTrace(drawn, { ...drawn, x: drawn.x + 1 }, undefined, { ignoreSelf: false }).actor };
      });
      if (drawnX !== null) expect(seen.drawn.x).toBeCloseTo(drawnX);
      else expect(seen.drawn.x).toBeGreaterThan(650);
      expectAt(seen.held, { ...seen.drawn, x: seen.drawn.x + 10 });
      expect(seen.hit).toBe(actor("corner"));
      for (const id of ["corner", "bar", "turned"]) roundTrips(id);
    } finally { runtime.stop(); }
  });

  it("converts a place the graph has just moved the actor to, and sends it where a drawn place says", async () => {
    const { runtime, actor, run, resize } = await play();
    try {
      resize(3200);
      expectAt(run((ctx) => { ctx.setActorLocation(actor("corner"), { x: 500, y: 100, z: 0 }); return ctx.canvasToDrawnLocation(actor("corner"), { x: 500, y: 100, z: 0 }) as Point; }),
        { x: 1300, y: 100, z: 0 });
      run((ctx) => ctx.setActorLocation(actor("corner"), ctx.drawnToCanvasLocation(actor("corner"), { x: 0, y: 0, z: 0 })));
      runtime.tick();
      expectAt(actor("corner").transform.position, { x: 0, y: 0, z: 0 });
    } finally { runtime.stop(); }
  });

  it("shifts twice an own location a hit or overlap event reads as physics moves the actor, as that is where it is drawn already; Event Tick reads the canvas place", async () => {
    const seen: Array<{ event: string; own: number; converted: number; collider: number }> = [];
    const read = (event: string, ctx: ScriptContext) => {
      const self = ctx.self as Actor;
      const collider = ctx.componentTransform(self.components[1], "world")!.position.x, own = ctx.getActorWorldLocation(self);
      seen.push({ event, own: Math.round(own.x), converted: Math.round(ctx.canvasToDrawnLocation(self, own).x), collider: Math.round(collider) });
    };
    const faller = {
      assetGuid: "faller", classId: "Faller", parentClassId: "SceneLayerActor", anchors: [],
      source: ["onTick", "onHit", "onBeginOverlap"].map((event) => `export function ${event}(ctx) { ctx.$getVariable("$read")("${event}", ctx); }`).join("\n"),
      entryPoints: [
        { name: "onTick", event: "onTick", isAsync: false },
        { name: "onHit", event: "onHit", isAsync: false, componentId: "collider" },
        { name: "onBeginOverlap", event: "onBeginOverlap", isAsync: false, componentId: "collider" },
      ],
    };
    const part = (motionType: string, isTrigger = false) => [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType, mass: 1, gravityScale: 1 } },
      { id: "collider", classId: "ColliderComponent", properties: { isTrigger, shape: { kind: "box", halfExtents: { x: 20, y: 20, z: 20 } } } },
    ];
    const settings = createDefaultSceneLayer().settings;
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(), name: "HUD",
      settings: { ...settings, physicsEnabled: true, canvas: { ...settings.canvas, sizeMode: "custom", customSizePx: { width: 1600, height: 900 } } },
      actors: [
        createActor("faller", "Faller", { classId: "Faller", transform: at(600, 300), canvasSlot: TOP_RIGHT, components: part("dynamic") }),
        createActor("zone", "Zone", { classId: "SceneLayerActor", transform: at(600, 250), canvasSlot: TOP_RIGHT, components: part("static", true) }),
        createActor("floor", "Floor", { classId: "SceneLayerActor", transform: at(600, 200), canvasSlot: TOP_RIGHT, components: part("static") }),
      ],
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud } });
    try {
      await runtime.loadScripts([faller]);
      runtime.realizePlayWorld();
      runtime.applySceneLayerResize(3200, 900);
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.getWorld().findActor(`${layer.guid}:faller`)!.setVariable("$read", read);
      runtime.start();
      for (let tick = 0; tick < 40; tick++) runtime.tick();
      for (const event of ["onBeginOverlap", "onHit"]) {
        expect(seen.find((entry) => entry.event === event)).toEqual({ event, own: 1400, converted: 2200, collider: 1400 });
      }
      const ticks = seen.filter((entry) => entry.event === "onTick");
      expect(ticks).toHaveLength(40);
      for (const entry of ticks) expect(entry).toEqual({ event: "onTick", own: 600, converted: 1400, collider: 1400 });
    } finally { runtime.stop(); }
  });

  it("returns the place for a child actor, silently, and for an actor in no Scene Layer, with one warning", async () => {
    const { runtime, actor, run, resize, commands } = await play();
    try {
      resize(3200);
      const place = { x: 12, y: 34, z: 5 };
      const warnings = () => commands.filter((command) => command.type === "log" && command.severity === "warning").map((command) => (command as { message: string }).message);
      expect(run((ctx) => [ctx.canvasToDrawnLocation(actor("held"), place), ctx.drawnToCanvasLocation(actor("held"), place)])).toEqual([place, place]);
      expect(warnings()).toEqual([]);
      for (let time = 0; time < 3; time++) expect(run((ctx) => ctx.canvasToDrawnLocation(ctx.self, place), "world")).toEqual(place);
      expect(warnings()).toEqual(['Canvas to Drawn Location returns the location unchanged for "Crate": it is not an actor in a Scene Layer.']);
    } finally { runtime.stop(); }
  });

  it("runs from a graph's nodes, on the actor running it when Target is unwired", async () => {
    const registry = createDefaultNodeRegistry();
    const own = (name: string) => ({ variableName: name, typeId: "vec3", implicitSelf: true });
    const compiled = compileClassScript({
      registry, classId: "Probe", parentClassId: "SceneLayerActor",
      variables: ["Drawn", "Canvas"].map((name) => ({ name, type: "vec3" as const, defaultValue: { x: 0, y: 0, z: 0 } })),
      graph: {
        id: "event-graph", kind: "event",
        nodes: [
          graphNode(registry, "read", "flow.event.custom", { name: "Read" }),
          graphNode(registry, "location", "transform.getWorldLocation"),
          graphNode(registry, "drawn", "scene-layer.canvasToDrawnLocation"),
          graphNode(registry, "canvas", "scene-layer.drawnToCanvasLocation"),
          graphNode(registry, "setDrawn", "variables.set", own("Drawn")),
          graphNode(registry, "setCanvas", "variables.set", own("Canvas")),
        ],
        edges: [
          wire("read", "execOut", "setDrawn", "execIn"), wire("setDrawn", "execOut", "setCanvas", "execIn"),
          wire("location", "out", "drawn", "location"), wire("drawn", "out", "setDrawn", "value"),
          wire("drawn", "out", "canvas", "location"), wire("canvas", "out", "setCanvas", "value"),
        ],
      },
    });
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(), name: "HUD",
      settings: { ...createDefaultSceneLayer().settings, canvas: { sizeMode: "custom", customSizePx: { width: 1600, height: 900 }, rootAnchor: "center", scaling: "fitToScreen" } },
      actors: [createActor("corner", "Corner", { classId: "Probe", transform: at(600, 300), canvasSlot: TOP_RIGHT })],
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud } });
    try {
      await runtime.loadScripts([compiled]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start();
      runtime.applySceneLayerResize(3200, 900);
      runtime.tick();
      const corner = runtime.getWorld().findActor(`${layer.guid}:corner`)!;
      runtime.invokeScriptEvent("Probe", "Read", corner);
      expectAt(corner.getVariable("$Drawn") as Point, { x: 1400, y: 300, z: 0 });
      expectAt(corner.getVariable("$Canvas") as Point, { x: 600, y: 300, z: 0 });
    } finally { runtime.stop(); }
  });
});
