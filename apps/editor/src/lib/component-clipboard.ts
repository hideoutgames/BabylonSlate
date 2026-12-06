import {
  DEFORMER_COMPONENT_CLASS_ID,
  isFocusTargetClass,
  normalizeMaterialInstanceOverrides,
  type MaterialInstanceOverrides,
  type SerializedComponent,
} from "@haptic/core";
import { patchInspectorComponentProperty } from "./mesh-material-properties";

/** A component as the Inspector's card menu copies it: its class and data, never its identity or placement. */
export interface CopiedComponent {
  classId: string;
  properties: Record<string, unknown>;
  materialInstance?: MaterialInstanceOverrides;
}

const FOCUS_NEIGHBOR_KEYS = ["focusUp", "focusDown", "focusLeft", "focusRight"] as const;
const CABLE_TARGET_KEYS = ["targetActorId", "targetComponentId"] as const;
const CONSTRAINT_TARGET_KEYS = ["targetActorId"] as const;

/** Property keys beyond `sceneObjectReferenceKeys` that tie a component to other objects of its document. */
const OTHER_REFERENCE_KEYS: Readonly<Record<string, readonly string[]>> = {
  RenderTargetCaptureComponent: ["actorIds"],
  [DEFORMER_COMPONENT_CLASS_ID]: ["targetMeshComponentId"],
  // The streamed Scene and the label it writes on the actor's editor-only 3D Text (`setSceneStreamingTarget`).
  SceneStreamingComponent: ["sceneGuid", "sceneName"],
  WaterBuoyancyComponent: ["waterActorId"],
};

/** Property keys holding one Scene actor or component id: an actor copy clears those whose target it leaves behind. */
export function sceneObjectReferenceKeys(classId: string): readonly string[] {
  if (isFocusTargetClass(classId)) return FOCUS_NEIGHBOR_KEYS;
  if (classId === "CableComponent") return CABLE_TARGET_KEYS;
  if (classId === "PhysicsConstraintComponent") return CONSTRAINT_TARGET_KEYS;
  return [];
}

/** Every property key that ties a component to other objects of its document: a pasted component keeps its own. */
export function componentReferenceKeys(classId: string): readonly string[] {
  const other = OTHER_REFERENCE_KEYS[classId];
  return other ? [...sceneObjectReferenceKeys(classId), ...other] : sceneObjectReferenceKeys(classId);
}

/** What placing a component in its parent stores among its properties, like a transform: never pasted. */
const PLACEMENT_KEYS = ["layoutSlot"] as const;

/** The part of `component` the card menu's Copy takes. */
export function copyComponentData(component: Pick<SerializedComponent, "classId" | "properties" | "materialInstance">): CopiedComponent {
  const materialInstance = normalizeMaterialInstanceOverrides(component.materialInstance);
  return {
    classId: component.classId,
    properties: structuredClone(component.properties),
    ...(materialInstance ? { materialInstance: structuredClone(materialInstance) } : {}),
  };
}

/**
 * `target` with `copied`'s data: its properties become the copy's (keys the copy lacks are removed) and its Material
 * Instance overrides the copy's. The target keeps its identity, name, category, hierarchy, prefab link, overrides,
 * transform, its placement in its parent (`layoutSlot`) and every property that references other objects of its
 * document (`componentReferenceKeys`). A copy of another class leaves `target` as it is.
 */
export function pasteComponentData<T extends SerializedComponent>(target: T, copied: CopiedComponent): T {
  if (copied.classId !== target.classId) return target;
  const properties: Record<string, unknown> = structuredClone(copied.properties);
  for (const key of [...PLACEMENT_KEYS, ...componentReferenceKeys(target.classId)]) {
    if (Object.hasOwn(target.properties, key)) properties[key] = target.properties[key];
    else delete properties[key];
  }
  const next: T = { ...target, properties };
  if (copied.materialInstance) next.materialInstance = structuredClone(copied.materialInstance);
  else delete next.materialInstance;
  // A Deformer stores its normalized cage, as an edit of any of its fields writes it.
  if (target.classId === DEFORMER_COMPONENT_CLASS_ID) {
    next.properties = patchInspectorComponentProperty(next, "targetMeshComponentId", properties.targetMeshComponentId);
  }
  return next;
}
