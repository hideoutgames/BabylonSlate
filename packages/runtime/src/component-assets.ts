import type { Actor, ActorComponent } from "@haptic/object-model";

type AssetComponent = { getVariable(name: string): unknown };

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The asset a component names in `property`, else in its `assetGuid`, now. `ActorComponent.assetGuid` is no answer: it
 * keeps the asset the component was placed with once `property` is emptied.
 */
function assetNamedBy(component: AssetComponent, property: string): string | null {
  return nonEmptyString(component.getVariable(property)) ?? nonEmptyString(component.getVariable("assetGuid"));
}

/** The tree asset a BehaviourTreeComponent runs, or null without one. */
export function behaviourTreeGuidOf(component: AssetComponent): string | null {
  return assetNamedBy(component, "treeGuid");
}

/** The graph asset an AnimationGraphComponent runs, or null without one. */
export function animGraphGuidOf(component: AssetComponent): string | null {
  return assetNamedBy(component, "graphGuid");
}

/** The Particle System a ParticleComponent plays, or null without one. */
export function particleSystemGuidOf(component: AssetComponent): string | null {
  return assetNamedBy(component, "particleSystemGuid");
}

/**
 * The one BehaviourTreeComponent whose tree an actor evaluates: its first live one. An actor's
 * other Behaviour Tree components never run.
 */
export function evaluatedBehaviourTreeComponent(actor: Actor): ActorComponent | undefined {
  return actor.components.find((component) => component.classId === "BehaviourTreeComponent" && !component.destroyed);
}

/** A Mesh component's Mesh Kind, the shape it draws and collides as without a Model: Box until one is set. */
export function meshKindOf(component: ActorComponent): string {
  const kind = component.getVariable("meshKind");
  return typeof kind === "string" ? kind : "box";
}
