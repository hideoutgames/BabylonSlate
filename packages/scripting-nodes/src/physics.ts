import { UNITS_PER_METRE } from "@haptic/core";
import {
  pin,
  type NodeDefinition,
  EXEC,
  VEC3,
  BOOL,
  FLOAT,
  INT,
  ROTATOR,
  objectRef,
  arrayOf,
  enumRef,
  structRef,
  COLLISION_CHANNEL_MEMBERS,
  ENGINE_COLLISION_CHANNEL_ENUM_ID,
  ENGINE_HIT_RESULT_STRUCT_ID,
  ENGINE_MOTION_TYPE_ENUM_ID,
  diagnostic,
  listValidationRules,
  registerValidationRule,
  readPinDefault,
  type Diagnostic,
  type GraphPin,
  type TypeContext,
  type LogicGraph,
} from "@haptic/scripting";
import { componentTargetPin, selfActorPin } from "./self-pin";

const HIT_RESULT = structRef(ENGINE_HIT_RESULT_STRUCT_ID);
const COLLISION_CHANNEL = enumRef(ENGINE_COLLISION_CHANNEL_ENUM_ID);
const ACTOR_ARRAY = arrayOf(objectRef("Actor"));
const MOTION_TYPE = enumRef(ENGINE_MOTION_TYPE_ENUM_ID);
type Codegen = Parameters<NonNullable<NodeDefinition["codegen"]>>[0];

/** Nodes whose unwired Radius must be above zero (`physics.radius`). */
const RADIUS_NODES = new Set([
  "physics.sphereOverlap", "physics.shapeSweep", "physics.multiSphereTrace", "physics.capsuleTrace", "physics.capsuleOverlap",
]);

const execPins = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
const channelPin = () => pin("channel", "Channel", "in", COLLISION_CHANNEL, "data", true);
const ignorePin = () => pin("actorsToIgnore", "Actors to Ignore", "in", ACTOR_ARRAY, "data", true, []);
/** On by default: a trace or sweep never hits the actor whose graph runs it (the component's actor in a component graph). */
const ignoreSelfPin = () => pin("ignoreSelf", "Ignore Self", "in", BOOL, "data", true, true);
const orientationPin = () => pin("orientation", "Orientation", "in", ROTATOR, "data", true);
const halfSizePin = () => pin("halfSize", "Half Size", "in", VEC3, "data", true, { x: 0.5 * UNITS_PER_METRE, y: 0.5 * UNITS_PER_METRE, z: 0.5 * UNITS_PER_METRE });
const radiusPin = (value: number) => pin("radius", "Radius", "in", FLOAT, "data", true, value);
const halfHeightPin = () => pin("halfHeight", "Half Height", "in", FLOAT, "data", true, 0.5 * UNITS_PER_METRE);
/**
 * Set Collider <Kind> Shape: replaces a Collider component's shape and size, as its Inspector Shape rows do. `size`
 * builds the size fields from the node's inputs; the host picks the 2D shape of the kind in a 2D world.
 */
function colliderShapeNode(
  id: string,
  title: string,
  kind: "box" | "sphere" | "capsule",
  inputs: () => ReturnType<typeof pin>[],
  size: (ctx: Parameters<NodeDefinition["codegen"]>[0]) => string,
): NodeDefinition {
  return {
    id, title, category: "physics",
    searchAliases: ["collider size", "collision shape"],
    pins: () => [...execPins(), componentTargetPin("target", "Target", "ColliderComponent"), ...inputs()],
    codegen: (ctx) => {
      ctx.emit(`ctx.setColliderShape(${ctx.input("target")}, ${JSON.stringify(kind)}, ${size(ctx)});`);
    },
  };
}

const hitPins = () => [
  pin("hitResult", "Hit Result", "out", HIT_RESULT),
  pin("hit", "Hit", "out", BOOL),
  pin("location", "Location", "out", VEC3),
  pin("normal", "Normal", "out", VEC3),
  pin("distance", "Distance", "out", FLOAT),
  pin("actor", "Actor", "out", objectRef("Actor")),
];

/** A box (Half Size) or capsule (Radius, Half Height along its Up axis) query shape. */
const boxShape = (ctx: Codegen) => `{ kind: "box", halfExtents: ${ctx.input("halfSize")} }`;
const capsuleShape = (ctx: Codegen) => `{ kind: "capsule", radius: ${ctx.input("radius")}, halfHeight: ${ctx.input("halfHeight")} }`;
/** The statement that reads the Orientation pin once into `__rot`, for the poses of one query. */
const readOrientation = (ctx: Codegen) => `const __rot = ctx.rotatorToQuat(${ctx.input("orientation")});`;
/** A pose at `position`, turned by `__rot` (see `readOrientation`), or unturned for a node without an Orientation pin. */
const pose = (ctx: Codegen, position: string, oriented: boolean) =>
  `{ position: ${ctx.input(position)}, rotation: ${oriented ? "__rot" : (ctx.poolConstant?.("{ x: 0, y: 0, z: 0, w: 1 }") ?? "{ x: 0, y: 0, z: 0, w: 1 }")} }`;

/** Box Trace and Capsule Trace: a linear sweep of the shape at Orientation, first hit only. */
function shapeTraceNode(id: string, title: string, shapePins: () => GraphPin[], shape: (ctx: Codegen) => string): NodeDefinition {
  return {
    id, title, category: "physics",
    pins: () => [
      ...execPins(),
      pin("start", "Start", "in", VEC3),
      pin("end", "End", "in", VEC3),
      ...shapePins(),
      orientationPin(),
      channelPin(),
      ignorePin(),
      ignoreSelfPin(),
      ...hitPins(),
    ],
    codegen: (ctx) => {
      emitMappedHit(ctx, `ctx.shapeSweep(${shape(ctx)}, ${pose(ctx, "start", true)}, ${pose(ctx, "end", true)}, ${ctx.input("channel")}, ${ctx.input("actorsToIgnore")}, ${ctx.input("ignoreSelf")})`, readOrientation(ctx));
    },
  };
}

/** Multi Line Trace and Multi Sphere Trace: every actor along the path, nearest first. */
function multiTraceNode(id: string, title: string, shapePins: () => GraphPin[], shape: (ctx: Codegen) => string): NodeDefinition {
  return {
    id, title, category: "physics",
    searchAliases: ["multi trace", "trace all", "hits"],
    pins: () => [
      ...execPins(),
      pin("start", "Start", "in", VEC3),
      pin("end", "End", "in", VEC3),
      ...shapePins(),
      channelPin(),
      ignorePin(),
      ignoreSelfPin(),
      pin("hits", "Hits", "out", arrayOf(HIT_RESULT)),
      pin("hit", "Hit", "out", BOOL),
    ],
    codegen: (ctx) => {
      const hits = ctx.output("hits");
      ctx.emit(`${hits} = ctx.multiTrace(${shape(ctx)}, ${pose(ctx, "start", false)}, ${pose(ctx, "end", false)}, ${ctx.input("channel")}, ${ctx.input("actorsToIgnore")}, ${ctx.input("ignoreSelf")}); ${ctx.output("hit")} = ${hits}.length > 0;`);
    },
  };
}

/** Box and Capsule Overlap Actors: the actors the shape at Center and Orientation overlaps. */
function shapeOverlapNode(id: string, title: string, shapePins: () => GraphPin[], shape: (ctx: Codegen) => string): NodeDefinition {
  return {
    id, title, category: "physics",
    pins: () => [
      ...execPins(),
      pin("center", "Center", "in", VEC3),
      ...shapePins(),
      orientationPin(),
      channelPin(),
      pin("actors", "Actors", "out", ACTOR_ARRAY),
      pin("count", "Count", "out", INT),
    ],
    codegen: (ctx) => {
      const actors = ctx.output("actors");
      ctx.emit(`{ ${readOrientation(ctx)} ${actors} = ctx.shapeOverlap(${shape(ctx)}, ${pose(ctx, "center", true)}, ${ctx.input("channel")}); ${ctx.output("count")} = ${actors}.length; }`);
    },
  };
}

/** Get Physics Linear Velocity and Get Physics Angular Velocity in Degrees. */
function velocityRead(id: string, title: string, outName: string, angular: boolean): NodeDefinition {
  return {
    id, title, category: "physics", pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("velocity", outName, "out", VEC3)],
    codegen: (ctx) => ({ velocity: `ctx.physicsVelocity(${ctx.input("target")}, ${angular})` }),
  };
}

/** Set Physics Linear Velocity and Set Physics Angular Velocity in Degrees. */
function velocityWrite(id: string, title: string, inName: string, angular: boolean): NodeDefinition {
  return {
    id, title, category: "physics",
    pins: () => [
      ...execPins(),
      selfActorPin("target", "Target"),
      pin("velocity", inName, "in", VEC3),
      pin("addToCurrent", "Add to Current", "in", BOOL, "data", true, false),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setPhysicsVelocity(${ctx.input("target")}, ${angular}, ${ctx.input("velocity")}, ${ctx.input("addToCurrent")});`);
    },
  };
}

/** Set Lock Position and Set Lock Rotation: the Rigid Body's three lock properties of one group, in one call. */
function axisLockWrite(id: string, title: string, group: "position" | "rotation"): NodeDefinition {
  return {
    id, title, category: "physics",
    searchAliases: group === "position" ? ["freeze position", "lock axis", "constrain position"] : ["freeze rotation", "lock axis", "constrain rotation"],
    pins: () => [
      ...execPins(),
      selfActorPin("target", "Target"),
      pin("x", "X", "in", BOOL, "data", true, false),
      pin("y", "Y", "in", BOOL, "data", true, false),
      pin("z", "Z", "in", BOOL, "data", true, false),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setAxisLocks(${ctx.input("target")}, "${group}", ${ctx.input("x")}, ${ctx.input("y")}, ${ctx.input("z")});`);
    },
  };
}

/** Get Lock Position and Get Lock Rotation: the Rigid Body's three lock properties of one group. */
function axisLockRead(id: string, title: string, group: "position" | "rotation"): NodeDefinition {
  return {
    id, title, category: "physics", pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("x", "X", "out", BOOL),
      pin("y", "Y", "out", BOOL),
      pin("z", "Z", "out", BOOL),
    ],
    codegen: (ctx) => {
      // One read of Target serves all three outputs.
      const read = `ctx.getAxisLocks(${ctx.input("target")}, "${group}")`;
      const locks = ctx.shared?.(read) ?? read;
      return { x: `${locks}.x`, y: `${locks}.y`, z: `${locks}.z` };
    },
  };
}

/** A miss reports zero Location and Normal on the struct and on the exploded pins alike, skipping unwired allocations. */
function emitMappedHit(
  ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0],
  expr: string,
  setup = "",
): void {
  const wired = (id: string) => ctx.isOutputWired?.(id) ?? true;
  const zeroVec = ctx.poolConstant ? ctx.poolConstant("{ x: 0, y: 0, z: 0 }") : "{ x: 0, y: 0, z: 0 }";
  const assigns: string[] = [];
  if (wired("hitResult")) {
    assigns.push(`${ctx.output("hitResult")} = { Hit: __hit.hit === true, Location: __hit.location ?? ${zeroVec}, Normal: __hit.normal ?? ${zeroVec}, Actor: __hit.actor ?? null, Distance: __hit.distance ?? 0 };`);
  }
  if (wired("hit")) assigns.push(`${ctx.output("hit")} = __hit.hit === true;`);
  if (wired("location")) assigns.push(`${ctx.output("location")} = __hit.location ?? ${zeroVec};`);
  if (wired("normal")) assigns.push(`${ctx.output("normal")} = __hit.normal ?? ${zeroVec};`);
  if (wired("distance")) assigns.push(`${ctx.output("distance")} = __hit.distance ?? 0;`);
  if (wired("actor")) assigns.push(`${ctx.output("actor")} = __hit.actor ?? null;`);
  ctx.emit(`{ ${setup} const __hit = ${expr}; ${assigns.join(" ")} }`);
}

function radiusFromNode(node: {
  properties: Record<string, unknown>;
}): number | undefined {
  const raw = readPinDefault(node.properties, "radius");
  if (raw === undefined || raw === null || raw === "") return undefined;
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function validatePhysicsRadius(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
) {
  const out = [];
  for (const graph of graphs) {
    const wired = new Set(graph.edges.map((edge) => `${edge.targetNodeId}\t${edge.targetPinId}`));
    for (const node of graph.nodes) {
      if (!RADIUS_NODES.has(node.typeId) || wired.has(`${node.id}\tradius`)) {
        continue;
      }
      const radius = radiusFromNode(node);
      if (radius === undefined) continue;
      if (radius <= 0) {
        out.push(
          diagnostic({
            code: "physics.radius",
            message: `Radius must be greater than 0, but it is ${radius}. Enter a larger Radius.`,
            assetGuid: ctx.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
            pinId: "radius",
          }),
        );
      }
    }
  }
  return out;
}

const COLLISION_CHANNELS: readonly string[] = COLLISION_CHANNEL_MEMBERS;

/**
 * A query treats a channel name it does not know as All, so a stale literal (a graph saved before the channels were
 * renamed, or a hand-edited name) would silently widen the query. Unwired Channel defaults and Make Enum values are
 * the places a literal channel is authored; a wired value is checked where it is made.
 */
function validateCollisionChannels(
  graphs: readonly LogicGraph[],
  ctx: TypeContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const report = (graph: LogicGraph, nodeId: string, pinId: string | undefined, value: unknown) => {
    if (value === undefined || value === null || value === "" || (typeof value === "string" && COLLISION_CHANNELS.includes(value))) return;
    out.push(
      diagnostic({
        severity: "warning",
        code: "physics.channel",
        message: `Unknown collision channel "${String(value)}": the query treats it as All. Use ${COLLISION_CHANNEL_MEMBERS.join(", ")}.`,
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId,
        pinId,
      }),
    );
  };
  for (const graph of graphs) {
    const wired = new Set(graph.edges.map((edge) => `${edge.targetNodeId}\t${edge.targetPinId}`));
    for (const node of graph.nodes) {
      for (const pin of node.pins) {
        if (
          pin.direction !== "in" || pin.kind !== "data" || pin.type.kind !== "enumRef" ||
          pin.type.guid !== ENGINE_COLLISION_CHANNEL_ENUM_ID || wired.has(`${node.id}\t${pin.id}`)
        ) continue;
        report(graph, node.id, pin.id, readPinDefault(node.properties, pin.id));
      }
    }
  }
  return out;
}

/** Register radius validation for sphere overlap / sphere shape sweep, and collision channel validation. */
export function registerPhysicsValidationRules(): void {
  const registered = new Set(listValidationRules().map((rule) => rule.id));
  if (!registered.has("physics.radius")) {
    registerValidationRule({
      id: "physics.radius",
      run: validatePhysicsRadius,
    });
  }
  if (!registered.has("physics.channel")) {
    registerValidationRule({
      id: "physics.channel",
      run: validateCollisionChannels,
    });
  }
}

/** Physics query and impulse nodes — sync on the calling execution pin (P7). */
export const physicsNodes: NodeDefinition[] = [
  {
    id: "physics.lineTrace",
    title: "Line Trace",
    searchAliases: ["raycast"],
    category: "physics",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("start", "Start", "in", VEC3),
      pin("end", "End", "in", VEC3),
      pin("channel", "Channel", "in", COLLISION_CHANNEL, "data", true),
      pin("drawDebug", "Draw Debug", "in", BOOL, "data", true, false),
      pin("actorsToIgnore", "Actors to Ignore", "in", ACTOR_ARRAY, "data", true, []),
      ignoreSelfPin(),
      pin("hitResult", "Hit Result", "out", HIT_RESULT),
      pin("hit", "Hit", "out", BOOL),
      pin("location", "Location", "out", VEC3),
      pin("normal", "Normal", "out", VEC3),
      pin("distance", "Distance", "out", FLOAT),
      pin("actor", "Actor", "out", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      emitMappedHit(
        ctx,
        `ctx.lineTrace(${ctx.input("start")}, ${ctx.input("end")}, ${ctx.input("channel")}, { drawDebug: ${ctx.input("drawDebug")}, actorsToIgnore: ${ctx.input("actorsToIgnore")}, ignoreSelf: ${ctx.input("ignoreSelf")} })`,
      );
    },
  },
  {
    id: "physics.sphereOverlap",
    title: "Sphere Overlap Actors",
    category: "physics",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("center", "Center", "in", VEC3),
      radiusPin(0.5 * UNITS_PER_METRE),
      pin("channel", "Channel", "in", COLLISION_CHANNEL, "data", true),
      pin("actors", "Actors", "out", ACTOR_ARRAY),
      pin("count", "Count", "out", INT),
    ],
    codegen: (ctx) => {
      const actors = ctx.output("actors");
      const count = ctx.output("count");
      ctx.emit(
        `{ const __overlap = ctx.sphereOverlap(${ctx.input("center")}, ${ctx.input("radius")}, ${ctx.input("channel")}); ${actors} = __overlap.actors ?? []; ${count} = ${actors}.length; }`,
      );
    },
  },
  {
    id: "physics.shapeSweep",
    title: "Sphere Shape Sweep",
    category: "physics",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("start", "Start", "in", VEC3),
      pin("end", "End", "in", VEC3),
      radiusPin(0.5 * UNITS_PER_METRE),
      pin("channel", "Channel", "in", COLLISION_CHANNEL, "data", true),
      ignorePin(),
      ignoreSelfPin(),
      pin("hitResult", "Hit Result", "out", HIT_RESULT),
      pin("hit", "Hit", "out", BOOL),
      pin("location", "Location", "out", VEC3),
      pin("normal", "Normal", "out", VEC3),
      pin("distance", "Distance", "out", FLOAT),
      pin("actor", "Actor", "out", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      const identityQuat = ctx.poolConstant?.("{ x: 0, y: 0, z: 0, w: 1 }") ?? "{ x: 0, y: 0, z: 0, w: 1 }";
      emitMappedHit(
        ctx,
        `ctx.shapeSweep({ kind: "sphere", radius: ${ctx.input("radius")} }, { position: ${ctx.input("start")}, rotation: ${identityQuat} }, { position: ${ctx.input("end")}, rotation: ${identityQuat} }, ${ctx.input("channel")}, ${ctx.input("actorsToIgnore")}, ${ctx.input("ignoreSelf")})`,
      );
    },
  },
  {
    id: "physics.addImpulse",
    title: "Add Impulse",
    category: "physics",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target"),
      pin("impulse", "impulse", "in", VEC3),
      pin("strength", "strength", "in", FLOAT, "data", true, 1),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.addImpulse(${ctx.input("target")}, ${ctx.input("impulse")}, ${ctx.input("strength")});`,
      );
    },
  },
  velocityRead("physics.getLinearVelocity", "Get Physics Linear Velocity", "Velocity", false),
  velocityWrite("physics.setLinearVelocity", "Set Physics Linear Velocity", "Velocity", false),
  velocityRead("physics.getAngularVelocity", "Get Physics Angular Velocity in Degrees", "Angular Velocity", true),
  velocityWrite("physics.setAngularVelocity", "Set Physics Angular Velocity in Degrees", "Angular Velocity", true),
  {
    id: "physics.addForce",
    title: "Add Force",
    category: "physics",
    pins: () => [...execPins(), selfActorPin("target", "Target"), pin("force", "Force", "in", VEC3)],
    codegen: (ctx) => {
      ctx.emit(`ctx.addForce(${ctx.input("target")}, ${ctx.input("force")}, ctx.getDeltaSeconds());`);
    },
  },
  {
    id: "physics.addTorque",
    title: "Add Torque",
    category: "physics",
    pins: () => [...execPins(), selfActorPin("target", "Target"), pin("torque", "Torque", "in", VEC3)],
    codegen: (ctx) => {
      ctx.emit(`ctx.addTorque(${ctx.input("target")}, ${ctx.input("torque")}, ctx.getDeltaSeconds());`);
    },
  },
  {
    id: "physics.getMotionType",
    title: "Get Motion Type",
    category: "physics",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("out", "Motion Type", "out", MOTION_TYPE)],
    codegen: (ctx) => ({ out: `ctx.getMotionType(${ctx.input("target")})` }),
  },
  {
    id: "physics.getMovementBase",
    title: "Get Movement Base",
    category: "physics",
    pure: true,
    searchAliases: ["standing on", "moving platform", "floor", "ground actor"],
    pins: () => [selfActorPin("target", "Target"), pin("actor", "Actor", "out", objectRef("Actor")), pin("component", "Component", "out", objectRef("ActorComponent"))],
    codegen: (ctx) => {
      const read = `ctx.getMovementBase(${ctx.input("target")})`;
      const base = ctx.shared?.(read) ?? read;
      return { actor: `${base}.actor`, component: `${base}.component` };
    },
  },
  {
    id: "physics.setMotionType",
    title: "Set Motion Type",
    category: "physics",
    searchAliases: ["simulate physics", "set simulate physics", "kinematic", "dynamic", "static"],
    pins: () => [
      ...execPins(),
      selfActorPin("target", "Target"),
      pin("motionType", "Motion Type", "in", MOTION_TYPE, "data", true, "Dynamic"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setMotionType(${ctx.input("target")}, ${ctx.input("motionType")});`);
    },
  },
  axisLockWrite("physics.setLockPosition", "Set Lock Position", "position"),
  axisLockRead("physics.getLockPosition", "Get Lock Position", "position"),
  axisLockWrite("physics.setLockRotation", "Set Lock Rotation", "rotation"),
  axisLockRead("physics.getLockRotation", "Get Lock Rotation", "rotation"),
  {
    id: "physics.setActorEnableCollision",
    title: "Set Actor Enable Collision",
    category: "physics",
    searchAliases: ["collision enabled", "disable collision", "no collision"],
    pins: () => [
      ...execPins(),
      selfActorPin("target", "Target"),
      pin("enabled", "Enabled", "in", BOOL, "data", true, true),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setActorCollisionEnabled(${ctx.input("target")}, ${ctx.input("enabled")});`);
    },
  },
  {
    id: "physics.getActorEnableCollision",
    title: "Get Actor Enable Collision",
    category: "physics",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("enabled", "Enabled", "out", BOOL)],
    codegen: (ctx) => ({ enabled: `ctx.isActorCollisionEnabled(${ctx.input("target")})` }),
  },
  colliderShapeNode("physics.setColliderBoxShape", "Set Collider Box Shape", "box",
    () => [pin("halfExtents", "Half Extents", "in", VEC3, "data", true, { x: 0.5 * UNITS_PER_METRE, y: 0.5 * UNITS_PER_METRE, z: 0.5 * UNITS_PER_METRE })],
    (ctx) => `{ halfExtents: ${ctx.input("halfExtents")} }`),
  colliderShapeNode("physics.setColliderSphereShape", "Set Collider Sphere Shape", "sphere",
    () => [radiusPin(0.5 * UNITS_PER_METRE)],
    (ctx) => `{ radius: ${ctx.input("radius")} }`),
  colliderShapeNode("physics.setColliderCapsuleShape", "Set Collider Capsule Shape", "capsule",
    () => [radiusPin(0.25 * UNITS_PER_METRE), halfHeightPin()],
    (ctx) => `{ radius: ${ctx.input("radius")}, halfHeight: ${ctx.input("halfHeight")} }`),
  shapeTraceNode("physics.boxTrace", "Box Trace", () => [halfSizePin()], boxShape),
  shapeTraceNode("physics.capsuleTrace", "Capsule Trace", () => [radiusPin(0.5 * UNITS_PER_METRE), halfHeightPin()], capsuleShape),
  multiTraceNode("physics.multiLineTrace", "Multi Line Trace", () => [], () => "null"),
  multiTraceNode("physics.multiSphereTrace", "Multi Sphere Trace", () => [radiusPin(0.5 * UNITS_PER_METRE)],
    (ctx) => `{ kind: "sphere", radius: ${ctx.input("radius")} }`),
  shapeOverlapNode("physics.boxOverlap", "Box Overlap Actors", () => [halfSizePin()], boxShape),
  shapeOverlapNode("physics.capsuleOverlap", "Capsule Overlap Actors", () => [radiusPin(0.5 * UNITS_PER_METRE), halfHeightPin()], capsuleShape),
  {
    id: "physics.moveCharacter",
    title: "Move Character",
    category: "physics",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target"),
      pin("translation", "translation", "in", VEC3),
      pin("offset", "offset", "in", FLOAT, "data", true),
      // None is an answer here: the actor's only capsule Collider.
      pin("collider", "Collider", "in", objectRef("ColliderComponent"), "data", true),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.moveCharacter(${ctx.input("target")}, ${ctx.input("translation")}, ${ctx.input("offset")}${ctx.isWired("collider") ? `, ${ctx.input("collider")}` : ""});`,
      );
    },
  },
];
