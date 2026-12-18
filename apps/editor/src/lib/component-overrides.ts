import {
  identitySerializedTransform,
  normalizeMaterialInstanceOverrides,
  variableOverrideKey,
  variableOverrideMemberId,
  type SerializedComponent,
  type SerializedTransform,
} from "@haptic/core";
import { stableStringify } from "@haptic/assets";

/**
 * Override keys a component row stores for the fields it owns over the row it
 * follows: a placed instance's row over its Class or Prefab template row, and a
 * subclass's row over the row it inherits. Property keys name `properties`
 * entries; these name component fields.
 */
export const PREFAB_TRANSFORM_OVERRIDE = "transform";
export const PREFAB_PARENT_OVERRIDE = "parentId";
export const PREFAB_MATERIAL_INSTANCE_OVERRIDE = "materialInstance";
export const PREFAB_NAME_OVERRIDE = "name";

/** Override keys that name component fields rather than `properties` entries. */
export function isFieldOverride(key: string): boolean {
  return key === PREFAB_TRANSFORM_OVERRIDE || key === PREFAB_PARENT_OVERRIDE ||
    key === PREFAB_MATERIAL_INSTANCE_OVERRIDE || key === PREFAB_NAME_OVERRIDE;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * Allocation-free walk that proves two values serialise alike: equal
 * primitives, arrays with equal items, plain objects with the same keys
 * (absent and undefined alike, as in JSON) holding equal values. False only
 * means unproven: `jsonEqual` then compares the serialisations, so this is
 * what keeps an in-sync instance from being serialised twice per sync.
 */
export function plainDataEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      if (!plainDataEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (!isPlainObject(left) || !isPlainObject(right)) return false;
  let count = 0;
  for (const key in left) {
    const value = left[key];
    if (value === undefined) continue;
    count += 1;
    if (!plainDataEqual(value, right[key])) return false;
  }
  for (const key in right) {
    if (right[key] !== undefined) count -= 1;
  }
  return count === 0;
}

/**
 * Structural equality: object key order is not content, array order is. Every
 * scene command compares each sourced component's values, and untouched ones
 * are the same reference, so those skip the serialisation.
 */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right || plainDataEqual(left, right)) return true;
  return stableStringify(left) === stableStringify(right);
}

export const MESH_MATERIAL_KEYS = ["materialGuid", "materialSource"] as const;

/** A Mesh overrides its two material fields together. */
export function expandMeshMaterialOverrides(keys: Set<string>, component: Pick<SerializedComponent, "classId">): void {
  if (component.classId !== "MeshComponent" || !MESH_MATERIAL_KEYS.some((key) => keys.has(key))) return;
  for (const key of MESH_MATERIAL_KEYS) keys.add(key);
}

/**
 * The `overrideKeys` an instance row stores for the fields it owns. A Mesh
 * overrides its two material fields together, so sync never has to widen the
 * keys of a row authored with one of them.
 */
export function instanceOverrideKeys(
  component: Pick<SerializedComponent, "classId">,
  keys: Iterable<string>,
): string[] {
  const expanded = new Set(keys);
  expandMeshMaterialOverrides(expanded, component);
  return [...expanded];
}

function cloneTransform(transform: SerializedTransform | undefined): SerializedTransform | undefined {
  return transform
    ? {
        position: [...transform.position] as SerializedTransform["position"],
        rotation: [...transform.rotation] as SerializedTransform["rotation"],
        scale: [...transform.scale] as SerializedTransform["scale"],
      }
    : undefined;
}

/**
 * The fields `row` sets to something other than `template`: every property
 * key, the transform, the parent link and, when the row sets them, the name
 * and `materialInstance` (Mesh material keys widen together). Fields the row
 * leaves out follow the template. Parent links compare as stored, so both
 * rows must name parents in the same id space.
 */
export function overriddenComponentFields(row: SerializedComponent, template: SerializedComponent): Set<string> {
  const keys = new Set<string>();
  for (const [key, value] of Object.entries(row.properties)) {
    if (!jsonEqual(value, template.properties[key])) keys.add(key);
  }
  for (const [memberId, value] of Object.entries(row.variables ?? {})) {
    if (!jsonEqual(value, template.variables?.[memberId])) keys.add(variableOverrideKey(memberId));
  }
  if (!jsonEqual(row.transform ?? identitySerializedTransform(), template.transform ?? identitySerializedTransform())) {
    keys.add(PREFAB_TRANSFORM_OVERRIDE);
  }
  if ((row.parentId ?? null) !== (template.parentId ?? null)) keys.add(PREFAB_PARENT_OVERRIDE);
  if (row.name !== undefined && row.name !== template.name) keys.add(PREFAB_NAME_OVERRIDE);
  if (
    row.materialInstance !== undefined &&
    !jsonEqual(normalizeMaterialInstanceOverrides(row.materialInstance), normalizeMaterialInstanceOverrides(template.materialInstance))
  ) {
    keys.add(PREFAB_MATERIAL_INSTANCE_OVERRIDE);
  }
  expandMeshMaterialOverrides(keys, row);
  return keys;
}

/**
 * `base` with the fields `row` overrides (its `overrideKeys`) taken from `row`:
 * a subclass's override of an inherited component row. The class, id and
 * category stay the base's; the result carries no `overrideKeys`.
 */
export function withInheritedOverrides(base: SerializedComponent, row: SerializedComponent): SerializedComponent {
  const keys = new Set(row.overrideKeys ?? []);
  expandMeshMaterialOverrides(keys, base);
  const properties = { ...base.properties };
  const variables: Record<string, unknown> = { ...(base.variables ?? {}) };
  for (const key of keys) {
    if (isFieldOverride(key)) continue;
    const memberId = variableOverrideMemberId(key);
    if (memberId !== null) {
      if (row.variables && Object.hasOwn(row.variables, memberId)) variables[memberId] = row.variables[memberId];
      else delete variables[memberId];
      continue;
    }
    if (key in row.properties) properties[key] = row.properties[key];
    else delete properties[key];
  }
  const name = keys.has(PREFAB_NAME_OVERRIDE) ? row.name : base.name;
  const transform = cloneTransform(keys.has(PREFAB_TRANSFORM_OVERRIDE) ? row.transform : base.transform);
  const materialInstance = normalizeMaterialInstanceOverrides(
    keys.has(PREFAB_MATERIAL_INSTANCE_OVERRIDE) ? row.materialInstance : base.materialInstance,
  );
  const { overrideKeys: _keys, name: _name, transform: _transform, materialInstance: _material, variables: _variables, ...rest } = base;
  void _keys; void _name; void _transform; void _material; void _variables;
  return {
    ...rest,
    ...(name ? { name } : {}),
    properties,
    ...(Object.keys(variables).length > 0 ? { variables } : {}),
    parentId: keys.has(PREFAB_PARENT_OVERRIDE) ? (row.parentId ?? null) : (base.parentId ?? null),
    ...(transform ? { transform } : {}),
    ...(materialInstance ? { materialInstance } : {}),
  };
}
