import { createActor, type SerializedActor, type SerializedScene } from "@haptic/core";

/**
 * A stand-in actor for each asset that `scene`'s clips key on a component, or that `unkeyed` changes (track id to
 * value) set there: that component, with the asset in place. A viewport collects their assets with the scene's, so a
 * preview has everything its clips show, even where nothing else uses it.
 */
export function timelineKeyedAssetActors(scene: SerializedScene, unkeyed?: ReadonlyMap<string, unknown>): SerializedActor[] {
  if (!scene.timelineClips?.length) return [];
  const actors = new Map(scene.actors.map((actor) => [actor.id, actor]));
  return scene.timelineClips.flatMap((clip) => clip.objects.flatMap((object) => object.tracks.flatMap((track) => {
    const { target } = track;
    if (track.muted || track.valueType !== "asset" || target.kind !== "component") return [];
    const component = actors.get(object.actorId)?.components.find((entry) => entry.id === target.componentId);
    if (!component) return [];
    const guids = new Set([...track.keys.map((key) => key.Value), unkeyed?.get(track.id)]
      .filter((value): value is string => typeof value === "string" && value !== ""));
    return [...guids].map((guid) => createActor(`${track.id}:${guid}`, object.actorId, {
      components: [{ ...component, properties: { ...component.properties, [target.property]: guid } }],
    }));
  })));
}
