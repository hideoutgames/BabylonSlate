import { DEFORMER_RANGES, parseDeformerProperties, withUsableCage, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import type { ComponentPropertyContext } from "./component-property-rows";
import { componentScriptNames } from "./component-graph-members";
import { WORLD_LENGTH_ROW } from "./component-property-row-helpers";

/** Bounded control cage editing through the shared Scene/Class PropertyGrid. */
export function deformerPropertyRows(actorId: string, component: SerializedComponent,
  update: (property: string, value: unknown) => void, context: ComponentPropertyContext): PropertyRow[] {
  const properties = parseDeformerProperties(component.properties), defaults = parseDeformerProperties({});
  // A bound that is not used, as its Max is not above its Min there.
  const used = withUsableCage(properties), unused = properties.boundsMax.some((value, axis) => value !== used.boundsMax[axis]) || properties.boundsMin.some((value, axis) => value !== used.boundsMin[axis]);
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const components = context.actorComponents?.(actorId) ?? [];
  const names = componentScriptNames(components, context.assetLabel);
  const meshes = components.filter((candidate) => candidate.classId === "MeshComponent");
  const target = meshes.find((mesh) => mesh.id === properties.targetMeshComponentId)
    ?? meshes.find((mesh) => mesh.sourceId === properties.targetMeshComponentId);
  const options = [{ value: "", label: "None" }, ...meshes.map((mesh) => ({ value: mesh.id, label: names.get(mesh.id)! }))];
  if (properties.targetMeshComponentId && !target) options.push({ value: properties.targetMeshComponentId, label: "Missing Mesh" });
  return [
    { kind: "boolean", id: id("enabled"), label: "Enabled", value: properties.enabled, defaultValue: false,
      description: "Deform the target after animation and material World Position Offset. Visual only; collision and picking keep the original geometry.", onChange: (value) => update("enabled", value) },
    { kind: "enum", id: id("targetMeshComponentId"), label: "Target Mesh", value: target?.id ?? properties.targetMeshComponentId,
      defaultValue: "", options, description: "Choose a Mesh Component on this actor. Only the first enabled Deformer for each mesh is used.", onChange: (value) => update("targetMeshComponentId", value) },
    { kind: "slider", id: id("strength"), label: "Strength", value: properties.strength, defaultValue: 1, ...DEFORMER_RANGES.strength, step: 0.01,
      onChange: (value) => update("strength", value) },
    { kind: "vector3", id: id("resolution"), label: "Resolution", value: properties.resolution, defaultValue: [2, 2, 2],
      sensitivity: 1, commitOnEnd: true,
      description: "2–4 control points per axis, up to 64 total. Changing resolution resets control offsets.", onChange: (value) => update("resolution", value.slice(0, 3)) },
    { kind: "boolean", id: id("fitToMesh"), label: "Fit to Mesh", value: properties.fitToMesh, defaultValue: true,
      description: "Fit the cage to the target's undeformed bounds. Disable to author a target-local cage.", onChange: (value) => update("fitToMesh", value) },
    ...(!properties.fitToMesh ? (["boundsMin", "boundsMax"] as const).map((key): PropertyRow => ({
      kind: "vector3", id: id(key), label: key === "boundsMin" ? "Bounds Min" : "Bounds Max", ...WORLD_LENGTH_ROW, value: properties[key],
      defaultValue: defaults[key],
      description: "Target-local cage bounds. Max must be greater than Min on every axis.",
      ...(unused && key === "boundsMax" ? { error: "Not above Bounds Min on every axis: the default bounds count there." } : {}),
      onChange: (value) => update(key, value.slice(0, 3)),
    })) : []),
    ...Array.from({ length: properties.offsets.length / 3 }, (_, index): PropertyRow => {
      const x = index % properties.resolution[0];
      const y = Math.floor(index / properties.resolution[0]) % properties.resolution[1];
      const z = Math.floor(index / (properties.resolution[0] * properties.resolution[1]));
      return { kind: "vector3", id: id(`offset-${index}`), label: `Control ${x}, ${y}, ${z}`, ...WORLD_LENGTH_ROW, defaultValue: [0, 0, 0],
        value: properties.offsets.slice(index * 3, index * 3 + 3) as [number, number, number],
        description: "Offset in target-local units.", onChange: (value) => {
          const offsets = [...properties.offsets];
          offsets.splice(index * 3, 3, ...value.slice(0, 3));
          update("offsets", offsets);
        } };
    }),
  ];
}
