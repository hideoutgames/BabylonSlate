import { Actor, type ActorComponent } from "@haptic/object-model";
import { reportCodeMistake } from "./destroyed-access";
import { asActor, asActorComponent, vec3Arg } from "./script-host-helpers";
import type { ComponentFunctionHost } from "./script-component-functions";

const DESTROYED_INPUT = "script.destroyed_input";

/** The component of `actor` that a stored target names: its own ID wins over the one a Class gave it. */
export function ownedComponent(actor: Actor, id: string): ActorComponent | null {
  let inherited: ActorComponent | null = null;
  for (const component of actor.components) {
    if (component.destroyed) continue;
    if (component.guid === id) return component;
    if (component.sourceId === id) inherited ??= component;
  }
  return inherited;
}

/** Stores `values` and sends what changed once, whatever their number. */
function writeProperties(host: ComponentFunctionHost, component: ActorComponent, values: Readonly<Record<string, unknown>>): void {
  const changed = Object.entries(values).filter(([key, value]) => JSON.stringify(component.getVariable(key)) !== JSON.stringify(value));
  for (const [key, value] of changed) component.setVariable(key, value);
  const last = changed.at(-1);
  if (last) host.applyComponentVariable(component, last[0], last[1]);
}

/** What the Cable's end is attached to, as its Inspector's Target Actor and Target Component say; null for an end that hangs. */
function attachedTo(cable: ActorComponent, world: ComponentFunctionHost["services"]): { actor: Actor | null; component: ActorComponent | null } {
  const nothing = { actor: null, component: null };
  if (cable.getVariable("attachEnd") === false) return nothing;
  const [actorId, componentId] = ["targetActorId", "targetComponentId"].map((key) => String(cable.getVariable(key) ?? ""));
  const actor = actorId ? world.findActor?.(actorId) ?? null : cable.owner;
  if (!(actor instanceof Actor) || actor.destroyed) return nothing;
  const component = componentId ? ownedComponent(actor, componentId) : null;
  // With no target the end is pinned to a place of the cable's own.
  return actorId || component ? { actor, component } : nothing;
}

/**
 * The functions that choose what a component works on by reference, where its properties store IDs: the Cable's end and
 * the Deformer's Mesh. Undefined for any other.
 */
export function componentTargetFunction(
  host: ComponentFunctionHost, component: ActorComponent, name: string, args: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const refuse = (message: string, code = "script.wrong_target") => { reportCodeMistake(host.services, { severity: "warning", code, message }); return {}; };
  if (component.classId === "CableComponent") {
    if (name === "getCableAttachedActor") return { actor: attachedTo(component, host.services).actor };
    if (name === "getCableAttachedComponent") return { component: attachedTo(component, host.services).component };
    if (name !== "setCableAttachEndTo") return undefined;
    const target = asActorComponent(args.component), actor = asActor(args.actor) ?? target?.owner ?? null;
    if (!actor && !target && args.actor == null && args.component == null) {
      writeProperties(host, component, { targetActorId: "", targetComponentId: "", attachEnd: false });
      return {};
    }
    if (!(actor instanceof Actor) || actor.destroyed || target?.destroyed) {
      return refuse("Set Attach End to got a destroyed actor or component, so the Cable keeps its end. Check it with Is Valid, or give it None to let the end go.", DESTROYED_INPUT);
    }
    if (target && target.owner !== actor) return refuse("Set Attach End to got a component of another actor than Actor, so the Cable keeps its end. Leave Actor empty to use the component's own.");
    if (actor.sceneLayerId) return refuse("Set Attach End to got an actor of a Scene Layer, which a Cable cannot reach, so it keeps its end.");
    const offset = vec3Arg(args.endPosition);
    writeProperties(host, component, { targetActorId: actor.guid, targetComponentId: target?.guid ?? "", endPosition: offset, attachEnd: true });
    return {};
  }
  if (component.classId === "DeformerComponent") {
    if (name === "getDeformerTargetMesh") {
      const id = String(component.getVariable("targetMeshComponentId") ?? ""), owner = component.owner;
      const mesh = id && owner instanceof Actor ? ownedComponent(owner, id) : null;
      return { mesh: mesh?.classId === "MeshComponent" ? mesh : null };
    }
    if (name !== "setDeformerTargetMesh") return undefined;
    const mesh = asActorComponent(args.mesh);
    if (args.mesh != null && mesh?.classId !== "MeshComponent") return refuse("Set Target Mesh got something that is no Mesh, so the Deformer keeps its own. Give it a Mesh of its actor, or None to deform none.");
    if (mesh?.destroyed) {
      return refuse("Set Target Mesh got a destroyed Mesh, so the Deformer keeps its own. Check it with Is Valid, or give it None to deform none.", DESTROYED_INPUT);
    }
    if (mesh && mesh.owner !== component.owner) return refuse("Set Target Mesh got a Mesh of another actor, so the Deformer keeps its own. A Deformer deforms a Mesh of its own actor.");
    writeProperties(host, component, { targetMeshComponentId: mesh?.guid ?? "" });
    return {};
  }
  return undefined;
}
