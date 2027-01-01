import { isLightOnlyCollider } from "@haptic/core";
import { parseRigidBodyProperties } from "./component-props";

/**
 * Whether a Collider carves the nav bake (in 2D also: stands under editor Drop): `always` whenever it blocks physics,
 * `never` not at all, `auto` on a 2D NavMesh only while it stays in place and on a Ground one never (that bakes Mesh
 * geometry).
 */
export type ColliderAffectsNavigation = "auto" | "always" | "never";

export const COLLIDER_AFFECTS_NAVIGATION: readonly ColliderAffectsNavigation[] = ["auto", "always", "never"];

export function parseColliderAffectsNavigation(value: unknown): ColliderAffectsNavigation {
  return value === "always" || value === "never" ? value : "auto";
}

type NavComponent = { classId: string; properties?: Record<string, unknown> };
type NavActor = { id?: string; parentId?: string | null; components: readonly NavComponent[] };

/**
 * How an actor's own body moves, as `PhysicsBodyClassifier.classify` decides it for a 2D world: Movement makes it
 * move (a capsule or a steered Rigid Body); a Rigid Body moves unless static; a Tilemap or Blocking Volume is an
 * implicit static body; anything else has no body, so its Colliders are not simulated.
 */
export function navBodyMotion(actor: NavActor): "static" | "moving" | "none" {
  if (actor.components.some((component) => component.classId === "MovementComponent")) return "moving";
  const rigid = actor.components.find((component) => component.classId === "RigidBodyComponent");
  if (rigid) return parseRigidBodyProperties(rigid.properties).motionType === "static" ? "static" : "moving";
  return actor.components.some((component) => component.classId === "TilemapComponent" || component.classId === "BlockingVolumeComponent")
    ? "static"
    : "none";
}

/** Whether the bake treats an actor as moving: its own body moves (`navBodyMotion`), or a Nav Agent steers it. */
function navActorMoves(actor: NavActor): boolean {
  return navBodyMotion(actor) === "moving" || actor.components.some((component) => component.classId === "NavAgentComponent");
}

/**
 * Whether an actor's Colliders and Meshes stay put: it does not move itself (`navActorMoves`: a moving body or a Nav
 * Agent; a static body or none, an authored fixed shape, stays), and no ancestor moves it (a static body under a
 * moving one is hosted on that body, as `PhysicsHosting` does, and a bodiless child follows its parent). A parent
 * cycle stops the walk.
 */
export function navActorStaysPut(actor: NavActor, actorsById?: ReadonlyMap<string, NavActor>): boolean {
  if (navActorMoves(actor)) return false;
  const seen = new Set<string>();
  for (let parentId = actor.parentId; parentId && actorsById && !seen.has(parentId);) {
    seen.add(parentId);
    const parent = actorsById.get(parentId);
    if (!parent) break;
    if (navActorMoves(parent)) return false;
    parentId = parent.parentId;
  }
  return true;
}

/**
 * Whether a Mesh component's geometry carves the bake of a Ground NavMesh: `always` always, `never` never, `auto` only when its
 * actor stays put (`navActorStaysPut`), so a character's own Mesh never blocks the navmesh it walks on.
 */
export function meshAffectsNavigation(
  actor: NavActor,
  mesh: NavComponent,
  actorsById?: ReadonlyMap<string, NavActor>,
): boolean {
  const mode = parseColliderAffectsNavigation(mesh.properties?.affectsNavigation);
  if (mode !== "auto") return mode === "always";
  return navActorStaysPut(actor, actorsById);
}

/**
 * Whether a Collider carves the nav bake (a 2D one walls it and editor Drop stands on it). Never a trigger or a Light
 * Only Collider; `never` never; `always` always, moving or not; `auto` in 2D only when its actor stays put
 * (`navActorStaysPut`), and in 3D never, so a 3D bake is its Mesh geometry unless a Collider asks for more. `world` is
 * the asker's: a NavMesh's own Plane (X/Y is 2D), or for Drop the Scene's.
 */
export function colliderAffectsNavigation(
  actor: NavActor,
  collider: NavComponent,
  actorsById?: ReadonlyMap<string, NavActor>,
  world: "2d" | "3d" = "2d",
): boolean {
  const properties = collider.properties ?? {};
  if (properties.isTrigger === true || isLightOnlyCollider(properties.blocks, properties.shape)) return false;
  const mode = parseColliderAffectsNavigation(properties.affectsNavigation);
  if (mode !== "auto") return mode === "always";
  return world === "2d" && navActorStaysPut(actor, actorsById);
}
