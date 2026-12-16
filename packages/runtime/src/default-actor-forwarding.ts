/**
 * Default actor classes (`ENGINE_DEFAULT_ACTOR_CLASSES`) forward to their component. Graph wrappers resolve it with
 * `ctx.getComponent` in compiled code; this module serves the runtime side: the component an actor of such a class
 * forwards to, and the Event Dispatcher a component event fires on that actor.
 */
import { jsIdent } from "@haptic/scripting";
import {
  defaultActorClass,
  engineScriptEventsFor,
  type Actor,
  type ActorComponent,
  type ClassRegistry,
  type DefaultActorClass,
} from "@haptic/object-model";

/** The default actor class `classId` is or descends from, nearest first; undefined for any other class. */
export function defaultActorRowOf(classes: ClassRegistry | undefined, classId: string): DefaultActorClass | undefined {
  const own = defaultActorClass(classId);
  if (own || !classes) return own;
  for (const ancestor of classes.ancestry(classId)) {
    const row = defaultActorClass(ancestor);
    if (row) return row;
  }
  return undefined;
}

/** The component a default actor forwards to: its first live component of the row's class (a subclass matches). */
export function forwardedComponentOf(
  classes: ClassRegistry | undefined,
  actor: Actor,
  row: DefaultActorClass,
): ActorComponent | null {
  const target = row.componentClassId;
  return actor.components.find((component) => !component.destroyed &&
    (component.classId === target || (classes?.isA(component.classId, target) ?? false))) ?? null;
}

/**
 * The dispatcher a component event fires on its default actor (the generated wrapper of the event), with its values
 * in signature order; null when `owner` is not a default actor, the component is not the one it forwards to, or the
 * component class declares no such event.
 */
export function forwardedComponentEvent(
  classes: ClassRegistry | undefined,
  owner: Actor,
  componentGuid: string,
  exportName: string,
  args: Readonly<Record<string, unknown>>,
): { name: string; values: unknown[] } | null {
  const row = defaultActorRowOf(classes, owner.classId);
  if (!row) return null;
  const component = forwardedComponentOf(classes, owner, row);
  if (!component || component.guid !== componentGuid) return null;
  const event = engineScriptEventsFor(row.componentClassId).find((entry) => entry.exportName === exportName);
  if (!event) return null;
  return { name: jsIdent(event.name), values: (event.params ?? []).map((pin) => args[pin.name]) };
}
