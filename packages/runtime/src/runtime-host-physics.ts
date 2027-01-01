import { emptyWaterSample, type Vec3 } from "@haptic/core";
import { Actor, ActorComponent, SceneLayer, type EngineObject, type World } from "@haptic/object-model";
import type { ColliderShape, HitResult, LineTraceOptions } from "@haptic/physics";
import type { MovementWorldSync } from "./movement";
import type { PhysicsWorldSync } from "./physics-sync";
import type { RagdollWorldSync } from "./ragdoll-sync";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { ScriptHostServices } from "./script-host";
import { MIN_COLLIDER_EXTENT } from "./script-host-helpers";

type CursorProjection = ReturnType<NonNullable<ScriptHostServices["projectCursorToScene"]>>;

interface PhysicsHostDeps {
  world(): World;
  /** Main-Scene physics; replaced when the native backend loads. */
  physics(): PhysicsWorldSync;
  /** A Scene Layer instance's world; null when that layer has no physics or is gone. */
  layerPhysics(layerGuid: string): PhysicsWorldSync | null;
  /** The world that simulates an actor (its Scene Layer's own, or main), its bodies where their actors are drawn; null for a layer without physics. */
  physicsFor(actor: Actor): PhysicsWorldSync | null;
  /** The same world for a script that has just written the actor's pose: where layout draws it can wait until something asks. */
  placedIn(actor: Actor): PhysicsWorldSync | null;
  ragdolls: Pick<RagdollWorldSync, "addImpulse" | "scriptMoved" | "setCollisionEnabled">;
  /** Takes the impulse of an actor whose Movement is moved by its character controller. */
  movement: Pick<MovementWorldSync, "addImpulse" | "arrive">;
  /** Keeps the crowd agent of an actor a script placed where the script put it. */
  navigation(): Pick<RuntimeNavigation, "placeAgent">;
  /** Simulated water time including the current tick (`WaterClock.time`). */
  waterTime(): number;
  /** The actor's name as the Session Report shows it. */
  actorName(actor: Actor): string;
  /** A Session Report warning about `actor`, grouped under the asset that holds it. */
  warnActor(actor: Actor, code: string, message: string): void;
  /** Project the cursor through the main Play camera, or through Scene Layer `sceneLayerId`'s camera. */
  projectCursorToScene(
    channel: string | undefined,
    options: { drawDebug?: boolean; duration?: number } | undefined,
    sceneLayerId: string | null,
  ): CursorProjection;
  /** `projectCursorToScene` from a finger that is down this tick; any other finger misses. */
  projectTouchToScene(
    finger: number,
    channel: string | undefined,
    options: { drawDebug?: boolean; duration?: number } | undefined,
    sceneLayerId: string | null,
  ): CursorProjection;
}

const miss = () => ({ hit: false, location: null, normal: null, distance: 0, actorId: null, bodyId: null });

/** Whether a script's point or distance is a place at all: one with a NaN or infinite axis meets nothing and moves nothing. */
const isPlace = (point: Vec3): boolean => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z ?? 0);

/**
 * A query shape as a script sizes it, by the rule Set Collider Box Shape follows: a negative size is its length, and
 * none is a hair's breadth, so a flat box or a radius that shrank to nothing still asks. Null without a finite size.
 */
function queryShape(shape: ColliderShape): ColliderShape | null {
  const size = (value: number) => Math.max(MIN_COLLIDER_EXTENT, Math.abs(value));
  switch (shape.kind) {
    case "box": {
      const { x, y, z } = shape.halfExtents;
      return isPlace(shape.halfExtents) ? { kind: "box", halfExtents: { x: size(x), y: size(y), z: size(z) } } : null;
    }
    case "sphere":
      return Number.isFinite(shape.radius) ? { kind: "sphere", radius: size(shape.radius) } : null;
    case "capsule":
      return Number.isFinite(shape.radius) && Number.isFinite(shape.halfHeight)
        ? { kind: "capsule", radius: size(shape.radius), halfHeight: Math.abs(shape.halfHeight) } : null;
    default:
      return shape;
  }
}

/** Multi traces and shape overlaps stop after this many actors. */
export const MAX_MULTI_TRACE_HITS = 64;

/**
 * Repeats a single-hit query, ignoring each actor it found, until it misses: the hits come nearest first, one per
 * actor, on every backend. A hit that names no actor ends the walk, since it could not be ignored.
 */
function collectHits(
  query: (options: LineTraceOptions & { channel?: string }) => HitResult,
  options: (LineTraceOptions & { channel?: string }) | undefined,
): HitResult[] {
  const ignored = [...(options?.ignoreActorIds ?? [])];
  const hits: HitResult[] = [];
  while (hits.length < MAX_MULTI_TRACE_HITS) {
    const hit = query({ ...options, ignoreActorIds: ignored });
    if (!hit.hit || !hit.actorId) break;
    hits.push(hit);
    ignored.push(hit.actorId);
  }
  return hits;
}

/**
 * The Scene Layer instance whose world a script's queries use: the calling
 * actor's (or its component's owner's) layer, or the calling Scene Layer
 * itself. Null for main-Scene callers and callers outside any actor.
 */
export function callerSceneLayerId(caller: EngineObject | null | undefined): string | null {
  if (caller instanceof Actor) return caller.sceneLayerId;
  if (caller instanceof ActorComponent) return caller.owner?.sceneLayerId ?? null;
  if (caller instanceof SceneLayer) return caller.guid;
  return null;
}

/**
 * Script physics calls: water samples, traces, overlaps, impulses and character
 * moves. Queries answer from the calling script's world: a Scene Layer actor's
 * queries see only its layer's bodies (none when that layer has no physics),
 * main-Scene scripts see only the main world.
 */
export function createPhysicsHostBindings(deps: PhysicsHostDeps): Pick<ScriptHostServices,
  "sampleWater" | "lineTrace" | "projectCursorToScene" | "projectTouchToScene" | "sphereOverlap" | "shapeSweep" |
  "multiTrace" | "shapeOverlap" | "addImpulse" | "addImpulseAtPoint" | "physicsVelocity" | "setPhysicsVelocity" |
  "setActorCollisionEnabled" | "isActorCollisionEnabled" | "moveCharacter" | "teleportActor"> {
  /** The nodes each actor was already warned about (`physics.static_body`, `physics.kinematic_body`): one per actor and node. */
  const driveWarnings = new WeakMap<Actor, Set<string>>();
  /**
   * Only a Dynamic body takes a velocity, impulse or force: a Static one never moves and a Kinematic Rigid Body
   * follows its actor's location. True for those; the first such call from each node on each actor warns, naming
   * both. Only a Rigid Body is judged: a Movement actor (Kinematic with its Rigid Body or not) is left to Movement.
   */
  const refusesDrive = (world: PhysicsWorldSync, actor: Actor, node: string | undefined): boolean => {
    const motion = world.bodyMotionType(actor.guid);
    if (motion !== "static" && motion !== "kinematic") return false;
    // A body without a Rigid Body (a Movement capsule, a mesh's or a Tilemap's collision) keeps its earlier handling.
    if (!actor.components.some((component) => component.classId === "RigidBodyComponent" && !component.destroyed)) return false;
    if (motion === "kinematic" && actor.components.some((component) => component.classId === "MovementComponent" && !component.destroyed))
      return false;
    if (!node) return true;
    let warned = driveWarnings.get(actor);
    if (!warned) driveWarnings.set(actor, warned = new Set());
    if (warned.has(node)) return true;
    warned.add(node);
    const name = deps.actorName(actor);
    if (motion === "kinematic")
      deps.warnActor(actor, "physics.kinematic_body", `${node} on "${name}" has no effect: its Rigid Body is Kinematic, so it moves only where its location is set.`);
    else deps.warnActor(actor, "physics.static_body", `${node} on "${name}" has no effect: its Rigid Body is Static.`);
    return true;
  };
  const queryWorld = (caller: EngineObject | null | undefined): PhysicsWorldSync | null => {
    const layerId = callerSceneLayerId(caller);
    return layerId ? deps.layerPhysics(layerId) : deps.physics();
  };
  return {
    sampleWater: (position, actorId, caller) => {
      // Water is world-only: Scene Layer worlds hold none, so layer callers sample no water.
      if (callerSceneLayerId(caller)) return { ...emptyWaterSample(), waterDepth: 0, actorId: null };
      // Current at call time in its own state (reused within the tick while nothing it read changed), at the
      // dilated simulated water time; the step keeps its own evaluation and clock.
      return deps.physics().water.query(deps.world().getActors(), deps.waterTime(), position, actorId);
    },
    lineTrace: (start, end, options, caller) =>
      (isPlace(start) && isPlace(end) ? queryWorld(caller)?.lineTrace(start, end, options) : null) ?? miss(),
    projectCursorToScene: (channel, options, caller) =>
      deps.projectCursorToScene(channel, options, callerSceneLayerId(caller)),
    projectTouchToScene: (finger, channel, options, caller) =>
      deps.projectTouchToScene(finger, channel, options, callerSceneLayerId(caller)),
    sphereOverlap: (center, radius, channel, caller) =>
      (isPlace(center) && Number.isFinite(radius)
        ? queryWorld(caller)?.sphereOverlap(center, Math.max(MIN_COLLIDER_EXTENT, Math.abs(radius)), { channel }) : null) ??
        { actorIds: [], bodyIds: [] },
    shapeSweep: (given, start, end, options, caller) => {
      const shape = queryShape(given);
      return (shape && queryWorld(caller)?.shapeSweep(shape, start, end, options)) ?? miss();
    },
    multiTrace: (given, start, end, options, caller) => {
      const world = queryWorld(caller);
      const shape = given && queryShape(given);
      if (!world || (given && !shape) || !isPlace(start.position) || !isPlace(end.position)) return [];
      return collectHits((query) => shape
        ? world.shapeSweep(shape, start, end, query)
        : world.lineTrace(start.position, end.position, query), options);
    },
    shapeOverlap: (given, pose, options, caller) => {
      const world = queryWorld(caller);
      const shape = queryShape(given);
      // A sweep that does not move reports each shape it starts inside, at distance zero.
      const hits = world && shape ? collectHits((query) => world.shapeSweep(shape, pose, pose, query), options) : [];
      return { actorIds: hits.map((hit) => hit.actorId!), bodyIds: hits.map((hit) => hit.bodyId ?? "") };
    },
    addImpulse: (actor, impulse, strength, node) => {
      const target = actor;
      if (!target) return;
      if (deps.ragdolls.addImpulse(target, impulse, strength)) return;
      if (deps.movement.addImpulse(target, impulse, strength)) return;
      const world = deps.physicsFor(target);
      if (!world || refusesDrive(world, target, node)) return;
      world.addImpulse(target.guid, impulse, strength);
    },
    addImpulseAtPoint: (actor, impulse, point, node) => {
      const world = deps.physicsFor(actor);
      if (!world || refusesDrive(world, actor, node)) return;
      world.addImpulseAtPoint(actor.guid, impulse, point);
    },
    physicsVelocity: (actor) => deps.physicsFor(actor)?.actorBodyVelocity(actor.guid) ?? null,
    setPhysicsVelocity: (actor, velocity, node) => {
      const world = deps.physicsFor(actor);
      if (!world || refusesDrive(world, actor, node)) return;
      if (velocity.linear && [velocity.linear.x, velocity.linear.y, velocity.linear.z].every(Number.isFinite))
        world.setActorLinearVelocity(actor.guid, velocity.linear);
      if (velocity.angular) world.setActorAngularVelocity(actor.guid, velocity.angular);
    },
    setActorCollisionEnabled: (actor, enabled) => {
      deps.physicsFor(actor)?.setActorCollisionEnabled(actor, enabled);
      deps.ragdolls.setCollisionEnabled(actor, enabled);
    },
    isActorCollisionEnabled: (actor) => deps.physicsFor(actor)?.isActorCollisionEnabled(actor) ?? true,
    moveCharacter: (actor, translation, dt, offset, collider) => {
      const target = actor;
      if (!target || !isPlace(translation)) return;
      const sync = deps.physicsFor(target);
      if (collider && sync && !sync.movesAsCollider(target, collider)) {
        deps.warnActor(target, "physics.move_character_collider",
          `Move Character on "${deps.actorName(target)}" does not use the Collider its Collider pin gives: it takes only a capsule Collider of the actor itself that is not a trigger.`);
      }
      sync?.moveCharacter(target, translation, dt, offset, collider);
      deps.navigation().placeAgent(target);
    },
    teleportActor: (actor, options) => {
      deps.ragdolls.scriptMoved(actor);
      const elsewhere = deps.placedIn(actor)?.teleportActor(actor, deps.world(), options) ?? true;
      // Movement holds what no body does: its own velocity without a dynamic Rigid Body, and the ground it may jump from.
      if (options) deps.movement.arrive(actor, options.velocity === "reset", elsewhere);
      deps.navigation().placeAgent(actor);
    },
  };
}
