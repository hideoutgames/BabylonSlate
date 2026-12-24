import { patchComponentProperties, updateDeformerProperties, variableOverrideMemberId, type SerializedComponent } from "@haptic/core";
import { MESH_MATERIAL_KEYS } from "./component-overrides";
import { retargetCableProperties } from "./cable-property-rows";

/** Picker-only value; persisted components store a source and an optional guid. */
export const MODEL_MATERIALS_PICKER_VALUE = "__model_materials__";

export const MODEL_MATERIALS_PICKER_ENTRY = {
  guid: MODEL_MATERIALS_PICKER_VALUE,
  name: "Model Materials",
  type: "Material",
};

/** The properties with one Details field written; `undefined` leaves a Mesh's Material to its Model or its Class. */
export function patchInspectorComponentProperty(
  component: SerializedComponent,
  property: string,
  value: unknown,
): Record<string, unknown> {
  if (component.classId === "DeformerComponent") return { ...updateDeformerProperties(component.properties, property, value) };
  if (component.classId === "CableComponent" && (property === "targetActorId" || property === "targetComponentId") &&
    (value || null) !== (component.properties[property] || null)) {
    return retargetCableProperties(component.properties, property, value);
  }
  if (component.classId === "MeshComponent" && property === "materialGuid") {
    if (value === undefined) {
      const properties = { ...component.properties };
      for (const key of MESH_MATERIAL_KEYS) delete properties[key];
      return properties;
    }
    const inherit = value === MODEL_MATERIALS_PICKER_VALUE;
    const properties: Record<string, unknown> = {
      ...component.properties,
      materialGuid: inherit ? null : value,
    };
    // Only None needs a marker. Removing redundant source keys lets prefab
    // resets resume inheriting subsequent changes to the prefab's material.
    if (!inherit && !value) properties.materialSource = "override";
    else delete properties.materialSource;
    return properties;
  }
  return patchComponentProperties(component.properties, property, value);
}

/**
 * `component` with one Details field written: a `var:<member id>` field (`variableOverrideKey`) is the value of a Class
 * variable, kept in `variables` (undefined removes it, so the Class's value applies); any other is a property,
 * written with `patchInspectorComponentProperty` and `alsoSet`.
 */
export function patchInspectorComponentField(
  component: SerializedComponent,
  property: string,
  value: unknown,
  alsoSet?: Readonly<Record<string, unknown>>,
): SerializedComponent {
  const memberId = variableOverrideMemberId(property);
  if (memberId === null) {
    return { ...component, properties: { ...patchInspectorComponentProperty(component, property, value), ...alsoSet } };
  }
  const variables = { ...(component.variables ?? {}) };
  if (value === undefined) delete variables[memberId];
  else variables[memberId] = value;
  const next: SerializedComponent = { ...component };
  if (Object.keys(variables).length > 0) next.variables = variables;
  else delete next.variables;
  return next;
}
