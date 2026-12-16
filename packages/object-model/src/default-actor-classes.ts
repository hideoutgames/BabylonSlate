/**
 * The default actor classes, as the object model sees them. The table lives in `@haptic/core`
 * (`ENGINE_DEFAULT_ACTOR_CLASSES`) because scene normalization and the node catalog read it too; the class registry
 * registers each row, `ENGINE_BASE_CLASSES` makes each extendable, and `engine-script-api.ts` generates its wrappers.
 */
export {
  ENGINE_DEFAULT_ACTOR_CLASSES,
  ENGINE_DEFAULT_ACTOR_CLASS_IDS,
  componentTargetAcceptedClassIds,
  defaultActorClass,
  defaultActorClassForComponent,
  isDefaultActorClassId,
  placedActorClassId,
  sceneLayerActorClassId,
  type DefaultActorClass,
} from "@haptic/core";
