import { createActor, createDefaultScene, type SerializedActor, type SerializedComponent, type SerializedGraph } from "../packages/core/src/index";
import { onEvent, type TestGame } from "./four-hosts";

export type Kind = "3d" | "2d";
const STEPS = 420;
const guid = (n: number) => `60000000-0000-4000-8000-00000000000${n}`;

/** Several events of one Class, each with its script; those of its Collider come from the one that `of`, its actor, has. */
function onEvents(scripts: Record<string, string>, of?: SerializedActor): SerializedGraph {
  const collider = of?.components.find((component) => component.classId === "ColliderComponent");
  const graphs = Object.entries(scripts).map(([event, body], n) => {
    const { nodes, edges } = onEvent(event, body);
    return { nodes: nodes.map((node) => ({ ...node, id: `${node.id}${n}`, data: node.id === "event" && collider ? { componentId: collider.id } : node.data })), edges: edges.map((edge) => ({ ...edge, id: `edge${n}`, source: `event${n}`, target: `run${n}` })) };
  });
  return { nodes: graphs.flatMap((graph) => graph.nodes), edges: graphs.flatMap((graph) => graph.edges), ...(of ? { components: of.components } : {}) } as SerializedGraph;
}

type Shape = { box: [number, number, number?] } | { ball: number };
/** A body with one Collider, in centimetres; `turn` in degrees about Z. */
function body(name: string, kind: Kind, at: [number, number, number?], shape: Shape, motionType: "static" | "dynamic", extra: { turn?: number; classId?: string; collider?: object; body?: object; components?: object[] } = {}): SerializedActor {
  const half = (extra.turn ?? 0) * Math.PI / 360;
  const size = "ball" in shape ? { kind: kind === "3d" ? "sphere" : "circle", radius: shape.ball }
    : { kind: kind === "3d" ? "box" : "box2d", halfExtents: { x: shape.box[0], y: shape.box[1], ...(kind === "3d" ? { z: shape.box[2] ?? shape.box[0] } : {}) } };
  return createActor(name, name, { classId: extra.classId ?? "Actor", transform: { position: [at[0], at[1], at[2] ?? 0], rotation: [0, 0, Math.sin(half), Math.cos(half)], scale: [1, 1, 1] }, components: [
    { id: `${name}-body`, classId: "RigidBodyComponent", properties: { motionType, ...extra.body } },
    { id: `${name}-shape`, classId: "ColliderComponent", properties: { shape: size, ...extra.collider } },
    ...(extra.components ?? []),
  ] as SerializedComponent[] });
}
const walker = (name: string, at: [number, number]): SerializedActor => createActor(name, name, { transform: { position: [at[0], at[1], 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [{ id: `${name}-walk`, classId: "MovementComponent", properties: {} }] as SerializedComponent[] });

/** Stands on a lane of its own, far enough from the next that nothing of one meets another. */
function actors(kind: Kind): SerializedActor[] {
  const make = (name: string, at: [number, number, number?], shape: Shape, motion: "static" | "dynamic", extra?: Parameters<typeof body>[5]) => body(name, kind, at, shape, motion, extra);
  const joint = (name: string, kindOf: string, target: string, values: object) => ({ id: `${name}-joint`, classId: "PhysicsConstraintComponent", properties: { kind: kindOf, targetActorId: target, ...values } });
  const Z = { x: 0, y: 0, z: 1 };
  return [
    make("Floor", [0, -50], { box: [6000, 50, 400] }, "static"),
    // Each a little to the side of the one below, so the stack leans and settles.
    ...[0, 1, 2, 3, 4].map((n) => make(`Stack ${n}`, [n % 2 ? 4 : -3, 30 + n * 61, n * 2], { box: [30, 30] }, "dynamic")),
    make("Ramp", [-800, 100], { box: [300, 10] }, "static", { turn: -25 }),
    make("Roller", [-1000, 260], { ball: 25 }, "dynamic"),
    make("Post", [500, 400], { box: [10, 10] }, "static"),
    make("Door", [600, 400], { box: [90, 10] }, "dynamic", { components: [joint("Door", "hinge", "Post", { anchorA: { x: -100, y: 0, z: 0 }, axisA: Z, axisB: Z })] }),
    make("Chain", [500, 250], { ball: 20 }, "dynamic", { components: [kind === "3d" ? joint("Chain", "distance", "Post", { distance: 150 }) : joint("Chain", "ballSocket", "Post", { anchorB: { x: 0, y: -150, z: 0 } })], body: { linearDamping: 0 } }),
    // Falls asleep on its shelf and wakes as that is taken from under it.
    make("Shelf", [1000, 100], { box: [60, 10] }, "static"),
    make("Sleeper", [1000, 131], { box: [20, 20] }, "dynamic"),
    // Three that reach the trigger one after the other, and two that reach it in one step.
    make("Gate", [1600, 200], { box: [300, 40] }, "static", { classId: "Gate", collider: { isTrigger: true } }),
    ...[0, 1, 2].map((n) => make(`Drop ${n}`, [1400 + n * 100, 300 + n * 45], { ball: 20 }, "dynamic")),
    make("Twin A", [1750, 320], { ball: 20 }, "dynamic"), make("Twin B", [1810, 320], { ball: 20 }, "dynamic"),
    make("Hitter", [2200, 300], { box: [20, 20] }, "dynamic", { classId: "Hitter", turn: 20 }),
    // What the queries look at.
    make("Target A", [2700, 100], { box: [30, 30] }, "static"), make("Target B", [2850, 100], { ball: 35 }, "static"), make("Target C", [3000, 110], { box: [30, 30] }, "static", { turn: 30 }),
    walker("Walker", [-2000, 91]), walker("Jumper", [-2500, 91]),
    // As steep as Max Slope Angle, and steeper than a character climbs.
    make("Hill", [-3000, 0], { box: [400, 20] }, "static", { turn: 50 }), walker("Climber", [-3500, 91]),
    make("Cliff", [-5300, 0], { box: [400, 20] }, "static", { turn: 53 }), walker("Stuck", [-5800, 91]),
    make("Step", [-3900, 5], { box: [60, 5] }, "static"), walker("Stepper", [-4100, 91]),
  ];
}

const BEGIN = `
const all = ctx.getAllActorsOfClass("Actor"), named = Object.fromEntries(all.map((actor) => [ctx.getActorName(actor), actor]));
const log = globalThis.__physicsLog = { step: 0, frames: [], begun: ctx.getGameTimeSeconds(), events: [], at: {}, changes: {}, queries: {}, named,
  bodies: Object.keys(named).filter((name) => named[name].components.some((part) => part.getVariable("motionType") === "dynamic" || part.classId === "MovementComponent")).sort() };
log.walk = (name, method, args) => ctx.callComponentFunction(named[name].components.find((part) => part.classId === "MovementComponent"), method, args);
for (const name of ["Walker", "Jumper", "Climber", "Stuck", "Stepper"]) log.walk(name, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });`;
/** Each frame: its game time since Begin Play and the steps made before it. */
const FRAME = `
const log = globalThis.__physicsLog;
if (log && log.frames.length < 2000) log.frames.push([ctx.getGameTimeSeconds(), ctx.deltaSeconds, log.step]);`;
const STEP = (kind: Kind) => `
const log = globalThis.__physicsLog;
if (!log || log.done) return;
const poses = () => Object.fromEntries(log.bodies.map((name) => { const { position: p, rotation: r } = log.named[name].transform; return [name, [p.x, p.y, p.z, r.x, r.y, r.z, r.w]]; }));
const now = poses();
// Made before this step: 0 as the first one starts.
const made = log.step;
if (made === 0) log.first = { gameTime: ctx.getGameTimeSeconds(), delta: ctx.deltaSeconds };
for (const name of log.bodies) {
  const text = now[name].join(), was = log.last?.[name];
  const moving = was !== undefined && was !== text;
  if (was !== undefined && moving !== log.moving?.[name]) { (log.changes[name] ??= []).push((moving ? "moves " : "rests ") + made); (log.moving ??= {})[name] = moving; }
  // A hash of every pose so far: two runs that part for one step never have the same again.
  let hash = (log.hashes ??= {})[name] ?? 7;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  log.hashes[name] = hash;
}
log.last = Object.fromEntries(log.bodies.map((name) => [name, now[name].join()]));
if ([0, 1, 2, 10, 60, 120, 240, ${STEPS}].includes(made)) log.at[made] = now;
if (made === 0 || made === 1 || made === 200) {
  const names = (actors) => actors.map((actor) => ctx.getActorName(actor)), pose = (x, y, z = 0) => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
  const hit = ({ actor, hit, location, normal, distance }) => [hit, actor && ctx.getActorName(actor), location, normal, distance];
  const box = ${kind === "3d" ? `{ kind: "box", halfExtents: { x: 15, y: 15, z: 15 } }` : `{ kind: "box2d", halfExtents: { x: 15, y: 15 } }`}, ball = ${kind === "3d" ? `{ kind: "sphere", radius: 12 }` : `{ kind: "circle", radius: 12 }`};
  log.queries[made] = {
    ray: hit(ctx.lineTrace({ x: 2500, y: 105, z: 0 }, { x: 3200, y: 105, z: 0 })),
    rayDown: hit(ctx.lineTrace({ x: 2855, y: 400, z: 0 }, { x: 2855, y: -400, z: 0 })),
    rays: ctx.multiTrace(null, pose(2500, 105), pose(3200, 105)).map((one) => [ctx.getActorName(one.Actor), one.Location, one.Normal, one.Distance]),
    balls: ctx.multiTrace(ball, pose(3200, 110), pose(2500, 110)).map((one) => [ctx.getActorName(one.Actor), one.Location, one.Normal, one.Distance]),
    sweep: hit(ctx.shapeSweep(box, pose(3005, 400), pose(3005, 0))),
    near: names(ctx.sphereOverlap({ x: 2850, y: 60, z: 0 }, 170).actors),
    boxes: names(ctx.shapeOverlap(${kind === "3d" ? `{ kind: "box", halfExtents: { x: 400, y: 400, z: 100 } }` : `{ kind: "box2d", halfExtents: { x: 400, y: 400 } }`}, pose(100, 200))),
  };
}
if (made === 60) log.walk("Jumper", "jumpMovement", {});
if (made === 200) ctx.destroyActor(log.named.Shelf);
if (made === ${STEPS}) {
  log.done = true;
  const { frames, first, begun, at, hashes, changes, events, queries } = log;
  say("log", { frames: frames.slice(0, 40), last: frames.at(-1), first, begun, at, hashes, changes, events, queries });
}
log.step++;`;

/** A note with the step it came after, and what the event gives. */
const note = (what: string) => `
const log = globalThis.__physicsLog;
if (log && !log.done && log.events.length < 400) log.events.push([log.step, ${what}]);`;
const overlap = (sort: string) => note(`"${sort}", ctx.getActorName(ctx.self), ctx.getActorName(ctx.args.instigator)`);

export const game = (kind: Kind): TestGame => { const cast = actors(kind), named = (name: string) => cast.find((actor) => actor.name === name); return {
  classes: {
    Gate: { guid: guid(1), graph: onEvents({ "flow.event.beginOverlap": overlap("in"), "flow.event.endOverlap": overlap("out") }, named("Gate")) },
    Hitter: { guid: guid(2), graph: onEvents({ "flow.event.hit": note(`"hit", ctx.getActorName(ctx.args.otherActor), ctx.args.location, ctx.args.normal`) }, named("Hitter")) },
    Recorder: { guid: guid(3), graph: onEvents({ "flow.event.beginPlay": BEGIN, "flow.event.tick": FRAME, "flow.event.physicsTick": STEP(kind) }) },
  },
  actors: [createActor("recorder", "Recorder", { classId: "Recorder" }), ...cast],
  ...(kind === "2d" ? { scene: (scene) => {
    const flat = createDefaultScene("2d"), { actors: own } = scene;
    Object.assign(scene, flat, { actors: [...flat.actors.filter((actor) => actor.id === flat.settings.defaultCameraActorId), ...own.filter((actor) => actor.id !== scene.settings.defaultCameraActorId)] });
    Object.assign(scene.settings, { environmentSource: "none" });
  } } : {}),
}; };

export interface Log {
  frames: [number, number, number][]; last: [number, number, number]; first: { gameTime: number; delta: number }; begun: number;
  at: Record<string, Record<string, number[]>>; hashes: Record<string, number>; changes: Record<string, string[]>; events: unknown[][]; queries: Record<string, Record<string, unknown>>;
}
