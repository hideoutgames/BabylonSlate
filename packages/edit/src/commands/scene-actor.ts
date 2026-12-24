import type { SerializedActor, SerializedComponent, SerializedScene } from "@haptic/core";
import type { CommandRun, EditCommand } from "../command";

/** Returns `doc` itself when `update` keeps the actor, so the stack sees a no-op. */
export function replaceActor(
  doc: SerializedScene,
  actorId: string,
  update: (actor: SerializedActor) => SerializedActor,
): SerializedScene {
  let changed = false;
  const actors = doc.actors.map((actor) => {
    if (actor.id !== actorId) return actor;
    const next = update(actor);
    changed ||= next !== actor;
    return next;
  });
  return changed ? { ...doc, actors } : doc;
}

/** A missing actor leaves `doc` unchanged; an existing one is always replaced. */
export function replaceComponent(
  doc: SerializedScene,
  actorId: string,
  componentId: string,
  update: (component: SerializedComponent) => SerializedComponent,
): SerializedScene {
  return replaceActor(doc, actorId, (actor) => ({
    ...actor,
    components: actor.components.map((component) => component.id === componentId ? update(component) : component),
  }));
}

/**
 * The run of commands that each read and change their own actor only
 * (`replaceActor`, `replaceComponent`): one pass over the actors, in which
 * every actor takes its commands in order.
 */
export const ACTOR_EDIT_RUN: CommandRun<SerializedScene> = {
  apply(doc, commands) {
    const byActor = new Map<string, EditCommand<SerializedScene>[]>();
    for (const command of commands) {
      const { actorId } = command as EditCommand<SerializedScene> & { actorId: string };
      const own = byActor.get(actorId);
      if (own) own.push(command);
      else byActor.set(actorId, [command]);
    }
    let changed = false;
    const actors = doc.actors.map((actor) => {
      const own = byActor.get(actor.id);
      if (!own) return actor;
      const next = own.reduce((alone, command) => command.apply(alone), { ...doc, actors: [actor] }).actors[0]!;
      changed ||= next !== actor;
      return next;
    });
    return changed ? { ...doc, actors } : doc;
  },
};
