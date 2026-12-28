import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor, type SerializedComponent, type SerializedSceneLayer } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { ScriptContext } from "./script-context-types";

const TOP_RIGHT = { anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 };
const BACKENDS = ["software", "rapier"] as const;
type Backend = (typeof BACKENDS)[number];

const at = (x: number, y: number, degrees = 0): SerializedActor["transform"] =>
  ({ position: [x, y, 0], rotation: [0, 0, Math.sin(degrees * Math.PI / 360), Math.cos(degrees * Math.PI / 360)], scale: [1, 1, 1] });
const body = (motionType: string, properties: Record<string, unknown> = {}): SerializedComponent[] => [
  { id: "body", classId: "RigidBodyComponent", properties: { motionType, mass: 1, linearDamping: 0, angularDamping: 0, ...properties } },
  { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 20, y: 20 } } } },
] as SerializedComponent[];
const box = (id: string, x: number, y: number, components: SerializedComponent[], options: Partial<SerializedActor> = {}) =>
  createActor(id, id, { classId: "Box", canvasSlot: TOP_RIGHT, transform: at(x, y), components, ...options });

/** A 1600 × 900 canvas played live at 1600 × 900: a 3200 wide view draws what is anchored to its right edge 800 pixels further right. */
async function play(actors: SerializedActor[], { backend = "software" as Backend, gravity = [0, 0, 0] as [number, number, number] } = {}) {
  const base = createDefaultSceneLayer();
  const hud: SerializedSceneLayer = {
    ...base, name: "HUD", actors,
    settings: { ...base.settings, gravity, physicsEnabled: true, canvas: { sizeMode: "custom", customSizePx: { width: 1600, height: 900 }, rootAnchor: "center", scaling: "fitToScreen" } },
  };
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: backend === "software", playScene: createDefaultScene(), sceneLayerLibrary: { hud } });
  await runtime.loadScripts([{
    assetGuid: "box", classId: "Box", parentClassId: "SceneLayerActor", anchors: [],
    source: "export function Run(ctx) { ctx.args.run(ctx); }", entryPoints: [{ name: "Run", event: "Run", isAsync: false }],
  }]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  const layer = runtime.createSceneLayer("hud", 0)!;
  runtime.applySceneLayerResize(1600, 900);
  runtime.start();
  const actor = (id: string): Actor => runtime.getWorld().findActor(`${layer.guid}:${id}`)!;
  const physics = () => (runtime as unknown as { physics: RuntimePhysicsWorlds }).physics.layer(layer.guid)!;
  const bodyOf = (id: string) => physics().getBackend().getBodyTransform(`body:${actor(id).guid}`)!.position;
  return {
    runtime, actor, bodyOf,
    resize: (width: number, height = 900) => runtime.applySceneLayerResize(width, height),
    velocity: (id: string) => { const { linear, angular } = physics().actorBodyVelocity(actor(id).guid)!; return { x: linear.x, y: linear.y, spin: angular.z }; },
    drive: (id: string, linear: { x: number; y: number; z: number }, spin = 0) => {
      physics().setActorLinearVelocity(actor(id).guid, linear);
      physics().setActorAngularVelocity(actor(id).guid, { x: 0, y: 0, z: spin });
    },
    run: (id: string, script: (ctx: ScriptContext) => void) => runtime.invokeScriptEvent("Box", "Run", actor(id), { run: script }),
    /** Where the actor is drawn, its place on the canvas and where its body is. */
    where: (id: string) => ({ drawn: round(actor(id).transform.position), canvas: round(actor(id).scriptTransform.position), body: round(bodyOf(id)) }),
  };
}
const round = ({ x, y }: { x: number; y: number }) => [x, y].map((value) => Math.round(value * 100) / 100 + 0);

describe("a layout that moves actors with bodies", () => {
  it.each(BACKENDS)("with %s physics, a resize takes an anchored dynamic body with its actor", async (backend) => {
    const f = await play([box("corner", 600, 300, body("dynamic"))], { backend });
    try {
      f.runtime.tick();
      f.resize(3200);
      for (let tick = 1; tick <= 40; tick++) {
        f.runtime.tick();
        if (tick === 1 || tick === 40) expect(f.where("corner")).toEqual({ drawn: [1400, 300], canvas: [600, 300], body: [1400, 300] });
      }
      f.resize(1600);
      f.runtime.tick();
      expect(f.where("corner")).toEqual({ drawn: [600, 300], canvas: [600, 300], body: [600, 300] });
    } finally { f.runtime.stop(); }
  });

  it.each(BACKENDS.flatMap((backend) => (["dynamic", "kinematic", "static"] as const).map((motion) => [backend, motion] as const)))(
    "with %s physics, a %s body is where its actor is drawn as soon as the view changes, and is given no velocity", async (backend, motion) => {
      const f = await play([box("corner", 600, 300, body(motion))], { backend });
      try {
        f.runtime.tick(); f.runtime.tick();
        f.resize(3200);
        expect(f.where("corner")).toEqual({ drawn: [1400, 300], canvas: [600, 300], body: [1400, 300] });
        for (let tick = 0; tick < 3; tick++) {
          f.runtime.tick();
          expect(f.where("corner")).toEqual({ drawn: [1400, 300], canvas: [600, 300], body: [1400, 300] });
          expect(f.velocity("corner")).toEqual({ x: 0, y: 0, spin: 0 });
        }
      } finally { f.runtime.stop(); }
    });

  it.each(BACKENDS)("with %s physics, a moving, spinning body keeps its velocity through a resize every tick for 10 ticks", async (backend) => {
    const f = await play([box("corner", 600, 300, body("dynamic")), box("free", -200, 300, body("dynamic"), { canvasSlot: undefined })], { backend });
    try {
      f.runtime.tick();
      for (const id of ["corner", "free"]) f.drive(id, { x: -120, y: 60, z: 0 }, 1);
      for (let step = 1; step <= 10; step++) {
        const width = 1600 + 160 * step;
        f.resize(width);
        f.runtime.tick();
        const corner = f.actor("corner"), free = f.actor("free");
        // The free one is drawn at its canvas place at every width: both move over the canvas alike.
        expect(corner.scriptTransform.position.x - free.scriptTransform.position.x).toBeCloseTo(800, 2);
        expect(corner.transform.position.x).toBeCloseTo(free.transform.position.x + 800 + (width - 1600) / 2, 2);
        expect(f.bodyOf("corner").x).toBeCloseTo(corner.transform.position.x, 2);
        const { x, y, spin } = f.velocity("corner");
        expect([x, y, spin]).toEqual([expect.closeTo(-120, 3), expect.closeTo(60, 3), expect.closeTo(1, 4)]);
      }
      expect(f.actor("corner").scriptTransform.position.x).toBeCloseTo(600 - 120 * 10 / 60, 2);
    } finally { f.runtime.stop(); }
  });

  it("a body asleep stays where its actor is drawn", async () => {
    const f = await play([box("floor", 600, 200, body("static")), box("corner", 600, 240, body("dynamic"))], { backend: "rapier", gravity: [0, -981, 0] });
    try {
      for (let tick = 0; tick < 300; tick++) f.runtime.tick();
      const rest = f.where("corner");
      f.resize(3200);
      for (let tick = 0; tick < 60; tick++) {
        f.runtime.tick();
        const now = f.where("corner");
        expect(now.drawn[0]).toBeCloseTo(rest.drawn[0]! + 800, 1);
        expect(now.canvas[0]).toBeCloseTo(600, 1);
        expect(now.drawn[1]).toBeCloseTo(rest.drawn[1]!, 1);
        expect(now.body).toEqual(now.drawn);
      }
    } finally { f.runtime.stop(); }
  });

  it.each(BACKENDS.flatMap((backend) => (["dynamic", "kinematic", "static"] as const).map((motion) => [backend, motion] as const)))(
    "with %s physics, a %s body under an anchored parent goes with it", async (backend, motion) => {
      const f = await play([box("group", 600, 300, []), box("held", 50, -30, body(motion), { parentId: "group", canvasSlot: undefined })], { backend });
      try {
        f.runtime.tick(); f.runtime.tick();
        f.resize(3200);
        for (let tick = 0; tick < 3; tick++) {
          expect(round(f.bodyOf("held"))).toEqual([1450, 270]);
          expect(round(f.actor("held").transform.position)).toEqual([50, -30]);
          expect(f.velocity("held")).toEqual({ x: 0, y: 0, spin: 0 });
          f.runtime.tick();
        }
        expect(round(f.actor("group").transform.position)).toEqual([1400, 300]);
      } finally { f.runtime.stop(); }
    });

  it("two anchored bodies joined by a constraint keep the joint's error and their velocities", async () => {
    const joint = { id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "b", anchorA: { x: 50, y: 0, z: 0 }, anchorB: { x: -50, y: 0, z: 0 } } } as SerializedComponent;
    const f = await play([box("a", 500, 300, [...body("dynamic"), joint]), box("b", 600, 300, body("dynamic"))], { backend: "rapier" });
    const still = await play([box("a", 500, 300, [...body("dynamic"), joint]), box("b", 600, 300, body("dynamic"))], { backend: "rapier" });
    try {
      const pair = (g: typeof f) => {
        const a = g.bodyOf("a"), b = g.bodyOf("b"), va = g.velocity("a"), vb = g.velocity("b");
        return [b.x - a.x, b.y - a.y, Math.hypot(b.x - a.x, b.y - a.y), va.x, va.y, va.spin, vb.x, vb.y, vb.spin];
      };
      for (const g of [f, still]) {
        g.runtime.tick();
        g.drive("a", { x: 0, y: 40, z: 0 });
        g.drive("b", { x: 0, y: -40, z: 0 });
        for (let tick = 0; tick < 5; tick++) g.runtime.tick();
      }
      const before = pair(f);
      f.resize(3200);
      pair(f).forEach((value, index) => expect(value).toBeCloseTo(before[index]!, 3));
      // From there on as the same pair that no resize moved.
      for (let tick = 0; tick < 20; tick++) {
        f.runtime.tick(); still.runtime.tick();
        const expected = pair(still);
        pair(f).forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThan(0.05));
      }
      expect(f.bodyOf("a").x - still.bodyOf("a").x).toBeCloseTo(800, 1);
    } finally { f.runtime.stop(); still.runtime.stop(); }
  });

  it("a blended pose moves whole: no frame draws the body between its old place and its new one, or stops its blend", async () => {
    const f = await play([box("corner", 600, 300, body("dynamic"))], { backend: "rapier" });
    try {
      f.runtime.tick();
      f.drive("corner", { x: 0, y: 120, z: 0 });
      const drawn = () => f.actor("corner").transform.position;
      for (let frame = 0; frame < 30; frame++) f.runtime.frame(1 / 144);
      let y = drawn().y;
      const advance = () => { const from = y; y = drawn().y; return y - from; };
      for (let frame = 0; frame < 12; frame++) {
        if (frame === 5) { f.resize(3200); expect(drawn().x).toBe(1400); expect(drawn().y).toBeCloseTo(y, 9); }
        f.runtime.frame(1 / 144);
        expect(drawn().x).toBeCloseTo(frame < 5 ? 600 : 1400, 3);
        expect(f.actor("corner").scriptTransform.position.x).toBeCloseTo(600, 3);
        expect(advance()).toBeCloseTo(120 / 144, 2);
      }
    } finally { f.runtime.stop(); }
  });

  it.each(BACKENDS)("with %s physics, a script's canvas place, anchors and Alignment take the body to where they draw the actor, for a trace at once and for the step", async (backend) => {
    const f = await play([box("corner", 600, 300, body("dynamic"))], { backend });
    try {
      f.resize(3200);
      f.runtime.tick();
      let hit: unknown;
      f.run("corner", (ctx) => {
        ctx.setActorLocation(ctx.self, { x: 500, y: 100, z: 0 });
        hit = ctx.lineTrace({ x: 1300, y: 200, z: 0 }, { x: 1300, y: 0, z: 0 }, undefined, { ignoreSelf: false }).actor;
      });
      expect(hit).toBe(f.actor("corner"));
      f.runtime.tick();
      expect(f.where("corner")).toEqual({ drawn: [1300, 100], canvas: [500, 100], body: [1300, 100] });
      // Without a trace, the step itself takes it from there.
      f.run("corner", (ctx) => { ctx.setActorLocation(ctx.self, { x: 400, y: 100, z: 0 }); });
      f.runtime.tick(); f.runtime.tick();
      expect(f.where("corner")).toEqual({ drawn: [1200, 100], canvas: [400, 100], body: [1200, 100] });
      f.run("corner", (ctx) => { ctx.setLayoutBlock(ctx.self, "canvas", { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 } }); });
      f.runtime.tick(); f.runtime.tick();
      expect(f.where("corner")).toEqual({ drawn: [-400, 100], canvas: [400, 100], body: [-400, 100] });
    } finally { f.runtime.stop(); }
  });

  it("a spinning body stays about its own centre whatever its actor's Alignment", async () => {
    const panel = { id: "panel", classId: "2DPanelComponent", properties: {} } as SerializedComponent;
    const f = await play([box("corner", 600, 300, [...body("dynamic"), panel], { canvasSlot: { ...TOP_RIGHT, alignmentX: 0, alignmentY: 0 } })], { backend: "rapier" });
    try {
      f.resize(3200);
      f.runtime.tick();
      f.drive("corner", { x: 0, y: 0, z: 0 }, 2);
      const start = round(f.bodyOf("corner"));
      for (let tick = 0; tick < 60; tick++) {
        f.runtime.tick();
        expect(f.bodyOf("corner").x).toBeCloseTo(start[0]!, 1);
        expect(f.bodyOf("corner").y).toBeCloseTo(start[1]!, 1);
        expect(round(f.actor("corner").transform.position)).toEqual(round(f.bodyOf("corner")));
      }
      expect(f.velocity("corner").spin).toBeCloseTo(2, 3);
    } finally { f.runtime.stop(); }
  });

  it("Move Character moves an anchored actor by what it is told, where it is drawn", async () => {
    const f = await play([box("corner", 600, 300, body("kinematic"))], { backend: "rapier" });
    try {
      f.resize(3200);
      f.runtime.tick();
      for (let step = 1; step <= 3; step++) {
        f.run("corner", (ctx) => { ctx.moveCharacter(ctx.self, { x: -10, y: 0, z: 0 }); });
        f.runtime.tick();
        expect(f.where("corner")).toEqual({ drawn: [1400 - 10 * step, 300], canvas: [600 - 10 * step, 300], body: [1400 - 10 * step, 300] });
      }
    } finally { f.runtime.stop(); }
  });
});
