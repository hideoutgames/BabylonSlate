import {
  CUSTOM_COLLISION_PRESET,
  DEFAULT_COLLISION_PRESET_ID,
  DEFAULT_COLLISION_PRESETS,
  lookAtRotation,
  parseRagdollProperties,
  type SerializedActor,
  type SerializedComponent,
  type SerializedTransform,
} from "@haptic/core";
import { engineScriptApiFor, type EngineScriptFunction } from "@haptic/object-model";
import { parseColliderProperties, parseConstraintProperties } from "@haptic/physics";
import {
  actor,
  comp,
  meshComp,
  requireRef,
  tf,
  tfm,
  instanceComponents,
  type FeatureTestClassRef,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import { classGraph, gExec, getComponentVar, getVar, gNode, gWire, printString, setComponentVar, setVar, varMember } from "./graph";
import { m, metrePoint, stressPoint, zonePoint, type FeatureTestZoneId } from "./layout";

/**
 * Physics area: rigid bodies (dynamic, kinematic, static, damping, negative
 * gravity), every 3D collider shape, Models with collision from their files, collision layers, a trigger, constraints
 * of every kind, ragdolls, a blocking volume and scripted Movement walkers in
 * the Physics and Constraints and Movement zones, plus the `FT_Stress` body
 * pile. Classes: `FT_PhysWalker`, `FT_PhysBodyWalker`, `FT_PhysFlyer`, `FT_PhysStumbler`, `FT_PhysFerry`, `FT_PhysPassenger`, `FT_PhysJumper`, `FT_PhysLaunchPad`,
 * `FT_PhysSweeper`, `FT_PhysSpring` (Event Physics Tick) and `FT_PhysTickMeter`
 * (a Material parameter driven by Event Tick's Delta Seconds).
 *
 * Sizes, offsets, speeds and impulses are written in metres (mass in kilograms) and converted to world units
 * (centimetres) where they meet a component: `visual` and collider transforms through `tfm`, shapes through
 * `collider`, joint anchors and distances through `joint`, and the rest through `m`.
 */

const FOLDER = "Physics";

/** Project collision layer names; bit `1 << index` is the Inspector's Layer value. */
const FEATURE_TEST_COLLISION_LAYERS = ["Default", "Dynamic", "Trigger", "Water", "Ghost"] as const;
const LAYER = { default: 1, dynamic: 2, trigger: 4, water: 8, ghost: 16 } as const;
const ALL_LAYERS = 0xffffffff;
const GHOST_PASS_PRESET = "ghost-pass";
/** The Collision Preset each authored layer uses; a collider names its preset explicitly or gets its layer's. */
const PRESET_FOR_LAYER: Partial<Record<number, string>> = {
  [LAYER.default]: DEFAULT_COLLISION_PRESET_ID,
  [LAYER.dynamic]: "dynamic",
  [LAYER.trigger]: "trigger",
  [LAYER.ghost]: "ghost",
};

/** Main-scene workload knobs. */
const PYRAMID_LEVELS = 5;
const CHAIN_LINKS = 8;
/** Walker speed in metres per second. */
const WALKER_SPEED = 2;
/** Degrees per second; loop radius = speed / turn rate (≈ 2.5 m). */
const WALKER_TURN_RATE = 45;
/** Launch impulse in kg·m/s, authored in world units (kg·cm/s). */
const LAUNCH_IMPULSE = m(14);
/** `FT_PhysFlyer`: top speed in metres per second and bob rate in radians per second (Set Movement Input Y = sin(rate · t)). */
const FLYER_SPEED = 1.5;
const FLYER_BOB_RATE = 1.2;
/** `FT_PhysFlyer`'s check: how far it rises in its first seconds (metres), a band around the measured rise. */
const FLYER_CHECK = { seconds: 1, minRise: 0.3, maxRise: 1.5 } as const;
/** `FT_PhysStumbler`: walking speed in metres per second, and seconds of walking, of lying limp and of walking back before its check. */
const STUMBLER = { speed: 1.5, walkSeconds: 1, limpSeconds: 1, checkSeconds: 0.5 } as const;
/** `FT_PhysFerry`: how far it goes each way and rises (metres), its rate in radians per second and its turn in degrees per radian of that. */
const FERRY = { way: 1.5, rise: 0.3, rate: 1, turn: 60 } as const;
/** `FT_PhysPassenger`: how far from the ferry's middle it stands (metres), and after how many seconds it checks that it still does. */
const PASSENGER = { aside: 0.6, height: 1, checkSeconds: 1.5, slack: 0.05, slackDegrees: 10 } as const;
/** `FT_PhysJumper`: when it jumps off the ferry and looks at its speed after that, and the speeds (metres per second) that keep what the ferry gave it. */
const JUMPER = { aside: -0.6, jumpSeconds: 0.4, lookSeconds: 0.2, least: 0.8, most: 2.5 } as const;
/** Throws a walker (mass 1) about 0.8 m up. */
const WALKER_LAUNCH_IMPULSE = m(4);
// The member ids of the Class variables a placed actor gives a value of its own.
const HEADING_ID = "ft-phys-var-heading", HOP_ID = "ft-phys-var-hop", LAUNCH_IMPULSE_ID = "ft-phys-var-launch-impulse";
const SWEEPER_ARM = 5.6;
const SWEEPER_RING_RADIUS = 3.3;
/**
 * `FT_PhysSpring`: stiffness (N/m on mass 1), damping (N·s/m), bob amplitude and bob rate (radians per second).
 * Force and offset both scale with the unit, so stiffness and damping read the same in world units.
 */
const SPRING_STIFFNESS = 40;
const SPRING_DAMPING = 4;
const SPRING_AMPLITUDE = m(0.6);
const SPRING_BOB_RATE = 2;
/** `FT_PhysSpring` prints once, after this many Event Physics Ticks (one per Step in the headless gate). */
const SPRING_REPORT_STEPS = 60;
/** Cycles per second of the Delta Seconds meters (`FT_PhysTickMeter`, `FT_UIFrameMeter`): one sweep every 4 s. */
export const FEATURE_TEST_FRAME_METER_RATE = 0.25;
/** The meters' sweep from their Phase (0..1): 0 → 1 → 0 smoothly. Math Expression inputs `P`, `D` and `Rate`. */
export const FEATURE_TEST_FRAME_METER_FORMULA = "Next = frac(P + D * Rate)\nFill = 0.5 - 0.5 * cos(frac(P + D * Rate) * 6.283185)";

/**
 * `FT_Stress` physics knobs: `columns × rows × layers` dynamic bodies dropped
 * as a staggered grid (0.25 m gaps) over a kinematic sweeper, ragdolls and a
 * hanging ball-socket chain.
 */
const FEATURE_TEST_PHYSICS_STRESS = {
  columns: 8,
  rows: 8,
  layers: 5,
  spacing: 1,
  ragdolls: 6,
  chainLinks: 32,
} as const;

const PRIMITIVE = 1.5;

type Extra = Record<string, unknown>;
type MotionType = "static" | "kinematic" | "dynamic";

/** A Class plus the prefab components its scene instances copy. */
interface PlacedClass {
  ref: FeatureTestClassRef;
  components: SerializedComponent[];
}

interface PhysicsRefs {
  walker: PlacedClass;
  bodyWalker: PlacedClass;
  flyer: PlacedClass;
  stumbler: PlacedClass;
  ferry: PlacedClass;
  passenger: PlacedClass;
  jumper: PlacedClass;
  launchPad: PlacedClass;
  sweeper: PlacedClass;
  spring: PlacedClass;
  tickMeter: PlacedClass;
  queryProbe: PlacedClass;
}

interface Palette {
  surface: string | null;
  instance: string | null;
  emissive: string | null;
  translucent: string | null;
}

const refsByContext = new WeakMap<FeatureTestContext, PhysicsRefs>();

/** Save the walker (Movement, plain and with a Rigid Body), launch pad (trigger) and sweeper (kinematic) Classes. */
export async function buildFeatureTestPhysics(ctx: FeatureTestContext): Promise<void> {
  const palette = paletteOf(ctx);
  const walker = await saveWalker(ctx, palette, false);
  const bodyWalker = await saveWalker(ctx, palette, true);
  const flyer = await saveFlyer(ctx, palette);
  const stumbler = await saveStumbler(ctx);
  const ferry = await saveFerry(ctx, palette);
  const passenger = await savePassenger(ctx, palette);
  const jumper = await saveJumper(ctx, palette);
  const launchPad = await saveLaunchPad(ctx, palette);
  const sweeper = await saveSweeper(ctx, palette);
  const spring = await saveSpring(ctx, palette);
  const tickMeter = await saveTickMeter(ctx, palette);
  const queryProbe = await saveQueryProbe(ctx);
  refsByContext.set(ctx, { walker, bodyWalker, flyer, stumbler, ferry, passenger, jumper, launchPad, sweeper, spring, tickMeter, queryProbe });
}

/** Project Settings › Physics › Simulation the starter authors. */
export const FEATURE_TEST_PHYSICS_RATE = 60;
export const FEATURE_TEST_MAX_PHYSICS_STEPS_PER_FRAME = 4;

/**
 * Place the Physics and Constraints and Movement zones, the `FT_Stress`
 * physics region, and name the project collision layers.
 */
export async function placeFeatureTestPhysics(ctx: FeatureTestContext): Promise<void> {
  const refs = refsByContext.get(ctx);
  if (!refs) throw new Error("FeatureTest physics Classes must be built before placement.");
  const palette = paletteOf(ctx);
  placeBodiesZone(ctx, refs, palette);
  placeMovementZone(ctx, refs, palette);
  placeStress(ctx, refs, palette);
  ctx.patchSettings((settings) => {
    const names: readonly string[] = FEATURE_TEST_COLLISION_LAYERS;
    const collisionLayers = [...names, ...settings.physics.collisionLayers.filter((name) => !names.includes(name))];
    const collisionPresets = [
      ...DEFAULT_COLLISION_PRESETS,
      { id: PRESET_FOR_LAYER[LAYER.dynamic]!, name: "Dynamic", layer: LAYER.dynamic, mask: ALL_LAYERS, overlapMask: 0 },
      { id: PRESET_FOR_LAYER[LAYER.trigger]!, name: "Trigger", layer: LAYER.trigger, mask: ALL_LAYERS, overlapMask: 0 },
      { id: PRESET_FOR_LAYER[LAYER.ghost]!, name: "Ghost", layer: LAYER.ghost, mask: ALL_LAYERS, overlapMask: 0 },
      // Ghost Pass Ball: a Dynamic body that overlaps the Ghost layer instead of blocking it.
      { id: GHOST_PASS_PRESET, name: "Ghost Pass", layer: LAYER.dynamic, mask: (ALL_LAYERS & ~LAYER.ghost) >>> 0, overlapMask: LAYER.ghost },
    ];
    // The physics timing the workload is measured at: 60 steps a second, at most four a frame (the defaults, authored
    // so a change to either is a decision about the baselines).
    return { ...settings, physics: { ...settings.physics, collisionLayers, collisionPresets,
      physicsRate: FEATURE_TEST_PHYSICS_RATE, maxPhysicsStepsPerFrame: FEATURE_TEST_MAX_PHYSICS_STEPS_PER_FRAME } };
  });
}

// ---------------------------------------------------------------------------
// Component helpers

function paletteOf(ctx: FeatureTestContext): Palette {
  const { materials } = ctx.assets;
  return {
    surface: materials.surface ?? null,
    instance: materials.surfaceInstance ?? null,
    emissive: materials.emissive ?? null,
    translucent: materials.translucent ?? null,
  };
}

const round = (value: number) => Math.round(value * 10000) / 10000;
const v3 = (x: number, y: number, z: number) => ({ x, y, z });
type XYZ = { x: number; y: number; z: number };
const unitsV3 = (value: XYZ): XYZ => ({ x: m(value.x), y: m(value.y), z: m(value.z) });

/** A collider shape authored in metres, in world units: lengths, extents, hull points and mesh vertices scale. */
function shapeUnits(shape: Extra): Extra {
  const scaled: Extra = { ...shape };
  for (const key of ["radius", "halfHeight", "height"] as const) {
    if (typeof shape[key] === "number") scaled[key] = m(shape[key]);
  }
  if (shape.halfExtents) scaled.halfExtents = unitsV3(shape.halfExtents as XYZ);
  for (const key of ["points", "vertices"] as const) {
    if (Array.isArray(shape[key])) scaled[key] = (shape[key] as XYZ[]).map(unitsV3);
  }
  return scaled;
}

/** Scale turning the 1.5 m primitive box / sphere into `x × y × z` metres. */
function fit(x: number, y = x, z = x): Vec3 {
  return [x / PRIMITIVE, y / PRIMITIVE, z / PRIMITIVE];
}

/** Scale turning the 1.5 m tall, Ø1 primitive cylinder into `diameter × height`. */
function fitCylinder(diameter: number, height: number): Vec3 {
  return [diameter, height / PRIMITIVE, diameter];
}

/** Collision-free primitive sized by its component transform (actor scale stays 1). */
function visual(
  id: string,
  kind: "box" | "sphere" | "cylinder",
  options: { position?: Vec3; rotationDeg?: Vec3; scale?: Vec3; materialGuid?: string | null } = {},
): SerializedComponent {
  const mesh = meshComp(id, kind, { materialGuid: options.materialGuid ?? null });
  mesh.transform = tfm(options.position ?? [0, 0, 0], { rotationDeg: options.rotationDeg, scale: options.scale });
  return mesh;
}

function body(id: string, motionType: MotionType, extra: Extra = {}): SerializedComponent {
  return comp(id, "RigidBodyComponent", { motionType, ...extra });
}

/** Collider with authored shape rows in metres; strict (Play) validation throws at scaffold time. */
function collider(
  id: string,
  shape: Extra,
  extra: Extra = {},
  transform?: SerializedTransform,
  name?: string,
): SerializedComponent {
  const preset = PRESET_FOR_LAYER[typeof extra.layer === "number" ? extra.layer : LAYER.default] ?? CUSTOM_COLLISION_PRESET;
  const component = comp(id, "ColliderComponent", { shape: shapeUnits(shape), collisionPreset: preset, ...extra }, transform, name ? { name } : {});
  // Validate only: parsed mesh shapes hold typed arrays and must never be stored.
  parseColliderProperties(component.properties, "3d");
  return component;
}

/** Constraint owned by body A; `targetActorId` is body B's scene actor id. Anchors and distance in metres. */
function joint(
  id: string,
  kind: "fixed" | "ballSocket" | "hinge" | "distance",
  targetActorId: string,
  extra: Extra = {},
): SerializedComponent {
  const lengths: Extra = {};
  for (const key of ["anchorA", "anchorB"] as const) if (extra[key]) lengths[key] = unitsV3(extra[key] as XYZ);
  if (typeof extra.distance === "number") lengths.distance = m(extra.distance);
  const component = comp(id, "PhysicsConstraintComponent", { kind, targetActorId, ...extra, ...lengths });
  parseConstraintProperties(component.properties, "3d");
  return component;
}

/** Actor with explicit body and collider plus collision-free visuals. */
function rigidActor(
  id: string,
  name: string,
  transform: SerializedTransform,
  options: {
    motion: MotionType;
    shape: Extra;
    visuals: SerializedComponent[];
    body?: Extra;
    collider?: Extra;
    extra?: SerializedComponent[];
  },
): SerializedActor {
  return actor(id, name, transform, [
    ...options.visuals,
    body(`${id}-body`, options.motion, options.body),
    collider(`${id}-collider`, options.shape, options.collider),
    ...(options.extra ?? []),
  ]);
}

function ball(
  id: string,
  name: string,
  position: Vec3,
  radius: number,
  options: { motion?: MotionType; body?: Extra; collider?: Extra; materialGuid?: string | null; extra?: SerializedComponent[] } = {},
): SerializedActor {
  return rigidActor(id, name, tf(position), {
    motion: options.motion ?? "dynamic",
    shape: { kind: "sphere", radius },
    visuals: [visual(`${id}-mesh`, "sphere", { scale: fit(radius * 2), materialGuid: options.materialGuid })],
    body: options.body,
    collider: { layer: LAYER.dynamic, ...options.collider },
    extra: options.extra,
  });
}

/** Static scenery from a primitive box with simple mesh collision (implicit static body). */
function staticBlock(
  id: string,
  name: string,
  position: Vec3,
  size: Vec3,
  options: { rotationDeg?: Vec3; materialGuid?: string | null } = {},
): SerializedActor {
  return actor(id, name, tf(position, { rotationDeg: options.rotationDeg, scale: fit(...size) }), [
    meshComp(`${id}-mesh`, "box", { collision: "simple", materialGuid: options.materialGuid ?? null }),
  ]);
}

function ragdollActor(id: string, name: string, position: Vec3, rollDeg: number, modelGuid: string): SerializedActor {
  const ragdoll = comp(`${id}-ragdoll`, "RagdollComponent", { enabled: true });
  parseRagdollProperties(ragdoll.properties);
  return actor(id, name, tf(position, { rotationDeg: [0, 0, rollDeg] }), [
    meshComp(`${id}-mesh`, "box", { assetGuid: modelGuid }),
    ragdoll,
  ]);
}

/** Static anchor (world units) plus `links` dynamic spheres `step` metres apart, each ball-socketed to the previous one. */
function chainActors(spec: {
  id: string;
  name: string;
  anchor: Vec3;
  step: Vec3;
  links: number;
  radius: number;
  materialGuid: string | null;
}): SerializedActor[] {
  const half = v3(spec.step[0] / 2, spec.step[1] / 2, spec.step[2] / 2);
  const step = metrePoint(spec.step);
  const anchorId = `${spec.id}-anchor`;
  const actors = [ball(anchorId, `${spec.name} Anchor`, spec.anchor, spec.radius * 0.75, {
    motion: "static",
    collider: { layer: LAYER.default },
  })];
  const linkId = (index: number) => `${spec.id}-link-${String(index).padStart(2, "0")}`;
  for (let index = 1; index <= spec.links; index += 1) {
    const id = linkId(index);
    const position: Vec3 = [
      round(spec.anchor[0] + step[0] * index),
      round(spec.anchor[1] + step[1] * index),
      round(spec.anchor[2] + step[2] * index),
    ];
    actors.push(ball(id, `${spec.name} Link ${index}`, position, spec.radius, {
      body: { mass: 0.5, linearDamping: 0.05 },
      materialGuid: spec.materialGuid,
      extra: [joint(`${id}-joint`, "ballSocket", index === 1 ? anchorId : linkId(index - 1), {
        anchorA: v3(-half.x, -half.y, -half.z),
        anchorB: half,
      })],
    }));
  }
  return actors;
}

/** Hexagonal prism point cloud (fits inside the Ø1 × 1.5 m primitive cylinder). */
function hexPrismPoints(radius: number, halfHeight: number): Array<{ x: number; y: number; z: number }> {
  const points: Array<{ x: number; y: number; z: number }> = [];
  for (const y of [-halfHeight, halfHeight]) {
    for (let index = 0; index < 6; index += 1) {
      const angle = (index * Math.PI) / 3;
      points.push(v3(round(radius * Math.cos(angle)), y, round(radius * Math.sin(angle))));
    }
  }
  return points;
}

/**
 * Inward-facing ring wall as authored triangle-mesh rows. Winding matches
 * landscape collision (front face opposite the right-handed cross product).
 */
function ringWallShape(radius: number, height: number, segments: number): Extra {
  const vertices: Array<{ x: number; y: number; z: number }> = [];
  const indices: number[] = [];
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    const x = round(radius * Math.cos(angle));
    const z = round(radius * Math.sin(angle));
    vertices.push(v3(x, 0, z), v3(x, height, z));
  }
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    indices.push(2 * index, 2 * index + 1, 2 * next, 2 * next, 2 * index + 1, 2 * next + 1);
  }
  return { kind: "mesh", vertices, indices };
}

/** V-shaped trough (6 m wide, 1.2 m deep, 2 m long) with upward-facing triangles. */
const TROUGH_HALF_WIDTH = 3;
const TROUGH_DEPTH = 1.2;
const TROUGH_SHAPE: Extra = {
  kind: "mesh",
  vertices: [
    v3(-TROUGH_HALF_WIDTH, TROUGH_DEPTH, -1), v3(0, 0, -1), v3(TROUGH_HALF_WIDTH, TROUGH_DEPTH, -1),
    v3(-TROUGH_HALF_WIDTH, TROUGH_DEPTH, 1), v3(0, 0, 1), v3(TROUGH_HALF_WIDTH, TROUGH_DEPTH, 1),
  ],
  indices: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4],
};

function classActor(
  placed: PlacedClass,
  id: string,
  name: string,
  transform: SerializedTransform,
  /** The values this actor keeps of its Class variables, by member id. */
  variables?: Record<string, unknown>,
): SerializedActor {
  return actor(id, name, transform, instanceComponents(id, placed.components), {
    classId: placed.ref.classId,
    ...(variables ? { variables } : {}),
  });
}

function caption(id: string, name: string, position: Vec3, text: string, fontAssetGuid: string | null): SerializedActor {
  return actor(id, name, tf(position), [
    comp(`${id}-text`, "Text3DComponent", {
      text,
      size: m(0.4),
      color: [0.85, 0.93, 1],
      alignment: "center",
      fontAssetGuid,
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Classes

function movementFunction(name: string): EngineScriptFunction {
  const fn = engineScriptApiFor("MovementComponent")?.functions?.find((entry) => entry.name === name);
  if (!fn) throw new Error(`MovementComponent has no "${name}" function.`);
  return fn;
}

/** Call node for an engine component function on a wired component reference. */
function componentCall(id: string, x: number, y: number, classId: string, fn: EngineScriptFunction) {
  return gNode(id, "functions.call", x, y, {
    functionName: fn.name,
    classId,
    implicitSelf: false,
    pins: fn.pins.map((pin) => ({ ...pin })),
    runtime: fn.runtime,
  });
}

/**
 * Movement pawn: each Tick advances Heading by TurnRate, converts a forward
 * stick through Convert Input and sets it as persistent Movement input, then
 * faces the heading, so the pawn walks a fixed loop. `Hop` instances jump on
 * Begin Play and on every landing. `FT_PhysWalker` is Movement's kinematic
 * character controller; `FT_PhysBodyWalker` adds a dynamic Rigid Body, so
 * Movement steers a physics body that gravity, collisions and impulses move.
 */
async function saveWalker(ctx: FeatureTestContext, palette: Palette, withBody: boolean): Promise<PlacedClass> {
  const convert = movementFunction("Convert Input");
  const setInput = movementFunction("Set Movement Input");
  const jump = movementFunction("Jump");
  const turnRate = varMember("ft-phys-var-turn-rate", "TurnRate", "float", WALKER_TURN_RATE, { category: "Walker" });
  const heading = varMember(HEADING_ID, "Heading", "float", 0, { category: "Walker", unit: "deg" });
  const hop = varMember(HOP_ID, "Hop", "bool", false, { category: "Walker" });
  // Capsule: radius 0.4, height 1.8, centred on the actor origin (the Rigid Body's collider too, as it has none).
  // The character-controller walker takes that capsule from its capsule Collider, which Movement names.
  const components: SerializedComponent[] = [
    visual("prefab-body", "cylinder", { position: [0, -0.3, 0], scale: fitCylinder(0.8, 1.2), materialGuid: palette.surface }),
    visual("prefab-head", "sphere", { position: [0, 0.55, 0], scale: fit(0.6), materialGuid: palette.surface }),
    visual("prefab-visor", "box", { position: [0, 0.6, 0.28], scale: fit(0.4, 0.12, 0.15), materialGuid: palette.emissive }),
    comp("prefab-movement", "MovementComponent", {
      inputSpace: "world",
      maxSpeed: m(WALKER_SPEED),
      acceleration: m(20),
      jumpSpeed: m(4),
      ...(withBody ? {} : { colliderComponentId: "prefab-capsule" }),
    }, undefined, { name: "Movement" }),
    ...(withBody ? [body("prefab-rigid-body", "dynamic")] : [collider("prefab-capsule", { kind: "capsule", radius: 0.4, halfHeight: 0.5 }, {}, undefined, "Capsule")]),
  ];
  const graph = classGraph({
    members: [turnRate, heading, hop],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-heading", heading, 0, 160),
      getVar("get-turn-rate", turnRate, 0, 260),
      gNode("turn-step", "math.mul", 220, 220),
      gNode("next-heading", "math.add", 420, 180),
      gNode("wrap-heading", "math.mod", 620, 180, { "default:b": 360 }),
      setVar("set-heading", heading, 820, 0),
      gNode("movement", "component.getNamed", 820, 360, {
        componentClassId: "MovementComponent",
        implicitSelf: true,
      }),
      gNode("forward", "vector.make2", 820, 240, { "default:x": 0, "default:y": 1 }),
      componentCall("convert", 1080, 0, "MovementComponent", convert),
      componentCall("drive", 1340, 0, "MovementComponent", setInput),
      gNode("face", "struct.makeRotator", 1340, 240, { "default:pitch": 0, "default:roll": 0 }),
      gNode("self", "actor.getSelf", 1340, 400),
      gNode("turn", "transform.setRotation", 1600, 0),
      gNode("begin", "flow.event.beginPlay", 0, 640),
      gNode("landed", "flow.event.movementLanded", 0, 800, {
        componentId: "prefab-movement",
        eventQualifier: "Movement",
        title: "Event On Movement Landed (Movement)",
      }),
      getVar("get-hop", hop, 240, 900),
      gNode("hop-branch", "flow.branch", 460, 700),
      componentCall("jump", 720, 700, "MovementComponent", jump),
    ],
    edges: [
      gExec("tick", "set-heading"),
      gWire("set-heading", "execOut", "convert", "exec"),
      gWire("convert", "then", "drive", "exec"),
      gWire("drive", "then", "turn", "execIn"),
      gWire("tick", "deltaSeconds", "turn-step", "a"),
      gWire("get-turn-rate", "value", "turn-step", "b"),
      gWire("get-heading", "value", "next-heading", "a"),
      gWire("turn-step", "out", "next-heading", "b"),
      gWire("next-heading", "out", "wrap-heading", "a"),
      gWire("wrap-heading", "out", "set-heading", "value"),
      gWire("movement", "out", "convert", "target"),
      gWire("forward", "out", "convert", "input"),
      gWire("set-heading", "out", "convert", "yaw"),
      gWire("movement", "out", "drive", "target"),
      gWire("convert", "direction", "drive", "direction"),
      gWire("set-heading", "out", "face", "yaw"),
      gWire("self", "out", "turn", "target"),
      gWire("face", "out", "turn", "rotation"),
      gExec("begin", "hop-branch"),
      gExec("landed", "hop-branch"),
      gWire("get-hop", "value", "hop-branch", "condition"),
      gWire("hop-branch", "true", "jump", "exec"),
      gWire("movement", "out", "jump", "target"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: withBody ? "FT_PhysBodyWalker" : "FT_PhysWalker", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * Free movement: Movement beside a dynamic Rigid Body with Gravity Scale 0. Each Tick sets the Movement input
 * straight up or down by sin(rate · seconds since its Begin Play), so the flyer bobs along Y with nothing holding it
 * up. The bob counts from Begin Play, not from the session's start: in Play the world's load decides when Begin Play
 * runs (seconds of game time in, varying run to run), and the rise its check measures must not depend on that.
 */
async function saveFlyer(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const setInput = movementFunction("Set Movement Input");
  const startHeight = varMember("ft-phys-var-flyer-start", "StartHeight", "float", 0, { category: "Flyer" });
  const startTime = varMember("ft-phys-var-flyer-start-time", "StartTime", "float", 0, { category: "Flyer" });
  const components: SerializedComponent[] = [
    visual("prefab-body", "sphere", { scale: fit(0.8), materialGuid: palette.surface }),
    visual("prefab-ring", "cylinder", { scale: fitCylinder(1.2, 0.1), materialGuid: palette.emissive }),
    comp("prefab-movement", "MovementComponent", { maxSpeed: m(FLYER_SPEED), acceleration: m(10) }, undefined, { name: "Movement" }),
    body("prefab-rigid-body", "dynamic", { gravityScale: 0 }),
  ];
  const graph = classGraph({
    members: [startHeight, startTime],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      gNode("time", "time.getGameTimeSeconds", 0, 160),
      getVar("get-start-time", startTime, 0, 280),
      gNode("since-begin", "math.sub", 220, 160),
      gNode("phase", "math.mul", 440, 160, { "default:b": FLYER_BOB_RATE }),
      gNode("sine", "math.sin", 660, 160),
      gNode("up", "vector.make3", 880, 160, { "default:x": 0, "default:z": 0 }),
      gNode("movement", "component.getNamed", 880, 320, { componentClassId: "MovementComponent", implicitSelf: true }),
      componentCall("drive", 1100, 0, "MovementComponent", setInput),
      // A second after Begin Play the input has pushed it up by about a metre.
      gNode("begin", "flow.event.beginPlay", 0, 500),
      gNode("start-location", "transform.getLocation", 0, 660),
      gNode("start-height", "vector.break3", 220, 660),
      setVar("set-start", startHeight, 240, 500),
      gNode("begin-time", "time.getGameTimeSeconds", 480, 820),
      setVar("set-start-time", startTime, 480, 500),
      gNode("rise-wait", "timers.delay", 720, 500, { "default:duration": FLYER_CHECK.seconds }),
      gNode("now-location", "transform.getLocation", 720, 660),
      gNode("now-height", "vector.break3", 940, 660),
      getVar("get-start", startHeight, 940, 800),
      gNode("rise", "math.sub", 1160, 660),
      gNode("rose", "range.isFloatInRange", 1380, 660, { "default:min": m(FLYER_CHECK.minRise), "default:max": m(FLYER_CHECK.maxRise) }),
      gNode("assert-rose", "debug.assert", 1380, 500, { "default:message": "The Movement Flyer did not rise by its input in its first second" }),
      printString("heard", 1640, 500, "FT_PhysFlyer rose by its Movement input in its first second"),
    ],
    edges: [
      // Set Movement Input is a Call: its exec input is `exec`.
      gWire("tick", "execOut", "drive", "exec"),
      gExec("begin", "set-start"),
      gWire("start-location", "out", "start-height", "in"),
      gWire("start-height", "y", "set-start", "value"),
      gExec("set-start", "set-start-time"),
      gWire("begin-time", "seconds", "set-start-time", "value"),
      gExec("set-start-time", "rise-wait"),
      gExec("rise-wait", "assert-rose"),
      gWire("now-location", "out", "now-height", "in"),
      gWire("now-height", "y", "rise", "a"),
      gWire("get-start", "value", "rise", "b"),
      gWire("rise", "out", "rose", "value"),
      gWire("rose", "result", "assert-rose", "condition"),
      gExec("assert-rose", "heard"),
      gWire("time", "seconds", "since-begin", "a"),
      gWire("get-start-time", "value", "since-begin", "b"),
      gWire("since-begin", "out", "phase", "a"),
      gWire("phase", "out", "sine", "in"),
      gWire("sine", "out", "up", "y"),
      gWire("movement", "out", "drive", "target"),
      gWire("up", "out", "drive", "direction"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysFlyer", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * Movement beside a Ragdoll: the Mannequin walks, goes limp in its stride, stands up where it lies and walks back,
 * over and over. Its Tick holds the Movement input throughout, which moves nothing while the body is limp. Begin Play
 * asserts that Movement rests then and that it walks again on the ground after; the round waits for the ragdoll to be
 * active, since the renderer captures its pose first. Each round ends back where it was placed: it stands up where its
 * body slid to, a little to the side each time, and would otherwise walk off its floor within minutes.
 */
async function saveStumbler(ctx: FeatureTestContext): Promise<PlacedClass> {
  const setInput = movementFunction("Set Movement Input");
  const heading = varMember("ft-phys-var-stumbler-direction", "Direction", "float", 1, { category: "Stumbler" });
  const origin = varMember("ft-phys-var-stumbler-origin", "Origin", "vec3", { x: 0, y: 0, z: 0 }, { category: "Stumbler" });
  const ragdoll = comp("prefab-ragdoll", "RagdollComponent", { enabled: false }, undefined, { name: "Ragdoll" });
  parseRagdollProperties(ragdoll.properties);
  const components: SerializedComponent[] = [
    meshComp("prefab-mesh", "box", { assetGuid: requireRef(ctx.assets.mannequin.modelGuid, "the Mannequin Model") }),
    comp("prefab-movement", "MovementComponent", {
      inputSpace: "world", maxSpeed: m(STUMBLER.speed), acceleration: m(20), colliderComponentId: "prefab-capsule",
    }, undefined, { name: "Movement" }),
    // The Mannequin's origin is at its feet.
    collider("prefab-capsule", { kind: "capsule", radius: 0.35, halfHeight: 0.55 }, {}, tfm([0, 0.9, 0]), "Capsule"),
    ragdoll,
  ];
  const graph = classGraph({
    members: [heading, origin],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-direction", heading, 0, 160),
      gNode("forward", "vector.make3", 220, 160, { "default:x": 0, "default:y": 0 }),
      gNode("movement", "component.getNamed", 220, 320, { componentClassId: "MovementComponent", implicitSelf: true }),
      componentCall("drive", 460, 0, "MovementComponent", setInput),

      gNode("begin", "flow.event.beginPlay", -480, 560),
      gNode("placed", "transform.getLocation", -480, 720),
      setVar("set-origin", origin, -240, 560),
      gNode("walk", "timers.delay", 240, 560, { "default:duration": STUMBLER.walkSeconds }),
      gNode("ragdoll", "component.getNamed", 480, 720, { componentClassId: "RagdollComponent", implicitSelf: true }),
      setComponentVar("go-limp", "RagdollComponent", "enabled", 720, 560, true),
      gNode("lie", "timers.delay", 960, 560, { "default:duration": STUMBLER.limpSeconds }),
      getComponentVar("status", "RagdollComponent", "status", 960, 720),
      gNode("is-active", "string.equals", 1200, 720, { "default:b": "active" }),
      gNode("limp-branch", "flow.branch", 1200, 560),
      getComponentVar("limp-speed", "MovementComponent", "speed", 1440, 720),
      gNode("rests", "math.equals", 1680, 720, { "default:b": 0 }),
      gNode("assert-rests", "debug.assert", 1440, 560, { "default:message": "The Stumbler's Movement did not rest while its Ragdoll was active" }),

      setComponentVar("stand-up", "RagdollComponent", "enabled", 1920, 560, false),
      getVar("get-old-direction", heading, 1920, 720),
      gNode("turned", "math.mul", 2160, 720, { "default:b": -1 }),
      setVar("set-direction", heading, 2160, 560),
      gNode("facing", "math.mul", 2400, 720, { "default:b": 90 }),
      gNode("yaw", "math.sub", 2640, 720, { "default:a": 90 }),
      gNode("rotator", "struct.makeRotator", 2880, 720, { "default:pitch": 0, "default:roll": 0 }),
      gNode("self", "actor.getSelf", 2400, 860),
      gNode("face", "transform.setRotation", 2400, 560),
      gNode("walk-back", "timers.delay", 2640, 560, { "default:duration": STUMBLER.checkSeconds }),
      getComponentVar("walk-speed", "MovementComponent", "speed", 3120, 720),
      gNode("walks", "math.greater", 3360, 720, { "default:b": m(STUMBLER.speed) * 0.9 }),
      gNode("assert-walks", "debug.assert", 3120, 560, { "default:message": "The Stumbler did not walk on after its Ragdoll was turned off" }),
      getComponentVar("grounded", "MovementComponent", "isGrounded", 3360, 860),
      gNode("assert-grounded", "debug.assert", 3360, 560, { "default:message": "The Stumbler did not stand up on the ground" }),
      printString("heard", 3600, 560, "FT_PhysStumbler went limp, stood up and walked on"),
      getVar("get-origin", origin, 3840, 720),
      gNode("return", "transform.setLocation", 3840, 560),
    ],
    edges: [
      gWire("tick", "execOut", "drive", "exec"),
      gWire("get-direction", "value", "forward", "z"),
      gWire("forward", "out", "drive", "direction"),
      gWire("movement", "out", "drive", "target"),

      gExec("begin", "set-origin"),
      gWire("placed", "out", "set-origin", "value"),
      gExec("set-origin", "walk"),
      gExec("walk", "go-limp"),
      gWire("ragdoll", "out", "go-limp", "target"),
      gExec("go-limp", "lie"),
      gExec("lie", "limp-branch"),
      gWire("ragdoll", "out", "status", "target"),
      gWire("status", "value", "is-active", "a"),
      gWire("is-active", "out", "limp-branch", "condition"),
      gExec("limp-branch", "lie", "false"),
      gExec("limp-branch", "assert-rests", "true"),
      gWire("movement", "out", "limp-speed", "target"),
      gWire("limp-speed", "value", "rests", "a"),
      gWire("rests", "out", "assert-rests", "condition"),

      gExec("assert-rests", "stand-up"),
      gWire("ragdoll", "out", "stand-up", "target"),
      gExec("stand-up", "set-direction"),
      gWire("get-old-direction", "value", "turned", "a"),
      gWire("turned", "out", "set-direction", "value"),
      gExec("set-direction", "face"),
      gWire("set-direction", "out", "facing", "a"),
      gWire("facing", "out", "yaw", "b"),
      gWire("yaw", "out", "rotator", "yaw"),
      gWire("self", "out", "face", "target"),
      gWire("rotator", "out", "face", "rotation"),
      gExec("face", "walk-back"),
      gExec("walk-back", "assert-walks"),
      gWire("movement", "out", "walk-speed", "target"),
      gWire("walk-speed", "value", "walks", "a"),
      gWire("walks", "out", "assert-walks", "condition"),
      gExec("assert-walks", "assert-grounded"),
      gWire("movement", "out", "grounded", "target"),
      gWire("grounded", "value", "assert-grounded", "condition"),
      gExec("assert-grounded", "heard"),
      gExec("heard", "return"),
      gWire("get-origin", "value", "return", "location"),
      gExec("return", "walk"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysStumbler", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A kinematic platform that goes to and fro, rises and sinks, and turns: each Tick puts it at its Origin plus a wave of
 * Phase, which counts from its Begin Play. It carries `FT_PhysPassenger`.
 */
async function saveFerry(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const origin = varMember("ft-phys-var-ferry-origin", "Origin", "vec3", { x: 0, y: 0, z: 0 }, { category: "Ferry" });
  const phase = varMember("ft-phys-var-ferry-phase", "Phase", "float", 0, { category: "Ferry" });
  const components: SerializedComponent[] = [
    visual("prefab-deck", "box", { scale: fit(2.4, 0.2, 2.4), materialGuid: palette.surface }),
    visual("prefab-mark", "box", { position: [0, 0.11, 0.9], scale: fit(0.3, 0.05, 0.5), materialGuid: palette.emissive }),
    body("prefab-body", "kinematic"),
    collider("prefab-deck-collider", { kind: "box", halfExtents: v3(1.2, 0.1, 1.2) }),
  ];
  const graph = classGraph({
    members: [origin, phase],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("placed", "transform.getLocation", 0, 160),
      setVar("set-origin", origin, 240, 0),
      gNode("tick", "flow.event.tick", 0, 400),
      getVar("get-phase", phase, 0, 560),
      gNode("wave", "math.expression", 240, 560, {
        formula: `Next = P + D * ${FERRY.rate}\nOffset = vec3(0, sin(Next) * ${m(FERRY.rise)}, sin(Next) * ${m(FERRY.way)})\nYaw = Next * ${FERRY.turn}`,
      }),
      setVar("set-phase", phase, 480, 400),
      getVar("get-origin", origin, 480, 560),
      gNode("place", "math.add", 720, 560),
      gNode("go", "transform.setLocation", 960, 400),
      gNode("self", "actor.getSelf", 960, 560),
      gNode("rotator", "struct.makeRotator", 960, 680, { "default:pitch": 0, "default:roll": 0 }),
      gNode("turn", "transform.setRotation", 1220, 400),
    ],
    edges: [
      gExec("begin", "set-origin"),
      gWire("placed", "out", "set-origin", "value"),
      gExec("tick", "set-phase"),
      gWire("get-phase", "value", "wave", "in_P"),
      gWire("tick", "deltaSeconds", "wave", "in_D"),
      gWire("wave", "out_Next", "set-phase", "value"),
      gExec("set-phase", "go"),
      gWire("get-origin", "value", "place", "a"),
      gWire("wave", "out_Offset", "place", "b"),
      gWire("place", "out", "go", "location"),
      gExec("go", "turn"),
      gWire("self", "out", "turn", "target"),
      gWire("wave", "out_Yaw", "rotator", "yaw"),
      gWire("rotator", "out", "turn", "rotation"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysFerry", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A Movement character that only stands: the ferry carries it and turns it. Begin Play asserts after a while that Get
 * Movement Base names the ferry, that it still stands where it did on it, that it has turned with it (Turn With Base), and
 * that being carried is no speed of its own.
 */
async function savePassenger(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const from = Math.hypot(PASSENGER.aside, PASSENGER.height);
  const components: SerializedComponent[] = [
    visual("prefab-body", "cylinder", { position: [0, -0.3, 0], scale: fitCylinder(0.8, 1.2), materialGuid: palette.instance }),
    visual("prefab-head", "sphere", { position: [0, 0.55, 0], scale: fit(0.6), materialGuid: palette.instance }),
    visual("prefab-visor", "box", { position: [0, 0.6, 0.28], scale: fit(0.4, 0.12, 0.15), materialGuid: palette.emissive }),
    comp("prefab-movement", "MovementComponent", {}, undefined, { name: "Movement" }),
  ];
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("wait", "timers.delay", 240, 0, { "default:duration": PASSENGER.checkSeconds }),
      gNode("base", "physics.getMovementBase", 480, 200),
      gNode("has-base", "debug.assertIsValid", 480, 0, { "default:message": "The Ferry Passenger stands on nothing" }),
      gNode("distance", "actor.getDistanceTo", 740, 200),
      gNode("near", "range.isFloatInRange", 980, 200, { "default:min": m(from - PASSENGER.slack), "default:max": m(from + PASSENGER.slack) }),
      gNode("assert-near", "debug.assert", 740, 0, { "default:message": "The ferry did not carry its passenger along" }),
      gNode("movement", "component.getNamed", 980, 340, { componentClassId: "MovementComponent", implicitSelf: true }),
      getComponentVar("speed", "MovementComponent", "speed", 1200, 340),
      gNode("still", "math.less", 1420, 340, { "default:b": 1 }),
      gNode("facing", "transform.getRotation", 740, 480),
      gNode("facing-yaw", "struct.breakRotator", 980, 480),
      gNode("base-facing", "transform.getRotation", 740, 620),
      gNode("base-yaw", "struct.breakRotator", 980, 620),
      gNode("yaw-off", "math.sub", 1200, 480),
      gNode("turned", "range.isFloatInRange", 1420, 480, { "default:min": -PASSENGER.slackDegrees, "default:max": PASSENGER.slackDegrees }),
      gNode("assert-turned", "debug.assert", 1200, 0, { "default:message": "The ferry did not turn its passenger with it" }),
      gNode("assert-still", "debug.assert", 1420, 0, { "default:message": "Being carried reads as a speed of the passenger's own" }),
      printString("heard", 1680, 0, "FT_PhysPassenger stood on FT_PhysFerry and was carried along"),
    ],
    edges: [
      gExec("begin", "wait"),
      gExec("wait", "has-base"),
      gWire("base", "component", "has-base", "object"),
      gExec("has-base", "assert-near"),
      gWire("base", "actor", "distance", "other"),
      gWire("distance", "distance", "near", "value"),
      gWire("near", "result", "assert-near", "condition"),
      gExec("assert-near", "assert-turned"),
      gWire("facing", "out", "facing-yaw", "in"),
      gWire("base", "actor", "base-facing", "target"),
      gWire("base-facing", "out", "base-yaw", "in"),
      gWire("facing-yaw", "yaw", "yaw-off", "a"),
      gWire("base-yaw", "yaw", "yaw-off", "b"),
      gWire("yaw-off", "out", "turned", "value"),
      gWire("turned", "result", "assert-turned", "condition"),
      gExec("assert-turned", "assert-still"),
      gWire("movement", "out", "speed", "target"),
      gWire("speed", "value", "still", "a"),
      gWire("still", "out", "assert-still", "condition"),
      gExec("assert-still", "heard"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysPassenger", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A Movement character that jumps off the ferry without any input and asserts in the air that it kept the ferry's speed
 * (Keep Base Velocity).
 */
async function saveJumper(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const components: SerializedComponent[] = [
    visual("prefab-body", "cylinder", { position: [0, -0.3, 0], scale: fitCylinder(0.8, 1.2), materialGuid: palette.surface }),
    visual("prefab-head", "sphere", { position: [0, 0.55, 0], scale: fit(0.6), materialGuid: palette.emissive }),
    comp("prefab-movement", "MovementComponent", { jumpSpeed: m(4) }, undefined, { name: "Movement" }),
  ];
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("stand", "timers.delay", 240, 0, { "default:duration": JUMPER.jumpSeconds }),
      gNode("movement", "component.getNamed", 480, 200, { componentClassId: "MovementComponent", implicitSelf: true }),
      componentCall("jump", 480, 0, "MovementComponent", movementFunction("Jump")),
      gNode("rise", "timers.delay", 740, 0, { "default:duration": JUMPER.lookSeconds }),
      getComponentVar("speed", "MovementComponent", "speed", 740, 200),
      gNode("kept", "range.isFloatInRange", 980, 200, { "default:min": m(JUMPER.least), "default:max": m(JUMPER.most) }),
      gNode("assert-kept", "debug.assert", 980, 0, { "default:message": "The Ferry Jumper did not keep the ferry's speed in the air" }),
      printString("heard", 1220, 0, "FT_PhysJumper jumped off FT_PhysFerry with its speed"),
    ],
    edges: [
      gExec("begin", "stand"),
      gWire("stand", "execOut", "jump", "exec"),
      gWire("movement", "out", "jump", "target"),
      gWire("jump", "then", "rise", "execIn"),
      gExec("rise", "assert-kept"),
      gWire("movement", "out", "speed", "target"),
      gWire("speed", "value", "kept", "value"),
      gWire("kept", "result", "assert-kept", "condition"),
      gExec("assert-kept", "heard"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysJumper", parentClass: "Actor", graph });
  return { ref, components };
}

/** Static trigger volume that launches whatever enters it straight up. */
async function saveLaunchPad(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const impulse = varMember(LAUNCH_IMPULSE_ID, "LaunchImpulse", "float", LAUNCH_IMPULSE, { category: "Launch Pad" });
  const components: SerializedComponent[] = [
    visual("prefab-plate", "box", { position: [0, 0.1, 0], scale: fit(2, 0.2, 2), materialGuid: palette.emissive }),
    body("prefab-body", "static"),
    collider(
      "prefab-trigger",
      { kind: "box", halfExtents: v3(1, 0.5, 1) },
      { isTrigger: true, layer: LAYER.trigger, renderInGame: true },
      tfm([0, 0.5, 0]),
      "Launch Trigger",
    ),
  ];
  const graph = classGraph({
    members: [impulse],
    components,
    actorDefaults: { generateOverlapEvents: true, eventTick: "disabled" },
    nodes: [
      gNode("overlap", "flow.event.beginOverlap", 0, 0, {
        componentId: "prefab-trigger",
        eventQualifier: "Launch Trigger",
        title: "Event On Begin Overlap (Launch Trigger)",
      }),
      getVar("get-impulse", impulse, 0, 180),
      gNode("up", "vector.make3", 240, 160, { "default:x": 0, "default:z": 0 }),
      gNode("launch", "physics.addImpulse", 480, 0, { "default:strength": 1 }),
    ],
    edges: [
      gExec("overlap", "launch"),
      gWire("overlap", "instigator", "launch", "target"),
      gWire("get-impulse", "value", "up", "y"),
      gWire("up", "out", "launch", "impulse"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysLaunchPad", parentClass: "Actor", graph });
  return { ref, components };
}

/** Kinematic paddle: Tick yaws the actor, which drives the kinematic body into dynamic bodies. */
async function saveSweeper(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const spinRate = varMember("ft-phys-var-spin-rate", "SpinRate", "float", 45, { category: "Sweeper" });
  const components: SerializedComponent[] = [
    visual("prefab-hub", "cylinder", { position: [0, 0, 0], scale: fitCylinder(0.5, 0.7), materialGuid: palette.surface }),
    visual("prefab-arm", "box", { scale: fit(SWEEPER_ARM, 0.3, 0.3), materialGuid: palette.emissive }),
    body("prefab-body", "kinematic"),
    collider("prefab-arm-collider", { kind: "box", halfExtents: v3(SWEEPER_ARM / 2, 0.15, 0.15) }),
  ];
  const graph = classGraph({
    members: [spinRate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-spin-rate", spinRate, 0, 160),
      gNode("degrees", "math.mul", 240, 120),
      gNode("yaw", "struct.makeRotator", 460, 120, { "default:pitch": 0, "default:roll": 0 }),
      gNode("self", "actor.getSelf", 240, 300),
      gNode("current", "transform.getRotation", 460, 300),
      gNode("combine", "rotator.combine", 700, 200),
      gNode("turn", "transform.setRotation", 940, 0),
    ],
    edges: [
      gExec("tick", "turn"),
      gWire("tick", "deltaSeconds", "degrees", "a"),
      gWire("get-spin-rate", "value", "degrees", "b"),
      gWire("degrees", "out", "yaw", "yaw"),
      gWire("self", "out", "current", "target"),
      gWire("self", "out", "turn", "target"),
      gWire("current", "out", "combine", "a"),
      gWire("yaw", "out", "combine", "b"),
      gWire("combine", "out", "turn", "rotation"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysSweeper", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A spring in Event Physics Tick: before every physics step it pushes its weightless ball toward a height that bobs
 * about the one it spawned at (`RestHeight + Amplitude × sin(Phase × BobRate)`, Phase advancing by the step's Delta
 * Seconds), with Add Force of `Stiffness × offset - Damping × vertical speed`. Each run reads the true pose the last
 * step left and pushes for one step, so the ball takes the same path at any frame rate, and the display blend between
 * steps shows it moving smoothly. Event Tick counts frames; after `SPRING_REPORT_STEPS` Event Physics Ticks it prints
 * how many frames that took, once (one per Step headless, so the gate's line is fixed).
 */
async function saveSpring(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const category = { category: "Spring" };
  const stiffness = varMember("ft-phys-var-spring-stiffness", "Stiffness", "float", SPRING_STIFFNESS, category);
  const damping = varMember("ft-phys-var-spring-damping", "Damping", "float", SPRING_DAMPING, category);
  const amplitude = varMember("ft-phys-var-spring-amplitude", "Amplitude", "float", SPRING_AMPLITUDE, category);
  const bobRate = varMember("ft-phys-var-spring-bob-rate", "BobRate", "float", SPRING_BOB_RATE, category);
  const rest = varMember("ft-phys-var-spring-rest", "RestHeight", "float", 0, category);
  const phase = varMember("ft-phys-var-spring-phase", "Phase", "float", 0, category);
  const steps = varMember("ft-phys-var-spring-steps", "PhysicsSteps", "float", 0, category);
  const frames = varMember("ft-phys-var-spring-frames", "Frames", "float", 0, category);
  const radius = 0.35;
  const components: SerializedComponent[] = [
    visual("prefab-ball", "sphere", { scale: fit(radius * 2), materialGuid: palette.emissive }),
    body("prefab-body", "dynamic", { mass: 1, gravityScale: 0, linearDamping: 0, angularDamping: 0.5 }),
    collider("prefab-collider", { kind: "sphere", radius }, { layer: LAYER.dynamic }),
  ];
  const graph = classGraph({
    members: [stiffness, damping, amplitude, bobRate, rest, phase, steps, frames],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("spawn-location", "transform.getLocation", 0, 160),
      gNode("spawn-height", "vector.break3", 240, 160),
      setVar("set-rest", rest, 480, 0),
      gNode("tick", "flow.event.tick", 0, 400),
      getVar("get-frames", frames, 0, 560),
      gNode("next-frames", "math.add", 240, 560, { "default:b": 1 }),
      setVar("set-frames", frames, 480, 400),
      gNode("physics-tick", "flow.event.physicsTick", 0, 800),
      getVar("get-phase", phase, 0, 960),
      gNode("next-phase", "math.add", 240, 960),
      setVar("set-phase", phase, 480, 800),
      getVar("get-steps", steps, 480, 1100),
      gNode("next-steps", "math.add", 700, 1100, { "default:b": 1 }),
      setVar("set-steps", steps, 720, 800),
      gNode("location", "transform.getLocation", 720, 1260),
      gNode("height", "vector.break3", 940, 1260),
      gNode("velocity", "physics.getLinearVelocity", 720, 1420),
      gNode("speed", "vector.break3", 940, 1420),
      getVar("get-stiffness", stiffness, 940, 1580),
      getVar("get-damping", damping, 940, 1680),
      getVar("get-amplitude", amplitude, 940, 1780),
      getVar("get-bob-rate", bobRate, 940, 1880),
      getVar("get-rest", rest, 940, 1980),
      gNode("spring-force", "math.expression", 1200, 1260, {
        formula: "Force = vec3(0, K * (Rest + A * sin(P * W) - Y) - C * V, 0)",
      }),
      gNode("push", "physics.addForce", 1460, 800),
      gNode("reported", "math.equals", 1460, 1100, { "default:b": SPRING_REPORT_STEPS }),
      gNode("report-branch", "flow.branch", 1700, 800),
      gNode("report-text", "string.format", 1700, 1100, {
        "default:format": `FT_PhysSpring ran {steps} Event Physics Ticks over {frames} frames`,
      }),
      printString("report", 1960, 800, ""),
    ],
    edges: [
      gExec("begin", "set-rest"),
      gWire("spawn-location", "out", "spawn-height", "in"),
      gWire("spawn-height", "y", "set-rest", "value"),
      gExec("tick", "set-frames"),
      gWire("get-frames", "value", "next-frames", "a"),
      gWire("next-frames", "out", "set-frames", "value"),
      gExec("physics-tick", "set-phase"),
      gWire("get-phase", "value", "next-phase", "a"),
      gWire("physics-tick", "deltaSeconds", "next-phase", "b"),
      gWire("next-phase", "out", "set-phase", "value"),
      gExec("set-phase", "set-steps"),
      gWire("get-steps", "value", "next-steps", "a"),
      gWire("next-steps", "out", "set-steps", "value"),
      gExec("set-steps", "push"),
      gWire("location", "out", "height", "in"),
      gWire("velocity", "velocity", "speed", "in"),
      gWire("get-stiffness", "value", "spring-force", "in_K"),
      gWire("get-damping", "value", "spring-force", "in_C"),
      gWire("get-amplitude", "value", "spring-force", "in_A"),
      gWire("get-bob-rate", "value", "spring-force", "in_W"),
      gWire("get-rest", "value", "spring-force", "in_Rest"),
      gWire("set-phase", "out", "spring-force", "in_P"),
      gWire("height", "y", "spring-force", "in_Y"),
      gWire("speed", "y", "spring-force", "in_V"),
      gWire("spring-force", "out_Force", "push", "force"),
      gExec("push", "report-branch"),
      gWire("set-steps", "out", "reported", "a"),
      gWire("reported", "out", "report-branch", "condition"),
      gWire("report-branch", "true", "report", "execIn"),
      gWire("set-steps", "out", "report-text", "arg:steps"),
      gWire("get-frames", "value", "report-text", "arg:frames"),
      gWire("report-text", "out", "report", "inString"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysSpring", parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * A pillar whose `FT_MatEmissive` glow sweeps up and down every 4 s: Event Tick adds Delta Seconds × Rate to Phase
 * and sets the mesh's Emissive Strength from it with Set Material Float Parameter, every frame. At any refresh rate
 * the glow changes by the same amount per second and as smoothly as frames come, so a device shows whether
 * script-set values keep up with the display. Nothing prints.
 */
async function saveTickMeter(ctx: FeatureTestContext, palette: Palette): Promise<PlacedClass> {
  const phase = varMember("ft-phys-var-meter-phase", "Phase", "float", 0, { category: "Meter" });
  const rate = varMember("ft-phys-var-meter-rate", "Rate", "float", FEATURE_TEST_FRAME_METER_RATE, { category: "Meter" });
  const components: SerializedComponent[] = [
    visual("prefab-pillar", "box", { position: [0, 0.8, 0], scale: fit(0.6, 1.6, 0.6), materialGuid: palette.emissive }),
  ];
  const graph = classGraph({
    members: [phase, rate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-phase", phase, 0, 160),
      getVar("get-rate", rate, 0, 260),
      gNode("sweep", "math.expression", 240, 160, { formula: FEATURE_TEST_FRAME_METER_FORMULA }),
      gNode("glow", "math.expression", 480, 260, { formula: "Strength = 0.5 + 4 * Fill" }),
      setVar("set-phase", phase, 480, 0),
      gNode("pillar", "component.getNamed", 480, 400, { componentClassId: "MeshComponent", implicitSelf: true }),
      getComponentVar("material", "MeshComponent", "materialObject", 720, 400),
      gNode("set-glow", "material.setFloatParameter", 960, 0, { "default:name": "Emissive Strength" }),
    ],
    edges: [
      gExec("tick", "set-phase"),
      gExec("set-phase", "set-glow"),
      gWire("get-phase", "value", "sweep", "in_P"),
      gWire("tick", "deltaSeconds", "sweep", "in_D"),
      gWire("get-rate", "value", "sweep", "in_Rate"),
      gWire("sweep", "out_Next", "set-phase", "value"),
      gWire("sweep", "out_Fill", "glow", "in_Fill"),
      gWire("pillar", "out", "material", "target"),
      gWire("material", "value", "set-glow", "material"),
      gWire("glow", "out_Strength", "set-glow", "value"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysTickMeter", parentClass: "Actor", graph });
  return { ref, components };
}

/** Where `cabin-fence` stands (zone-local metres) and how large: its lower rail is 0.4 to 0.8 m up, 0.2 m thick. */
const FENCE = { x: 9.7, z: 7.5, scale: 4 } as const;

/**
 * Where `FT_PhysQueryProbe` looks (zone-local metres): straight down onto the Ramp Bumper (a static box whose top is
 * 0.6 m up) and onto the Collision Mesh Present (the box of its lid's `UBX_` mesh), across the Collision Parts Fence
 * under and at its lower rail, and around the Dynamic Stack, whose 15 boxes have not moved yet when Begin Play runs.
 */
const QUERY = {
  bumper: { x: -2.4, z: -7.5, top: 0.6, from: 3, to: -1 },
  // `present-a-cube`'s lid reaches 0.5707 m, drawn three times as large; half a metre aside is clear of the crate on it.
  present: { x: 3.5, z: -4, scale: 3, lid: 0.5707, aside: 0.5, from: 3, to: 1 },
  fence: { under: 0.2, rail: 0.6, reach: 1, thickness: 0.2 },
  stack: { center: [-8, 1.9, 0] as Vec3, halfSize: [2.2, 1.9, 0.4] as Vec3, boxes: 15 },
} as const;

/**
 * Physics queries in Play, checked on Begin Play: Line Trace down onto the static Ramp Bumper (Static channel) hits it
 * at its top, Distance 2.4 m, and onto the Collision Mesh Present, whose collision came from its file; the Collision
 * Parts Fence, whose collision did too, is free under its lower rail and solid at it; Box Overlap Actors around the
 * Dynamic Stack (Dynamic channel) counts its 15 boxes. It prints a line the scene check requires. Logic only: it draws
 * nothing.
 */
async function saveQueryProbe(ctx: FeatureTestContext): Promise<PlacedClass> {
  const point = (x: number, y: number, z: number) => {
    const [px, py, pz] = zonePoint("physics", [x, y, z]);
    return { x: px, y: py, z: pz };
  };
  const { bumper, present, fence, stack } = QUERY;
  const acrossFence = (height: number) => ({
    "default:start": point(FENCE.x, height, FENCE.z + fence.reach),
    "default:end": point(FENCE.x, height, FENCE.z - fence.reach),
    "default:channel": "Static",
    "default:drawDebug": false,
  });
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("trace", "physics.lineTrace", 240, 0, {
        "default:start": point(bumper.x, bumper.from, bumper.z),
        "default:end": point(bumper.x, bumper.to, bumper.z),
        "default:channel": "Static",
        "default:drawDebug": false,
      }),
      gNode("assert-hit", "debug.assert", 500, 0, { "default:message": "Line Trace missed the Ramp Bumper" }),
      // Distance in centimetres, rounded: the physics engine works in single precision.
      gNode("distance-cm", "math.mul", 500, 300, { "default:b": 100 / m(1) }),
      gNode("distance-rounded", "math.round", 740, 300),
      gNode("assert-distance", "debug.assertEqual", 760, 0, {
        "default:expected": Math.round((bumper.from - bumper.top) * 100), "default:message": "Line Trace hit the Ramp Bumper at the wrong Distance",
      }),
      gNode("present-trace", "physics.lineTrace", 240, 600, {
        "default:start": point(present.x + present.aside, present.from, present.z),
        "default:end": point(present.x + present.aside, present.to, present.z),
        "default:channel": "Static",
        "default:drawDebug": false,
      }),
      gNode("present-cm", "math.mul", 500, 900, { "default:b": 100 / m(1) }),
      gNode("present-rounded", "math.round", 740, 900),
      gNode("assert-present", "debug.assertEqual", 760, 600, {
        "default:expected": Math.round((present.from - present.lid * present.scale) * 100),
        "default:message": "Line Trace did not hit the Collision Mesh Present on the box its file gives its lid",
      }),
      gNode("fence-under", "physics.lineTrace", 240, 1200, acrossFence(fence.under)),
      gNode("fence-free", "boolean.not", 500, 1500),
      gNode("assert-free", "debug.assert", 500, 1200, { "default:message": "The Collision Parts Fence is closed under its lower rail" }),
      gNode("fence-rail", "physics.lineTrace", 760, 1200, acrossFence(fence.rail)),
      gNode("rail-cm", "math.mul", 1020, 1500, { "default:b": 100 / m(1) }),
      gNode("rail-rounded", "math.round", 1260, 1500),
      gNode("assert-rail", "debug.assertEqual", 1280, 1200, {
        "default:expected": Math.round((fence.reach - fence.thickness / 2) * 100),
        "default:message": "Line Trace did not hit the Collision Parts Fence at its lower rail",
      }),
      gNode("overlap", "physics.boxOverlap", 1020, 0, {
        "default:center": point(...stack.center),
        "default:halfSize": { x: m(stack.halfSize[0]), y: m(stack.halfSize[1]), z: m(stack.halfSize[2]) },
        "default:channel": "Dynamic",
      }),
      gNode("assert-overlap", "debug.assertEqual", 1280, 0, {
        "default:expected": stack.boxes, "default:message": "Box Overlap Actors did not count the Dynamic Stack's boxes",
      }),
      printString("heard", 1540, 0, `FT_PhysQueryProbe traced the Ramp Bumper and overlapped ${stack.boxes} stack boxes`),
    ],
    edges: [
      gExec("begin", "trace"),
      gExec("trace", "assert-hit"),
      gExec("assert-hit", "assert-distance"),
      gExec("assert-distance", "present-trace"),
      gExec("present-trace", "assert-present"),
      gExec("assert-present", "fence-under"),
      gExec("fence-under", "assert-free"),
      gExec("assert-free", "fence-rail"),
      gExec("fence-rail", "assert-rail"),
      gExec("assert-rail", "overlap"),
      gExec("overlap", "assert-overlap"),
      gExec("assert-overlap", "heard"),
      gWire("trace", "hit", "assert-hit", "condition"),
      gWire("trace", "distance", "distance-cm", "a"),
      gWire("distance-cm", "out", "distance-rounded", "in"),
      gWire("distance-rounded", "out", "assert-distance", "actual"),
      gWire("present-trace", "distance", "present-cm", "a"),
      gWire("present-cm", "out", "present-rounded", "in"),
      gWire("present-rounded", "out", "assert-present", "actual"),
      gWire("fence-under", "hit", "fence-free", "in"),
      gWire("fence-free", "out", "assert-free", "condition"),
      gWire("fence-rail", "distance", "rail-cm", "a"),
      gWire("rail-cm", "out", "rail-rounded", "in"),
      gWire("rail-rounded", "out", "assert-rail", "actual"),
      gWire("overlap", "count", "assert-overlap", "actual"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: "FT_PhysQueryProbe", parentClass: "Actor", graph });
  return { ref, components: [] };
}

// ---------------------------------------------------------------------------
// Main scene: Physics zone (bodies, colliders, layers, trigger, kinematic)

function zoneAdder(ctx: FeatureTestContext, zone: FeatureTestZoneId) {
  return (next: SerializedActor) => ctx.addActor(next, { zone });
}

/** 3 × 3 cells (centres x −8 / 0 / 8, z −7.5 / 0 / 7.5), each captioned at its front edge. */
function placeBodiesZone(ctx: FeatureTestContext, refs: PhysicsRefs, palette: Palette): void {
  const zone = ctx.zone("physics");
  const at = zone.at;
  const add = zoneAdder(ctx, "physics");
  const font = ctx.assets.fonts.facetype || null;
  zone.floor();
  const label = (id: string, x: number, z: number, text: string) =>
    add(caption(`ft-phys-caption-${id}`, `${text} Caption`, at(x, 0.3, z - 3.4), text, font));

  // Collider shapes: one dynamic body per primitive and hull, tumbling onto the floor.
  label("shapes", -8, -7.5, "Collider Shapes");
  add(rigidActor("ft-phys-shape-box", "Box Collider Body", tf(at(-10.5, 2.5, -9.5), { rotationDeg: [25, 0, 35] }), {
    motion: "dynamic",
    shape: { kind: "box", halfExtents: v3(0.5, 0.5, 0.5) },
    visuals: [visual("ft-phys-shape-box-mesh", "box", { scale: fit(1), materialGuid: palette.surface })],
    collider: { friction: 0.6, restitution: 0.1, layer: LAYER.dynamic },
  }));
  add(rigidActor("ft-phys-shape-capsule", "Capsule Collider Body", tf(at(-8, 2.5, -9.5), { rotationDeg: [0, 0, 70] }), {
    motion: "dynamic",
    shape: { kind: "capsule", radius: 0.4, halfHeight: 0.5 },
    visuals: [
      visual("ft-phys-shape-capsule-mesh", "cylinder", { scale: fitCylinder(0.8, 1), materialGuid: palette.instance }),
      visual("ft-phys-shape-capsule-cap-top", "sphere", { position: [0, 0.5, 0], scale: fit(0.8), materialGuid: palette.instance }),
      visual("ft-phys-shape-capsule-cap-bottom", "sphere", { position: [0, -0.5, 0], scale: fit(0.8), materialGuid: palette.instance }),
    ],
    collider: { layer: LAYER.dynamic, renderInGame: true },
  }));
  add(rigidActor("ft-phys-shape-convex", "Convex Hull Body", tf(at(-5.5, 2.5, -9.5), { rotationDeg: [0, 0, 80] }), {
    motion: "dynamic",
    shape: { kind: "convex", points: hexPrismPoints(0.5, 0.75) },
    visuals: [visual("ft-phys-shape-convex-mesh", "cylinder", { materialGuid: palette.surface })],
    body: { mass: 2 },
    collider: { layer: LAYER.dynamic, renderInGame: true },
  }));
  add(ball("ft-phys-shape-bouncy", "Bouncy Sphere", at(-10, 6, -5.5), 0.5, {
    materialGuid: palette.emissive,
    collider: { restitution: 0.9 },
  }));
  add(rigidActor("ft-phys-shape-cylinder", "Cylinder Collider Body", tf(at(-6.5, 2, -5.5), { rotationDeg: [0, 0, 15] }), {
    motion: "dynamic",
    shape: { kind: "cylinder", radius: 0.5, height: 1.5 },
    visuals: [visual("ft-phys-shape-cylinder-mesh", "cylinder", { materialGuid: palette.instance })],
    collider: { restitution: 0.2, layer: LAYER.dynamic },
  }));

  // Axis locks: a dynamic box with Lock Position Y and Lock Rotation X and Z hangs where it is placed and never tips.
  label("locks", -3.5, -4, "Axis Locks");
  add(rigidActor("ft-phys-axis-lock", "Axis Lock Box", tf(at(-3.5, 2, -4)), {
    motion: "dynamic",
    shape: { kind: "box", halfExtents: v3(0.4, 0.4, 0.4) },
    visuals: [visual("ft-phys-axis-lock-mesh", "box", { scale: fit(0.8), materialGuid: palette.emissive })],
    body: { lockPositionY: true, lockRotationX: true, lockRotationZ: true },
    collider: { layer: LAYER.dynamic },
  }));

  // Collision from the file: the present's meshes named UBX_ are its box Colliders; a dynamic crate lands on the lid.
  const { present } = QUERY;
  label("collision-mesh", present.x, present.z, "Collision Meshes");
  add(actor("ft-phys-present", "Collision Mesh Present", tf(at(present.x, 0, present.z), { scale: [present.scale, present.scale, present.scale] }), [
    meshComp("ft-phys-present-mesh", "box", { collision: "simple", assetGuid: requireRef(ctx.assets.collisionPresent, "the collision present Model") }),
  ]));
  add(rigidActor("ft-phys-present-crate", "Present Crate", tf(at(present.x, 2.4, present.z)), {
    motion: "dynamic",
    shape: { kind: "box", halfExtents: v3(0.2, 0.2, 0.2) },
    visuals: [visual("ft-phys-present-crate-mesh", "box", { scale: fit(0.4), materialGuid: palette.instance })],
    collider: { layer: LAYER.dynamic },
  }));

  // Friction: a 20° static ramp; the frictionless box slides into the bumper, the grippy one stays.
  label("ramp", 0, -7.5, "Friction Ramp");
  const slope = 20;
  const sin = Math.sin((slope * Math.PI) / 180);
  const cos = Math.cos((slope * Math.PI) / 180);
  const rampCenter: Vec3 = [0, 0.78, -7.5];
  add(staticBlock("ft-phys-ramp", "Friction Ramp", at(...rampCenter), [4, 0.2, 2.4], {
    rotationDeg: [0, 0, slope],
    materialGuid: palette.surface,
  }));
  add(staticBlock("ft-phys-ramp-bumper", "Ramp Bumper", at(-2.4, 0.3, -7.5), [0.3, 0.6, 2.4]));
  // On the slope surface 1.1 m up from the middle, 2 cm above it.
  const lift = 0.1 + 0.375 + 0.02;
  const slopeX = round(rampCenter[0] - lift * sin + 1.1 * cos);
  const slopeY = round(rampCenter[1] + lift * cos + 1.1 * sin);
  for (const [id, name, z, friction] of [
    ["ft-phys-ramp-slider", "Frictionless Slider", -8.1, 0],
    ["ft-phys-ramp-sticker", "High Friction Sticker", -6.9, 1],
  ] as const) {
    add(rigidActor(id, name, tf(at(slopeX, slopeY, z), { rotationDeg: [0, 0, slope] }), {
      motion: "dynamic",
      shape: { kind: "box", halfExtents: v3(0.375, 0.375, 0.375) },
      visuals: [visual(`${id}-mesh`, "box", { scale: fit(0.75), materialGuid: friction === 0 ? palette.emissive : palette.instance })],
      collider: { friction, layer: LAYER.dynamic },
    }));
  }

  // Static triangle mesh: a V trough the ball rolls back and forth in.
  label("trough", 8, -7.5, "Triangle Mesh Trough");
  const slant = Math.atan2(TROUGH_DEPTH, TROUGH_HALF_WIDTH);
  const plankLength = round(Math.hypot(TROUGH_HALF_WIDTH, TROUGH_DEPTH));
  const plank = (side: -1 | 1) => visual(`ft-phys-trough-plank-${side < 0 ? "left" : "right"}`, "box", {
    position: [round(side * (TROUGH_HALF_WIDTH / 2 + 0.03 * Math.sin(slant))), round(TROUGH_DEPTH / 2 - 0.03 * Math.cos(slant)), 0],
    rotationDeg: [0, 0, round((side * slant * 180) / Math.PI)],
    scale: fit(plankLength, 0.06, 2),
    materialGuid: palette.surface,
  });
  add(rigidActor("ft-phys-trough", "Triangle Mesh Trough", tf(at(8, 0, -7.5)), {
    motion: "static",
    shape: TROUGH_SHAPE,
    visuals: [plank(-1), plank(1)],
    collider: { renderInGame: true },
  }));
  const rollX = -2.4;
  const rollRadius = 0.3;
  add(ball("ft-phys-trough-ball", "Trough Ball", at(round(8 + rollX + (rollRadius + 0.03) * Math.sin(slant)),
    round((-rollX / TROUGH_HALF_WIDTH) * TROUGH_DEPTH + (rollRadius + 0.03) * Math.cos(slant)), -7.5), rollRadius, {
    materialGuid: palette.emissive,
  }));

  // Stack: settling pyramid of simple-collision boxes (no explicit Collider needed).
  label("stack", -8, 0, "Dynamic Stack");
  for (let level = 0, index = 1; level < PYRAMID_LEVELS; level += 1) {
    const count = PYRAMID_LEVELS - level;
    for (let column = 0; column < count; column += 1, index += 1) {
      const id = `ft-phys-stack-${String(index).padStart(2, "0")}`;
      add(actor(id, `Stack Box ${index}`,
        tf(at(round(-8 + (column - (count - 1) / 2) * 0.8), round(0.385 + level * 0.77), 0), { scale: [0.5, 0.5, 0.5] }),
        [
          meshComp(`${id}-mesh`, "box", { collision: "simple", materialGuid: index % 2 ? palette.surface : palette.instance }),
          body(`${id}-body`, "dynamic"),
        ]));
    }
  }

  // Gravity scale and damping: a balloon floats up to a ceiling, a damped drop sinks slowly.
  label("gravity", 0, 0, "Gravity and Damping");
  add(staticBlock("ft-phys-ceiling", "Balloon Ceiling", at(-1.5, 5.5, 0), [2.5, 0.3, 2.5], { materialGuid: palette.surface }));
  add(ball("ft-phys-balloon", "Negative Gravity Balloon", at(-1.5, 1.2, 0), 0.6, {
    materialGuid: palette.translucent,
    body: { mass: 0.5, gravityScale: -0.3, linearDamping: 0.6, angularDamping: 0.5 },
  }));
  add(ball("ft-phys-damped", "Damped Drop", at(1.5, 6, 0), 0.4, {
    materialGuid: palette.instance,
    body: { linearDamping: 4, angularDamping: 2 },
  }));

  // Collision Presets: the Ghost wall blocks the Dynamic ball; the Ghost Pass ball overlaps it and falls through.
  label("layers", 8, 0, "Collision Layers");
  add(rigidActor("ft-phys-ghost-wall", "Ghost Layer Wall", tf(at(8, 1.5, 0)), {
    motion: "static",
    shape: { kind: "box", halfExtents: v3(1, 1.5, 1) },
    visuals: [visual("ft-phys-ghost-wall-mesh", "box", { scale: fit(2, 3, 2), materialGuid: palette.translucent })],
    collider: { layer: LAYER.ghost },
  }));
  add(ball("ft-phys-ghost-pass", "Ghost Pass Ball", at(7.6, 6, 0), 0.35, {
    materialGuid: palette.emissive,
    collider: { collisionPreset: GHOST_PASS_PRESET },
  }));
  add(ball("ft-phys-ghost-blocked", "Ghost Blocked Ball", at(8.4, 6.5, 0), 0.35, { materialGuid: palette.instance }));

  // Trigger: the launch pad's overlap event launches the ball on every entry.
  label("trigger", -8, 7.5, "Trigger Launch Pad");
  add(classActor(refs.launchPad, "ft-phys-launch-pad", "Launch Pad", tf(at(-8, 0, 7.5))));
  add(ball("ft-phys-launch-ball", "Launch Ball", at(-8, 4, 7.5), 0.35, { materialGuid: palette.surface }));

  // Frame and physics ticks: a pillar whose glow Event Tick drives from Delta Seconds, a ball an Event Physics Tick
  // spring bobs, and a plain stack with a box dropped onto it, side by side for judging smoothness on a device.
  label("ticks", -3, 7.5, "Frame and Physics Ticks");
  add(classActor(refs.tickMeter, "ft-phys-tick-meter", "Delta Seconds Meter", tf(at(-4.5, 0, 7.5))));
  // Logic only: its queries look at the Ramp Bumper and the Dynamic Stack.
  add(classActor(refs.queryProbe, "ft-phys-query-probe", "Physics Query Probe", tf(at(-2.4, 0, -4))));
  add(classActor(refs.spring, "ft-phys-spring", "Physics Tick Spring", tf(at(-3, 2.2, 7.5))));
  for (const [index, y] of [[1, 0.385], [2, 1.155], [3, 4.5]] as const) {
    const id = `ft-phys-tick-box-${index}`;
    add(actor(id, index === 3 ? "Dropped Tick Box" : `Tick Stack Box ${index}`, tf(at(-1.5, y, 7.5), { scale: [0.5, 0.5, 0.5] }), [
      meshComp(`${id}-mesh`, "box", { collision: "simple", materialGuid: index === 3 ? palette.emissive : palette.instance }),
      body(`${id}-body`, "dynamic"),
    ]));
  }
  // `possess "Tick Showcase Camera"` frames the three from the front, to judge them on a device.
  const tickView = at(-3, 2.6, 3);
  add(actor("ft-phys-tick-camera", "Tick Showcase Camera", tf(tickView, { rotation: lookAtRotation(tickView, at(-3, 1.4, 7.5)) }), [
    comp("ft-phys-tick-camera-cam", "CameraComponent", { fieldOfView: 60, farClip: m(60) }),
  ]));

  // Kinematic: a scripted sweeper stirs balls inside a static triangle-mesh ring.
  // Captioned 0.5 m further forward so the text clears the ring wall.
  label("kinematic", 4, 7, "Kinematic Sweeper");
  add(classActor(refs.sweeper, "ft-phys-sweeper", "Kinematic Sweeper", tf(at(4, 0.35, 7.5))));
  const ringSegments = 16;
  const ringPlanks: SerializedComponent[] = [];
  for (let index = 0; index < ringSegments; index += 1) {
    const angle = ((index + 0.5) / ringSegments) * Math.PI * 2;
    const radius = SWEEPER_RING_RADIUS + 0.05;
    ringPlanks.push(visual(`ft-phys-sweeper-ring-plank-${String(index + 1).padStart(2, "0")}`, "box", {
      position: [round(radius * Math.cos(angle)), 0.4, round(radius * Math.sin(angle))],
      rotationDeg: [0, round(-((angle * 180) / Math.PI + 90)), 0],
      scale: fit(round(2 * SWEEPER_RING_RADIUS * Math.sin(Math.PI / ringSegments) + 0.04), 0.8, 0.1),
      materialGuid: palette.surface,
    }));
  }
  add(rigidActor("ft-phys-sweeper-ring", "Sweeper Ring Wall", tf(at(4, 0, 7.5)), {
    motion: "static",
    shape: ringWallShape(SWEEPER_RING_RADIUS, 0.8, ringSegments),
    visuals: ringPlanks,
    collider: { renderInGame: true },
  }));
  for (let index = 0; index < 4; index += 1) {
    const angle = ((45 + index * 90) * Math.PI) / 180;
    add(ball(`ft-phys-sweeper-ball-${index + 1}`, `Sweeper Ball ${index + 1}`,
      at(round(4 + 1.8 * Math.cos(angle)), 0.32, round(7.5 + 1.8 * Math.sin(angle))), 0.3, {
        materialGuid: index % 2 ? palette.emissive : palette.instance,
        body: { mass: 0.5 },
      }));
  }

  // Collision from the file, a hull for each part: the fence's posts and rails touch, and still the small ball rolls
  // down the ramp and under the rails. The large one stops at them.
  const { x: fenceX, z: fenceZ, scale: fenceScale } = FENCE;
  label("collision-parts", fenceX, fenceZ, "Collision Parts");
  // The file's fence stands 0.55 m beside and 0.95 m before its origin.
  add(actor("ft-phys-fence", "Collision Parts Fence", tf(at(round(fenceX - 0.55 * fenceScale), 0, round(fenceZ - 0.95 * fenceScale)), { scale: [fenceScale, fenceScale, fenceScale] }), [
    meshComp("ft-phys-fence-mesh", "box", { collision: "simple", assetGuid: requireRef(ctx.assets.models["cabin-fence"], "the cabin-fence Model") }),
  ]));
  add(staticBlock("ft-phys-fence-ramp", "Fence Ramp", at(fenceX, 0.43, fenceZ + 2.4), [2.4, 0.1, 2.4], { rotationDeg: [-20, 0, 0], materialGuid: palette.surface }));
  add(ball("ft-phys-fence-ball-small", "Small Fence Ball", at(fenceX - 0.6, 0.9, fenceZ + 3), 0.15, { materialGuid: palette.emissive }));
  add(ball("ft-phys-fence-ball-large", "Large Fence Ball", at(fenceX + 0.6, 1.1, fenceZ + 3), 0.35, { materialGuid: palette.instance }));
  add(staticBlock("ft-phys-fence-stop", "Fence Ball Stop", at(fenceX, 0.15, fenceZ - 1.7), [3, 0.3, 0.2]));
}

// ---------------------------------------------------------------------------
// Main scene: Constraints and Movement zone

function placeMovementZone(ctx: FeatureTestContext, refs: PhysicsRefs, palette: Palette): void {
  const zone = ctx.zone("movement");
  const at = zone.at;
  const add = zoneAdder(ctx, "movement");
  const font = ctx.assets.fonts.facetype || null;
  const mannequin = requireRef(ctx.assets.mannequin.modelGuid, "the Mannequin Model");
  zone.floor();
  const label = (id: string, x: number, z: number, text: string) =>
    add(caption(`ft-phys-caption-${id}`, `${text} Caption`, at(x, 0.3, z - 3.4), text, font));
  const pivot = (id: string, name: string, position: Vec3) =>
    ball(id, name, position, 0.15, { motion: "static", collider: { layer: LAYER.default }, materialGuid: palette.surface });

  // Ball-socket pendulum swinging in the XY plane (no damping: continuous motion).
  label("pendulum", -9.5, -7.5, "Ball Socket Pendulum");
  add(pivot("ft-phys-pendulum-pivot", "Pendulum Pivot", at(-9.5, 6, -8)));
  add(ball("ft-phys-pendulum-bob", "Pendulum Bob", at(-7.5, 6, -8), 0.375, {
    materialGuid: palette.emissive,
    body: { mass: 2 },
    extra: [joint("ft-phys-pendulum-joint", "ballSocket", "ft-phys-pendulum-pivot", {
      anchorA: v3(-2, 0, 0),
      anchorB: v3(0, 0, 0),
    })],
  }));

  // Distance rod: the bob keeps exactly 3 m from its pivot.
  label("distance", -1.5, -7.5, "Distance Rod");
  add(pivot("ft-phys-distance-pivot", "Distance Pivot", at(-1.5, 6, -8)));
  add(ball("ft-phys-distance-bob", "Distance Bob", at(1.5, 6, -8), 0.375, {
    materialGuid: palette.instance,
    extra: [joint("ft-phys-distance-joint", "distance", "ft-phys-distance-pivot", { distance: 3 })],
  }));

  // Hinge about Z with ±60° limits: the flap drops and stops at the limit.
  label("hinge", 7, -7.5, "Hinge With Limits");
  add(rigidActor("ft-phys-hinge-post", "Hinge Post", tf(at(5.5, 4, -8)), {
    motion: "static",
    shape: { kind: "box", halfExtents: v3(0.2, 0.2, 0.2) },
    visuals: [visual("ft-phys-hinge-post-mesh", "box", { scale: fit(0.4), materialGuid: palette.surface })],
  }));
  add(rigidActor("ft-phys-hinge-flap", "Hinge Flap", tf(at(6.7, 4, -8)), {
    motion: "dynamic",
    shape: { kind: "box", halfExtents: v3(1, 0.1, 0.3) },
    visuals: [visual("ft-phys-hinge-flap-mesh", "box", { scale: fit(2, 0.2, 0.6), materialGuid: palette.emissive })],
    collider: { layer: LAYER.dynamic },
    extra: [joint("ft-phys-hinge-joint", "hinge", "ft-phys-hinge-post", {
      anchorA: v3(-1, 0, 0),
      anchorB: v3(0.2, 0, 0),
      axisA: v3(0, 0, 1),
      axisB: v3(0, 0, 1),
      referenceAxisA: v3(1, 0, 0),
      referenceAxisB: v3(1, 0, 0),
      limitsEnabled: true,
      minAngle: -60,
      maxAngle: 60,
    })],
  }));

  // Ball-socket chain released horizontally (perf knob CHAIN_LINKS).
  label("chain", -8, 0, "Ball Socket Chain");
  for (const link of chainActors({
    id: "ft-phys-chain",
    name: "Chain",
    anchor: at(-8, 7, 0),
    step: [0.5, 0, 0],
    links: CHAIN_LINKS,
    radius: 0.2,
    materialGuid: palette.instance,
  })) add(link);

  // Ragdoll: the Mannequin Model collapses into articulated bodies in Play.
  label("ragdoll", 0, 0, "Ragdoll");
  add(ragdollActor("ft-phys-ragdoll", "Ragdoll Mannequin", at(0, 3, 0), 25, mannequin));

  // Movement and a Ragdoll on one actor take turns: it walks, goes limp, stands up and walks back.
  label("stumbler", 4, -1, "Movement and Ragdoll");
  add(classActor(refs.stumbler, "ft-phys-stumbler", "Movement Stumbler", tf(at(4, 0.01, -3.5))));

  // Fixed weld: two boxes joined at a shared edge fall and tip over as one body.
  label("weld", 8, 0, "Fixed Weld");
  const weldBox = (id: string, name: string, position: Vec3, extra: SerializedComponent[] = []) =>
    rigidActor(id, name, tf(position), {
      motion: "dynamic",
      shape: { kind: "box", halfExtents: v3(0.5, 0.5, 0.5) },
      visuals: [visual(`${id}-mesh`, "box", { scale: fit(1), materialGuid: palette.surface })],
      collider: { layer: LAYER.dynamic },
      extra,
    });
  add(weldBox("ft-phys-weld-a", "Weld Box A", at(7.5, 2, 0)));
  add(weldBox("ft-phys-weld-b", "Weld Box B", at(8.5, 3, 0), [
    joint("ft-phys-weld-joint", "fixed", "ft-phys-weld-a", {
      anchorA: v3(-0.5, -0.5, 0),
      anchorB: v3(0.5, 0.5, 0),
    }),
  ]));

  // Blocking Volume: invisible in Play, yet the ball and crate rest on it.
  label("blocking", -8, 7.5, "Blocking Volume");
  add(actor("ft-phys-blocking-shelf", "Invisible Shelf", tf(at(-8, 2.5, 7.5), { scale: [3, 0.3, 3] }), [
    comp("ft-phys-blocking-shelf-volume", "BlockingVolumeComponent"),
  ]));
  add(ball("ft-phys-blocking-ball", "Shelf Ball", at(-8.5, 5, 7.3), 0.4, { materialGuid: palette.emissive }));
  add(rigidActor("ft-phys-blocking-crate", "Shelf Crate", tf(at(-7.2, 5.5, 7.9)), {
    motion: "dynamic",
    shape: { kind: "box", halfExtents: v3(0.3, 0.3, 0.3) },
    visuals: [visual("ft-phys-blocking-crate-mesh", "box", { scale: fit(0.6), materialGuid: palette.instance })],
    collider: { layer: LAYER.dynamic },
  }));

  // Movement: two character-controller walkers chase each other around one loop and the second hops;
  // a third walks its own loop as a dynamic Rigid Body that Movement steers. Launch pads sit at the
  // top of the first and third loops (Add Impulse throws the controller walker and the body walker).
  label("walkers", 4, 7, "Movement Walkers");
  const loopRadius = round(WALKER_SPEED / ((WALKER_TURN_RATE * Math.PI) / 180));
  add(classActor(refs.walker, "ft-phys-walker-a", "Movement Walker A", tf(at(round(4 - loopRadius), 1, 7))));
  add(classActor(refs.walker, "ft-phys-walker-b", "Movement Walker B",
    tf(at(round(4 + loopRadius), 1, 7), { rotationDeg: [0, 180, 0] }),
    { [HEADING_ID]: 180, [HOP_ID]: true }));
  add(classActor(refs.bodyWalker, "ft-phys-walker-c", "Movement Body Walker", tf(at(round(-4 - loopRadius), 1, 7))));
  // Free movement: a Gravity Scale 0 Rigid Body that Movement steers up and down between the loops.
  add(classActor(refs.flyer, "ft-phys-flyer", "Movement Flyer", tf(at(0, 2.5, 7))));
  // A moving base: the ferry goes to and fro, up and down and round, one passenger only stands on it and one jumps.
  label("ferry", 9.5, 7, "Moving Base");
  add(classActor(refs.ferry, "ft-phys-ferry", "Ferry", tf(at(9.5, 0.6, 7))));
  add(classActor(refs.passenger, "ft-phys-passenger", "Ferry Passenger", tf(at(9.5 + PASSENGER.aside, 1.62, 7))));
  add(classActor(refs.jumper, "ft-phys-jumper", "Ferry Jumper", tf(at(9.5 + JUMPER.aside, 1.62, 7))));
  add(classActor(refs.launchPad, "ft-phys-walker-pad-a", "Walker Launch Pad A", tf(at(4, 0, round(7 + loopRadius))),
    { [LAUNCH_IMPULSE_ID]: WALKER_LAUNCH_IMPULSE }));
  add(classActor(refs.launchPad, "ft-phys-walker-pad-c", "Walker Launch Pad C", tf(at(-4, 0, round(7 + loopRadius))),
    { [LAUNCH_IMPULSE_ID]: WALKER_LAUNCH_IMPULSE }));
}

// ---------------------------------------------------------------------------
// FT_Stress physics region

function placeStress(ctx: FeatureTestContext, refs: PhysicsRefs, palette: Palette): void {
  const scene = ctx.stressScene;
  const add = (next: SerializedActor) => ctx.addActor(next, { scene });
  const { columns, rows, layers, spacing, ragdolls, chainLinks } = FEATURE_TEST_PHYSICS_STRESS;
  const originX = -14;
  const originZ = -7;
  let index = 0;
  for (let layer = 0; layer < layers; layer += 1) {
    // Odd layers shift half a cell so the grid collapses into a pile instead of stacking.
    const stagger = layer % 2 ? spacing / 2 : 0;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        index += 1;
        const id = `ft-phys-stress-body-${String(index).padStart(3, "0")}`;
        const kind = (column + row + layer) % 2 ? "sphere" : "box";
        add(actor(id, `Stress Body ${index}`,
          tf(stressPoint("physics", [originX + column * spacing + stagger, 2.5 + layer * spacing, originZ + row * spacing + stagger]), {
            scale: [0.5, 0.5, 0.5],
          }),
          [
            meshComp(`${id}-mesh`, kind, { collision: "simple", materialGuid: kind === "box" ? palette.surface : palette.instance }),
            body(`${id}-body`, "dynamic"),
          ]));
      }
    }
  }
  // A wide sweeper under the pile keeps it moving after it settles.
  const pileX = originX + ((columns - 1) * spacing + spacing / 2) / 2;
  const pileZ = originZ + ((rows - 1) * spacing + spacing / 2) / 2;
  add(classActor(refs.sweeper, "ft-phys-stress-sweeper", "Stress Sweeper",
    tf(stressPoint("physics", [pileX, 0.35, pileZ]), { scale: [1.6, 1, 1.6] })));

  const mannequin = requireRef(ctx.assets.mannequin.modelGuid, "the Mannequin Model");
  for (let ragdoll = 0; ragdoll < ragdolls; ragdoll += 1) {
    add(ragdollActor(`ft-phys-stress-ragdoll-${ragdoll + 1}`, `Stress Ragdoll ${ragdoll + 1}`,
      stressPoint("physics", [4, 3, -10 + ragdoll * 4]), ragdoll % 2 ? -25 : 25, mannequin));
  }

  for (const link of chainActors({
    id: "ft-phys-stress-chain",
    name: "Stress Chain",
    anchor: stressPoint("physics", [11, 14, 0]),
    step: [0, 0, 0.4],
    links: chainLinks,
    radius: 0.15,
    materialGuid: palette.instance,
  })) add(link);
}
