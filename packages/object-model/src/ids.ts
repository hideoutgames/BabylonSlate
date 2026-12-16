import {
  ENGINE_COMPONENT_CLASS_IDS,
  ENGINE_DEFAULT_ACTOR_CLASS_IDS,
  SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS,
  isSceneLayerDeniedComponent,
  type EngineComponentClassId,
} from "@haptic/core";

export { ENGINE_COMPONENT_CLASS_IDS, SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS };
export type { EngineComponentClassId };

/** Hidden abstract base of both subsystem kinds; never user-selectable or instantiated. */
export const SUBSYSTEM_CLASS_ID = "Subsystem";
/** Session-lifetime subsystem base users can parent to. */
export const GAME_SUBSYSTEM_CLASS_ID = "GameSubsystem";
/** Main-scene-lifetime subsystem base users can parent to. */
export const SCENE_SUBSYSTEM_CLASS_ID = "SceneSubsystem";

/** A letter of a 2D Rich Text that custom Appear Modes and Letter Effects pose; engine-made, never subclassed. */
export const RICH_TEXT_2D_LETTER_CLASS_ID = "RichText2DLetter";
/** Base of Classes that script how each letter of a 2D Rich Text appears. */
export const RICH_TEXT_2D_APPEAR_MODE_CLASS_ID = "RichText2DAppearMode";
/** Base of Classes that script a continuous letter effect, applied with the `[fx=ClassName]` tag. */
export const RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID = "RichText2DLetterEffect";
/** Base of Classes that define a Rich Text tag of their own and the markup it turns into (Get Tag, Decorate). */
export const RICH_TEXT_2D_DECORATOR_CLASS_ID = "RichText2DDecorator";
/** Base of Classes that script an easing curve by overriding Evaluate; listed as `<Class> (Custom)` with the built-in curves. */
export const CUSTOM_EASING_CURVE_CLASS_ID = "CustomEasingCurve";

/** Stable engine base class ids (Content Browser / class registry). */
export const ENGINE_BASE_CLASS_IDS = [
  "Object",
  "MaterialObject",
  "LayerCamera",
  "SceneCameraManager",
  RICH_TEXT_2D_LETTER_CLASS_ID,
  "FloatCurveObject",
  "VectorCurveObject",
  "ColorCurveObject",
  "TimelineClip",
  "Timeline",
  "Actor",
  "RenderTargetCapture",
  "Scene",
  "SceneLayer",
  "SceneLayerActor",
  "SceneLayerActorSwitcher",
  "SceneStreamingActor",
  // The default actor classes (`ENGINE_DEFAULT_ACTOR_CLASSES`): RenderTargetCapture and SceneStreamingActor are above.
  ...ENGINE_DEFAULT_ACTOR_CLASS_IDS.filter((id) => id !== "RenderTargetCapture" && id !== "SceneStreamingActor"),
  "ActorComponent",
  "GameInstance",
  SUBSYSTEM_CLASS_ID,
  GAME_SUBSYSTEM_CLASS_ID,
  SCENE_SUBSYSTEM_CLASS_ID,
  "FunctionLibrary",
  "DebugCommand",
  "EditorUtilityObject",
  "EditorFunctionLibrary",
  "BTTask",
  "BTDecorator",
  "BTService",
  "BTComposite",
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  CUSTOM_EASING_CURVE_CLASS_ID,
] as const;

/**
 * Engine bases that stay locked and known to validation but are never offered
 * in parent, type or Cast pickers.
 */
const HIDDEN_ENGINE_BASE_CLASS_IDS = [SUBSYSTEM_CLASS_ID] as const;

export function isHiddenEngineBaseClassId(classId: string): boolean {
  return (HIDDEN_ENGINE_BASE_CLASS_IDS as readonly string[]).includes(classId);
}

export function isSceneLayerAllowedComponent(classId: string): boolean {
  return !isSceneLayerDeniedComponent(classId);
}

export function isSceneLayerExclusiveComponent(classId: string): boolean {
  return (SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS as readonly string[]).includes(
    classId,
  );
}

/** Live Scene instance class id for a Content Browser Scene asset. */
export function sceneAssetClassId(assetGuid: string): string {
  return `Scene:${assetGuid}`;
}

export function isSceneAssetClassId(classId: string): boolean {
  return classId === "Scene" || classId.startsWith("Scene:");
}

/**
 * Class of every live instance of a Content Browser Scene Layer asset; its
 * SceneLayerScript compiles under this id. `SceneLayer` itself is a locked
 * engine id, so a script needs its own subclass.
 */
export function sceneLayerAssetClassId(assetGuid: string): string {
  return `SceneLayer:${assetGuid}`;
}

export function isSceneLayerAssetClassId(classId: string): boolean {
  return classId.startsWith("SceneLayer:");
}

/** Parent of a Scene or Scene Layer asset class; undefined for any other id. */
export function embeddedScriptParentOf(classId: string): "Scene" | "SceneLayer" | undefined {
  if (classId.startsWith("Scene:")) return "Scene";
  if (isSceneLayerAssetClassId(classId)) return "SceneLayer";
  return undefined;
}
export function isLockedEngineClassId(classId: string): boolean {
  if ((ENGINE_BASE_CLASS_IDS as readonly string[]).includes(classId)) {
    return true;
  }
  if ((ENGINE_COMPONENT_CLASS_IDS as readonly string[]).includes(classId)) {
    return true;
  }
  return ENGINE_BT_BUILTIN_CLASSES.some((entry) => entry.id === classId);
}

/** Built-in behaviour-tree classes users can inherit (engineplan §14.1). */
export const ENGINE_BT_BUILTIN_CLASSES = [
  { id: "BTTask_Wait", parentClassId: "BTTask" },
  { id: "BTTask_MoveTo", parentClassId: "BTTask" },
  { id: "BTTask_MoveToBlackboardKey", parentClassId: "BTTask" },
  { id: "BTTask_RotateToFace", parentClassId: "BTTask" },
  { id: "BTTask_PlayAnimation", parentClassId: "BTTask" },
  { id: "BTTask_PlaySound", parentClassId: "BTTask" },
  { id: "BTTask_SetBlackboardValue", parentClassId: "BTTask" },
  { id: "BTDecorator_Loop", parentClassId: "BTDecorator" },
  { id: "BTDecorator_Cooldown", parentClassId: "BTDecorator" },
  { id: "BTDecorator_TimeLimit", parentClassId: "BTDecorator" },
  { id: "BTDecorator_BlackboardIsSet", parentClassId: "BTDecorator" },
  { id: "BTDecorator_CompareBlackboardValue", parentClassId: "BTDecorator" },
  { id: "BTService_SetBlackboardValue", parentClassId: "BTService" },
  { id: "BTComposite_Selector", parentClassId: "BTComposite" },
  { id: "BTComposite_Sequence", parentClassId: "BTComposite" },
  { id: "BTComposite_Parallel", parentClassId: "BTComposite" },
] as const;
