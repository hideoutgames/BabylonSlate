import type { Actor, World } from "@haptic/object-model";
import { WorldActorLists } from "./world-actor-lists";

const NO_LAYER: readonly string[] = Object.freeze([]);
const inNoLayer = (actor: Actor): boolean => actor.sceneLayerId === null;
const indexes = new WeakMap<World, WorldActorLists>();

/**
 * The actors of one Scene Layer instance, in `world.getActors()` order, so a layer walks only its own actors instead of
 * the whole World. Kept from the World's structure changes (`WorldActorLists`): the same array answers until an actor
 * joins or leaves this layer, whatever spawns or ends elsewhere.
 */
export function sceneLayerActors(world: World, layerId: string): readonly Actor[] {
  let lists = indexes.get(world);
  if (!lists) indexes.set(world, lists = new WorldActorLists(world, (actor) => actor.sceneLayerId === null ? NO_LAYER : [actor.sceneLayerId], inNoLayer));
  return lists.read(layerId);
}
