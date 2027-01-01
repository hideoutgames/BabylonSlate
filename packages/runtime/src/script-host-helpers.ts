import { SaveGameError, type SaveGameResult, type SaveGameService } from "@haptic/core";
import { Actor, ActorComponent, Scene, SceneLayer, type EngineObject, type World } from "@haptic/object-model";
import type { TeleportOptions, Vec3 } from "@haptic/physics";
import { actorLabel, rotateVector } from "./actor-world-transform";
import { componentsOfClass } from "./script-class-queries";
import { worldComponentIndex } from "./world-component-index";
import type { ScriptHostServices } from "./script-host-services";

/** The installed save service, read on each call because `setSaveGameService` installs it after construction. */
export function requireSaveGameService(services: ScriptHostServices): SaveGameService {
  if (!services.saveGame) throw new SaveGameError("unavailable", "Select a default Save Game in Project Settings before using save data.");
  return services.saveGame;
}

/** A Class, Asset or (in a migration) actor id pin holds "" for none, and an unset reference variable nothing; a save field holds null. */
export function saveFieldReference(value: unknown, type?: string): unknown {
  return (value === "" || value === undefined) && (type === "class" || type === "asset" || type === "actor") ? null : value;
}

/** The result of a save operation on a project with no default Save Game. */
export async function saveGameUnavailable<T>(): Promise<SaveGameResult<T>> {
  return { ok: false, error: { code: "unavailable", message: "Select a default Save Game in Project Settings before using saves." } };
}

/**
 * The live components of `classId` or a subclass on live actors, in world order: appended to `into`, or with no list
 * the first one. A host with a world answers from its component index (`componentsOfClass`), without the actors of a
 * Scene that is still loading; one that only lists actors is walked.
 */
export function componentsOfType(
  services: ScriptHostServices,
  classId: unknown,
  into: ActorComponent[] | null,
): ActorComponent | null {
  const target = String(classId ?? "");
  if (!target) return null;
  const world = services.getWorld?.();
  if (world) return componentsOfClass(world, services.classRegistry, target, into, services.loadingActors?.());
  for (const actor of services.getActors?.() ?? []) {
    if (actor.destroyed) continue;
    for (const component of actor.components) {
      if (component.destroyed) continue;
      if (component.classId !== target && !(services.classRegistry?.isA(component.classId, target) ?? false)) continue;
      if (!into) return component;
      into.push(component);
    }
  }
  return null;
}

export function asActor(target: unknown): Actor | null {
  return target instanceof Actor ? target : null;
}

/**
 * A live actor whose transform a script is about to write. A top-level Scene Layer actor gets its design pose back
 * first (`Actor.restoreLayoutDesign`), so the write, and a relative write that reads `transform`, is in design space.
 */
export function transformTarget(target: unknown): Actor | null {
  const actor = asActor(target);
  if (!actor || actor.destroyed) return null;
  actor.restoreLayoutDesign();
  return actor;
}

const PUT_THERE: TeleportOptions = { velocity: "preserve" };

/**
 * A script wrote `actor`'s pose. The next physics step takes a Kinematic body there; with `teleport` it is put there, as
 * by Teleport, and drawn there at once. A Dynamic body is put there either way, with the velocity it has.
 */
export function moveBody(services: Pick<ScriptHostServices, "teleportActor" | "notePoseJump">, actor: Actor, teleport?: boolean): void {
  if (teleport !== true) { services.teleportActor?.(actor); return; }
  services.teleportActor?.(actor, PUT_THERE);
  services.notePoseJump?.(actor);
}

/** The smallest collider or query shape size a script gives, as the Collider's Inspector rows allow. */
export const MIN_COLLIDER_EXTENT = 0.001;

type ScriptNumbers<T extends string> = Partial<Record<T, unknown>> | null | undefined;

// Each component is coerced with `Number`, a missing (null or undefined) one taking its fallback; the
// result is null when any is not finite.
export function finiteVector(value: ScriptNumbers<"x" | "y" | "z">, fallback: number): Vec3 | null {
  if (!value || typeof value !== "object") return null;
  const x = Number(value.x ?? fallback);
  const y = Number(value.y ?? fallback);
  const z = Number(value.z ?? fallback);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

export function finiteRotator(value: ScriptNumbers<"pitch" | "yaw" | "roll">): { pitch: number; yaw: number; roll: number } | null {
  if (!value || typeof value !== "object") return null;
  const pitch = Number(value.pitch ?? 0);
  const yaw = Number(value.yaw ?? 0);
  const roll = Number(value.roll ?? 0);
  return Number.isFinite(pitch) && Number.isFinite(yaw) && Number.isFinite(roll) ? { pitch, yaw, roll } : null;
}

export function finiteQuat(value: ScriptNumbers<"x" | "y" | "z" | "w">): { x: number; y: number; z: number; w: number } | null {
  if (!value || typeof value !== "object") return null;
  const x = Number(value.x ?? 0);
  const y = Number(value.y ?? 0);
  const z = Number(value.z ?? 0);
  const w = Number(value.w ?? 1);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Number.isFinite(w) ? { x, y, z, w } : null;
}

export function asScriptVec3(
  value: unknown,
): { x: number; y: number; z: number } | null {
  if (Array.isArray(value) && value.length >= 3) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    const z = Number(value[2]);
    if (![x, y, z].every(Number.isFinite)) return null;
    return { x, y, z };
  }
  if (!value || typeof value !== "object") return null;
  const record = value as { x?: unknown; y?: unknown; z?: unknown };
  const x = Number(record.x);
  const y = Number(record.y);
  const z = Number(record.z);
  if (![x, y, z].every(Number.isFinite)) return null;
  return { x, y, z };
}

export function asActorComponent(target: unknown): ActorComponent | null {
  return target instanceof ActorComponent ? target : null;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * A component by id on an actor, or anywhere in the current Scene's world (the first match in world order). With
 * `world`, the Scene-wide search answers from the per-structure component index instead of walking every actor.
 */
export function findComponentByIdFromTarget(
  target: unknown,
  componentId: string,
  actors: readonly Actor[] | undefined,
  currentScene: Scene | null,
  world?: World,
): ActorComponent | null {
  if (target instanceof Scene) {
    if (target.destroyed || currentScene !== target) return null;
    if (typeof componentId !== "string" || !componentId) return null;
    if (world) {
      const indexed = worldComponentIndex(world).componentById(componentId);
      if (!indexed) return null;
      if (!indexed.destroyed && indexed.owner && !indexed.owner.destroyed) return indexed;
      // Destroyed without a structural change since the index was built: search the live list.
      actors = world.getActors();
    }
    if (!actors) return null;
    for (const actor of actors) {
      if (actor.destroyed) continue;
      const found = findComponentById(actor, componentId);
      if (found) return found;
    }
    return null;
  }
  return findComponentById(asActor(target), componentId);
}

export function findComponentById(
  actor: Actor | null,
  componentId: string,
): ActorComponent | null {
  if (!actor || typeof componentId !== "string" || !componentId) return null;
  return (
    actor.components.find(
      (component) =>
        !component.destroyed && componentMatchesId(component, componentId),
    ) ?? null
  );
}

function componentMatchesId(
  component: ActorComponent,
  componentId: string,
): boolean {
  return component.guid === componentId || component.sourceId === componentId;
}

/**
 * Host invokes (Begin Play / Tick / Destroyed) run unbound entries.
 * Component invokes run the entry whose compiled id matches the live guid or
 * the prefab `sourceId` after instance remapping, and every `anyComponent`
 * entry (a Code class's component event method); an invoke naming no
 * component runs an `anyComponent` entry only when it is `unboundToo` (a Scene
 * Layer actor's pointer events), as it runs a graph's unbound node.
 * Leftover unbound Hit/Click does not run for every component.
 */
export function entryMatchesComponentInvoke(
  entry: { componentId?: string; anyComponent?: boolean; unboundToo?: boolean },
  invokeComponentId: string | undefined,
  self: EngineObject | null,
): boolean {
  const bound =
    typeof entry.componentId === "string" ? entry.componentId.trim() : "";
  const invoked =
    typeof invokeComponentId === "string" ? invokeComponentId.trim() : "";
  if (entry.anyComponent === true) return invoked !== "" || entry.unboundToo === true;
  if (!invoked) return !bound;
  if (!bound) return false;
  if (bound === invoked) return true;
  if (!(self instanceof Actor)) return false;
  const component = findComponentById(self, invoked);
  return component ? componentMatchesId(component, bound) : false;
}

export function isTextComponent(component: ActorComponent): boolean {
  return (
    component.classId === "Text3DComponent" ||
    component.classId === "2DTextComponent" ||
    component.classId === "2DRichTextComponent"
  );
}

export function setActorLink(
  actor: unknown,
  key: "parentId" | "ownerId",
  other: unknown,
): void {
  const target = asActor(actor);
  if (!target || target.destroyed) return;
  const linked = asActor(other);
  // A destroyed actor is a stale reference and leaves the link unchanged.
  if (linked?.destroyed) return;
  target.setVariable(key, linked && linked.guid !== target.guid ? linked.guid : null);
}

/**
 * Scripts may not close a parent cycle. Walk the proposed parent's ancestors
 * (a seen-set stops at loops already present) and refuse with a warning when
 * `child` is `parent` itself or one of `parent`'s ancestors, or the chain
 * already loops.
 */
export function refuseParentCycle(
  services: ScriptHostServices,
  child: Actor,
  parent: Actor,
  operation: string,
): boolean {
  const seen = new Set<string>();
  for (let ancestor: Actor | null = parent; ancestor; ancestor = readActorLink(services, ancestor, "parentId")) {
    if (ancestor.guid === child.guid) {
      services.log("warning", "actor", `${operation} refused: parenting ${actorLabel(child)} to ${actorLabel(parent)} would create a parent cycle.`);
      return true;
    }
    if (seen.has(ancestor.guid)) {
      services.log("warning", "actor", `${operation} refused: ${actorLabel(child)} cannot be parented to ${actorLabel(parent)} because that parent chain already contains a cycle.`);
      return true;
    }
    seen.add(ancestor.guid);
  }
  return false;
}

/**
 * Scripted `parentId` writes get Attach Actor's cycle refusal; the actor's own
 * guid is a cycle too and is refused. Other values are stored unchanged.
 */
export function writeParentId(
  services: ScriptHostServices,
  child: Actor,
  value: unknown,
): void {
  const parent = value === child.guid ? child
    : typeof value === "string" ? resolveLiveActor(services, value) : null;
  if (parent && refuseParentCycle(services, child, parent, "Set parentId")) return;
  child.setVariable("parentId", value);
}

export function readActorLink(
  services: ScriptHostServices,
  actor: unknown,
  key: "parentId" | "ownerId",
): Actor | null {
  const target = asActor(actor);
  if (!target || target.destroyed) return null;
  const id = target.getVariable(key);
  return typeof id === "string" ? resolveLiveActor(services, id) : null;
}

export function resolveLiveActor(
  services: ScriptHostServices,
  actorId: string | null | undefined,
): Actor | null {
  if (!actorId) return null;
  const actor = services.findActor?.(actorId);
  if (!actor || actor.destroyed) return null;
  return actor;
}

export function resolveLiveActors(
  services: ScriptHostServices,
  actorIds: readonly string[],
): Actor[] {
  const seen = new Set<string>();
  const actors: Actor[] = [];
  for (const id of actorIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const actor = resolveLiveActor(services, id);
    if (actor) actors.push(actor);
  }
  return actors;
}

export function vec3Arg(value: unknown): Vec3 {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    x: Number(record.x ?? 0) || 0,
    y: Number(record.y ?? 0) || 0,
    z: Number(record.z ?? 0) || 0,
  };
}

function actorOf(target: unknown): Actor | null {
  if (target instanceof Actor) return target;
  if (target instanceof ActorComponent) return target.owner;
  return null;
}

export function animationGraphComponentOf(target: unknown): ActorComponent | null {
  if (
    target instanceof ActorComponent &&
    target.classId === "AnimationGraphComponent" &&
    !target.destroyed
  ) {
    return target;
  }
  return null;
}

/** A live BehaviourTreeComponent, for Get and Set Blackboard Value; anything else is null. */
export function behaviourTreeComponentOf(target: unknown): ActorComponent | null {
  return target instanceof ActorComponent && target.classId === "BehaviourTreeComponent" && !target.destroyed ? target : null;
}

const CAMERA_CLASS_IDS: ReadonlySet<string> = new Set(["CameraComponent"]);
const LIGHT_CLASS_IDS: ReadonlySet<string> = new Set(["LightComponent", "AreaRectLightComponent", "HemisphericFillLightComponent", "Light2DComponent"]);

/** The target itself when it is a live component of these classes, else its actor's first live one. */
function liveComponentOf(target: unknown, classIds: ReadonlySet<string>): ActorComponent | null {
  if (target instanceof ActorComponent && classIds.has(target.classId)) return target.destroyed ? null : target;
  return actorOf(target)?.components.find((component) => classIds.has(component.classId) && !component.destroyed) ?? null;
}

export function cameraComponentOf(target: unknown): ActorComponent | null {
  return liveComponentOf(target, CAMERA_CLASS_IDS);
}

export function lightComponentOf(target: unknown): ActorComponent | null {
  return liveComponentOf(target, LIGHT_CLASS_IDS);
}

const SPRITE_CLASS_IDS: ReadonlySet<string> = new Set(["SpriteComponent"]);
const TILEMAP_CLASS_IDS: ReadonlySet<string> = new Set(["TilemapComponent"]);

/** A live Tilemap component, or the first of an actor's. */
export function tilemapComponentOf(target: unknown): ActorComponent | null {
  return liveComponentOf(target, TILEMAP_CLASS_IDS);
}

/** A live Sprite component, or the first of an actor's. */
export function spriteComponentOf(target: unknown): ActorComponent | null {
  return liveComponentOf(target, SPRITE_CLASS_IDS);
}

/** A layer guid string, or a live SceneLayer's guid. */
export function sceneLayerGuidOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  return value instanceof SceneLayer && !value.destroyed ? value.guid : null;
}

/**
 * The actor a Scene or Scene Layer instance placed under an authored actor id:
 * a layer instance's actors are `<layer guid>:<id>`, a streamed Scene's follow
 * its instance id map, and the main Scene's keep their ids (never a layer's).
 */
export function ownedSceneActor(
  owner: EngineObject | null,
  actorId: string,
  findActor: ((guid: string) => Actor | null | undefined) | undefined,
  resolveInstanceId: ((owner: EngineObject, id: string) => string) | undefined,
): Actor | null {
  if (!actorId) return null;
  if (owner instanceof SceneLayer) {
    const actor = findActor?.(`${owner.guid}:${actorId}`);
    return actor && actor.sceneLayerId === owner.guid ? actor : null;
  }
  if (!(owner instanceof Scene)) return null;
  const actor = findActor?.(resolveInstanceId?.(owner, actorId) ?? actorId);
  return actor && !actor.sceneLayerId ? actor : null;
}


type PointTransform = {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  scale: { x: number; y: number; z: number };
};

/** A point of `transform`'s local space in its parent's (scale, then rotation, then position). */
export function transformPoint(transform: PointTransform, point: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const r = rotateVector(transform.rotation, { x: point.x * transform.scale.x, y: point.y * transform.scale.y, z: point.z * transform.scale.z });
  return { x: r.x + transform.position.x, y: r.y + transform.position.y, z: r.z + transform.position.z };
}

/** A point of `transform`'s parent space in its local space; an axis scaled to 0 reads 0. */
export function inverseTransformPoint(transform: PointTransform, point: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const q = transform.rotation;
  const r = rotateVector({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, { x: point.x - transform.position.x, y: point.y - transform.position.y, z: point.z - transform.position.z });
  const divide = (value: number, by: number) => (by === 0 ? 0 : value / by);
  return { x: divide(r.x, transform.scale.x), y: divide(r.y, transform.scale.y), z: divide(r.z, transform.scale.z) };
}
