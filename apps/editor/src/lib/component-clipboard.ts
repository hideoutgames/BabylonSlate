import {
  DEFORMER_COMPONENT_CLASS_ID,
  holdsScenePropertyReference,
  isFocusTargetClass,
  normalizeMaterialInstanceOverrides,
  overlaySlotParentClassUsesPadding,
  type ClassVariableValues,
  type MaterialInstanceOverrides,
  type SerializedComponent,
} from "@haptic/core";
import { patchInspectorComponentProperty } from "./mesh-material-properties";

/** A component as the Inspector's card menu copies it: its class and data, never its identity or placement. */
export interface CopiedComponent {
  classId: string;
  properties: Record<string, unknown>;
  variables?: ClassVariableValues;
  materialInstance?: MaterialInstanceOverrides;
}

const FOCUS_NEIGHBOR_KEYS = ["focusUp", "focusDown", "focusLeft", "focusRight"] as const;
const CABLE_TARGET_KEYS = ["targetActorId", "targetComponentId"] as const;
const CONSTRAINT_TARGET_KEYS = ["targetActorId"] as const;

/** Property keys beyond `sceneObjectReferenceKeys` that tie a component to other objects of its document. */
const OTHER_REFERENCE_KEYS: Readonly<Record<string, readonly string[]>> = {
  RenderTargetCaptureComponent: ["actorIds"],
  [DEFORMER_COMPONENT_CLASS_ID]: ["targetMeshComponentId"],
  MovementComponent: ["colliderComponentId"],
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

/**
 * What the Inspector's **Layout** section shows (`componentPropertySections`), stored among the component's
 * properties: how its parent places it (`layoutSlot`), its Size Limits (`layoutSize`) and, on a slot parent that is not
 * a layout box, its Container (`layoutContainer`). It stays with the target like a transform; a layout box's Clipping
 * (its `layoutContainer`) is one of its own rows and is pasted.
 */
export function componentLayoutKeys(classId: string): readonly string[] {
  return overlaySlotParentClassUsesPadding(classId) ? ["layoutSlot", "layoutSize", "layoutContainer"] : ["layoutSlot", "layoutSize"];
}

/** The part of `component` the card menu's Copy takes. */
export function copyComponentData(component: Pick<SerializedComponent, "classId" | "properties" | "variables" | "materialInstance">): CopiedComponent {
  const materialInstance = normalizeMaterialInstanceOverrides(component.materialInstance);
  return {
    classId: component.classId,
    properties: structuredClone(component.properties),
    ...(component.variables ? { variables: structuredClone(component.variables) } : {}),
    ...(materialInstance ? { materialInstance: structuredClone(materialInstance) } : {}),
  };
}

/**
 * `target` with `copied`'s data: its properties and Class variable values become the copy's (keys the copy lacks are
 * removed) and its Material Instance overrides the copy's. The target keeps its identity, name, category, hierarchy, prefab link, overrides,
 * transform, what its Layout section shows (`componentLayoutKeys`) and every property that references other objects of its
 * document (`componentReferenceKeys`). A copy of another class leaves `target` as it is.
 */
export function pasteComponentData<T extends SerializedComponent>(target: T, copied: CopiedComponent): T {
  if (copied.classId !== target.classId) return target;
  const properties: Record<string, unknown> = structuredClone(copied.properties);
  for (const key of [...componentLayoutKeys(target.classId), ...componentReferenceKeys(target.classId)]) {
    if (Object.hasOwn(target.properties, key)) properties[key] = target.properties[key];
    else delete properties[key];
  }
  const next: T = { ...target, properties };
  // An Object variable's value names an actor of the copy's own Scene, so the target keeps its own.
  const variables: Record<string, unknown> = {};
  for (const [memberId, value] of Object.entries(copied.variables ?? {})) {
    if (!holdsScenePropertyReference(value)) variables[memberId] = structuredClone(value);
  }
  for (const [memberId, value] of Object.entries(target.variables ?? {})) {
    if (holdsScenePropertyReference(value)) variables[memberId] = value;
  }
  if (Object.keys(variables).length > 0) next.variables = variables;
  else delete next.variables;
  if (copied.materialInstance) next.materialInstance = structuredClone(copied.materialInstance);
  else delete next.materialInstance;
  // A Deformer stores its normalized cage, as an edit of any of its fields writes it.
  if (target.classId === DEFORMER_COMPONENT_CLASS_ID) {
    next.properties = patchInspectorComponentProperty(next, "targetMeshComponentId", properties.targetMeshComponentId);
  }
  return next;
}
