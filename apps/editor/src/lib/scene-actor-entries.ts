import { actorCameraComponent, type SerializedScene } from "@haptic/core";
import { walkAncestry, type SceneActorPickerEntry } from "@haptic/editor-kit";
import { sceneActorDisplayNames } from "./scene-actor-names";

/**
 * The Default Camera picker's rows: every placed actor, those with a Camera
 * component first under Camera Actors, then the rest under Other Actors (Play
 * stays on the Layer Camera for one of those).
 */
export function sceneDefaultCameraEntries(scene: SerializedScene): SceneActorPickerEntry[] {
  const names = sceneActorDisplayNames(scene);
  const entry = (actor: SerializedScene["actors"][number], group: string): SceneActorPickerEntry =>
    ({ actorId: actor.id, actorName: names.get(actor.id)!, classId: actor.classId, group });
  return [
    ...scene.actors.filter((actor) => actorCameraComponent(actor)).map((actor) => entry(actor, "Camera Actors")),
    ...scene.actors.filter((actor) => !actorCameraComponent(actor)).map((actor) => entry(actor, "Other Actors")),
  ];
}

/** A placed actor's name as pickers show it, told apart from actors that share it. */
export function sceneActorDisplayLabel(scene: SerializedScene, actorId: string | null): string | undefined {
  if (!actorId || !scene.actors.some((actor) => actor.id === actorId)) return undefined;
  return sceneActorDisplayNames(scene).get(actorId);
}

/**
 * The placed actors an Object variable of `classId` can hold (any actor for Object or no Class), or null when `classId`
 * is a Class no actor is of, such as a component's.
 */
export function sceneActorEntriesOf(
  actors: readonly Pick<SerializedScene["actors"][number], "id" | "name" | "classId">[],
  classId: string | undefined,
  names: ReadonlyMap<string, string>,
  parentOf: (id: string) => string | null | undefined,
): SceneActorPickerEntry[] | null {
  const any = !classId || classId === "Object";
  if (!any && !walkAncestry(classId, parentOf).includes("Actor")) return null;
  return actors
    .filter((actor) => any || walkAncestry(actor.classId, parentOf).includes(classId))
    .map((actor) => ({ actorId: actor.id, actorName: names.get(actor.id) ?? actor.name, classId: actor.classId }));
}
