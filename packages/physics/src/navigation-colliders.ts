import { parseRigidBodyProperties } from "./component-props";

/**
 * Whether a 2D Collider walls the nav bake and stands under editor Drop: `auto` only while it stays in place, `always` whenever it blocks physics, `never` not at all.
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

/**
 * Whether an actor's Colliders stay put: its own body does not move (a static body, or none: an authored fixed
 * shape), and no ancestor moves it (a static body under a moving one is hosted on that body, as `PhysicsHosting`
 * does, and a bodiless child follows its parent). A parent cycle stops the walk.
 */
export function navActorStaysPut(actor: NavActor, actorsById?: ReadonlyMap<string, NavActor>): boolean {
  if (navBodyMotion(actor) === "moving") return false;
  const seen = new Set<string>();
  for (let parentId = actor.parentId; parentId && actorsById && !seen.has(parentId);) {
    seen.add(parentId);
    const parent = actorsById.get(parentId);
    if (!parent) break;
    if (navBodyMotion(parent) === "moving") return false;
    parentId = parent.parentId;
  }
  return true;
}

/**
 * Whether a 2D Collider walls the nav bake (and editor Drop stands on it). Never a trigger or a Light Only Collider;
 * `never` never; `always` always; `auto` only when its actor stays put (`navActorStaysPut`).
 */
export function colliderAffectsNavigation(
  actor: NavActor,
  collider: NavComponent,
  actorsById?: ReadonlyMap<string, NavActor>,
): boolean {
  const properties = collider.properties ?? {};
  if (properties.isTrigger === true || properties.blocks === "light") return false;
  const mode = parseColliderAffectsNavigation(properties.affectsNavigation);
  if (mode !== "auto") return mode === "always";
  return navActorStaysPut(actor, actorsById);
}
