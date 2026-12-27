import { ENGINE_COMPONENT_CLASS_IDS, isDefaultActorClassId, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { TreeLabelPart } from "@haptic/editor-kit";
import { componentAssetGuid, componentTypeLabel } from "../panels/add-component-catalog";
import { placedActorBaseNames } from "./place-actors";

/** Asset names an actor's label reads, by what the actor stores. */
export interface ActorLabelNames {
  /** The name of the Class asset that declares a project Class id. */
  classAssetName: (classId: string) => string | undefined;
  /** An asset's name by guid: Prefabs, and the assets components show (a Model, a sound). */
  assetName: (guid: string) => string | undefined;
}

/** An actor row's label: the bare name the user renames, and the bracketed type after a custom name. */
export interface ActorLabelParts {
  name: string;
  /** `(<Type>)` when the name is custom; absent when the name is the editor's own. */
  detail?: string;
}

const ENGINE_COMPONENTS = new Set<string>(ENGINE_COMPONENT_CLASS_IDS);
/**
 * Actor classes that only hold components: their type is their first engine component's. That is plain Actors and
 * every default actor class (a 2D Text Actor reads `2D Text`, as the plain actor it replaces did), except the Scene
 * Streaming Actor, whose first component is no type of its own: it keeps its class label.
 */
function isPlainActorClass(classId: string): boolean {
  return classId === "Actor" || classId === "SceneLayerActor" || (isDefaultActorClassId(classId) && classId !== "SceneStreamingActor");
}
let placedNames: ReadonlySet<string> | null = null;

/**
 * What an actor is: its Class asset's name, else its Prefab's, else its engine class's label, or for a plain actor
 * its first engine component's (the component its Outliner icon shows), else `Actor`.
 */
export function actorTypeLabel(actor: Pick<SerializedActor, "classId" | "prefabGuid" | "components">, names: ActorLabelNames): string {
  const classAsset = names.classAssetName(actor.classId);
  if (classAsset) return classAsset;
  const prefab = actor.prefabGuid ? names.assetName(actor.prefabGuid) : undefined;
  if (prefab) return prefab;
  if (!isPlainActorClass(actor.classId)) return componentTypeLabel(actor.classId);
  const primary = actor.components.find((component) => ENGINE_COMPONENTS.has(component.classId));
  return primary ? componentTypeLabel(primary.classId) : "Actor";
}

/** Whether `candidate` (lowercase) is a name the editor gives such an actor itself: what it was placed or made from. */
function editorGivenName(candidate: string, actor: Pick<SerializedActor, "components">, typeLabel: string, names: ActorLabelNames): boolean {
  placedNames ??= new Set(placedActorBaseNames().map((name) => name.toLowerCase()));
  if (placedNames.has(candidate) || typeLabel.toLowerCase() === candidate) return true;
  return actor.components.some((component) => {
    const guid = componentAssetGuid(component.properties);
    if (guid && names.assetName(guid)?.toLowerCase() === candidate) return true;
    // A Scene Streaming actor is named after the Scene it streams.
    const streamed = component.classId === "SceneStreamingComponent" ? component.properties.sceneName : undefined;
    return typeof streamed === "string" && streamed.toLowerCase() === candidate;
  });
}

/** `name` without what Place and Duplicate append to keep names apart: ` 2`, ` Copy`, ` Copy 3`, ` 2 Copy`. */
function baseActorName(name: string): string {
  return name.trim().replace(/ Copy( \d+)?$/, "").replace(/ \d+$/, "");
}

/**
 * An actor's label parts: a name the user chose is followed by the actor's type (`Wall` and `(Mesh)`); a name the
 * editor gave it (its type, a Place Actors title or the asset it was made from, numbered or as a copy) shows alone.
 * Names compare ignoring case.
 */
export function actorLabelParts(actor: Pick<SerializedActor, "name" | "classId" | "prefabGuid" | "components">, names: ActorLabelNames): ActorLabelParts {
  const typeLabel = actorTypeLabel(actor, names);
  const given = (candidate: string) => editorGivenName(candidate.toLowerCase(), actor, typeLabel, names);
  return given(baseActorName(actor.name)) || given(actor.name.trim())
    ? { name: actor.name }
    : { name: actor.name, detail: `(${typeLabel})` };
}

/**
 * Every actor's Outliner label: its label parts, then ` (<id>)` when another actor has the same name. `labelParts` is
 * the label in pieces, all but the name muted; absent when the label is the name alone.
 */
export function sceneActorLabels(scene: Pick<SerializedScene, "actors">, names: ActorLabelNames): Map<string, ActorLabelParts & { label: string; labelParts?: TreeLabelPart[] }> {
  const counts = new Map<string, number>();
  for (const actor of scene.actors) counts.set(actor.name, (counts.get(actor.name) ?? 0) + 1);
  return new Map(scene.actors.map((actor) => {
    const parts = actorLabelParts(actor, names);
    const muted = [parts.detail, counts.get(actor.name)! > 1 ? `(${actor.id})` : undefined].filter((text) => text !== undefined);
    if (muted.length === 0) return [actor.id, { ...parts, label: parts.name }];
    return [actor.id, {
      ...parts,
      label: [parts.name, ...muted].join(" "),
      labelParts: [{ text: parts.name }, ...muted.map((text) => ({ text, muted: true }))],
    }];
  }));
}
