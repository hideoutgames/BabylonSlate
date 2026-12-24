import { GLOBAL_PARAMETER_TYPE_LABELS, type MaterialParameterValue } from "@haptic/core";
import type { PropertyRow, assetRowIdentity } from "@haptic/editor-kit";
import type { MaterialDiagnostic, MaterialInstanceDocument } from "@haptic/shader-graph";

function sameValue(a: MaterialParameterValue, b: MaterialParameterValue): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "float") return a.value === (b as typeof a).value;
  if (a.kind === "texture") return a.textureAssetGuid === (b as typeof a).textureAssetGuid;
  return a.value.every((channel, index) => channel === (b as typeof a).value[index]);
}

/**
 * Set or clear one override. A value equal to the inherited one clears it, so
 * Reset (and editing back to the parent's value) resumes following the parent.
 */
export function setMaterialInstanceOverride(
  document: MaterialInstanceDocument,
  name: string,
  value: MaterialParameterValue | null,
  inherited: MaterialParameterValue,
): MaterialInstanceDocument {
  const overrides = { ...document.overrides };
  if (!value || sameValue(value, inherited)) delete overrides[name];
  else overrides[name] = value;
  return { ...document, overrides };
}

/** Overrides whose parameter the root Material no longer exposes with that kind. */
export function unusedMaterialInstanceOverrides(
  document: MaterialInstanceDocument,
  parameters: ReadonlyArray<{ name: string; inherited: MaterialParameterValue }>,
): string[] {
  return Object.entries(document.overrides)
    .filter(([name, value]) => !parameters.some((parameter) => parameter.name === name && parameter.inherited.kind === value.kind))
    .map(([name]) => name)
    .sort();
}

function parameterKindLabel(kind: MaterialParameterValue["kind"]): string {
  return kind === "texture" ? "Texture" : GLOBAL_PARAMETER_TYPE_LABELS[kind];
}

/**
 * A Compiler Results warning for each override the Instance skips (`unusedMaterialInstanceOverrides`, the list the
 * Inspector's "Unused overrides" shows): one of another kind than the root's parameter, or naming none.
 */
export function materialInstanceOverrideDiagnostics(
  document: MaterialInstanceDocument,
  parameters: ReadonlyArray<{ name: string; inherited: MaterialParameterValue }>,
): MaterialDiagnostic[] {
  return unusedMaterialInstanceOverrides(document, parameters).map((name) => {
    const override = document.overrides[name]!;
    const parameter = parameters.find((entry) => entry.name === name);
    return {
      code: "materialInstance.unusedOverride",
      severity: "warning",
      message: parameter
        ? `Override "${name}" is a ${parameterKindLabel(override.kind)}, but the parent Material's "${name}" parameter is a ${parameterKindLabel(parameter.inherited.kind)}, so it is not used.`
        : `Override "${name}" names no parameter of the parent Material, so it is not used.`,
    };
  });
}

export function materialInstanceParameterRows(
  document: MaterialInstanceDocument,
  parameters: ReadonlyArray<{ name: string; inherited: MaterialParameterValue }>,
  options: {
    commit: (next: MaterialInstanceDocument, mergeKey?: string) => void;
    textureIdentity: (guid: string) => ReturnType<typeof assetRowIdentity>;
    onPickTexture: (name: string) => void;
  },
): PropertyRow[] {
  return parameters.map(({ name, inherited }): PropertyRow => {
    const own = document.overrides[name];
    const current = own?.kind === inherited.kind ? own : inherited;
    const set = (value: MaterialParameterValue | null, mergeKey?: string) =>
      options.commit(setMaterialInstanceOverride(document, name, value, inherited), mergeKey);
    // An override shows by the row's Reset, which every row has room for: a line of its own would move the rows below as
    // the edit makes one. An override the parent's value has since become equal to has no Reset, so it says what it is.
    const base = {
      id: `parameter-${name}`,
      label: name,
      testId: `material-instance-parameter-${name}`,
      status: own?.kind === inherited.kind && sameValue(own, inherited) ? "Overridden" : undefined,
    };
    if (inherited.kind === "float") {
      return {
        ...base,
        kind: "number",
        value: (current as typeof inherited).value,
        defaultValue: inherited.value,
        onChange: (value) => set({ kind: "float", value }, `material-instance:${name}`),
      };
    }
    if (inherited.kind === "vec2") {
      const [x, y] = (current as typeof inherited).value;
      return {
        ...base,
        kind: "vector3",
        axes: ["X", "Y"],
        value: [x, y, 0],
        defaultValue: [inherited.value[0], inherited.value[1], 0],
        onChange: (value) => set({ kind: "vec2", value: [value[0], value[1]] }, `material-instance:${name}`),
      };
    }
    if (inherited.kind === "vec3") {
      return {
        ...base,
        kind: "vector3",
        value: [...(current as typeof inherited).value],
        defaultValue: [...inherited.value],
        onChange: (value) => set({ kind: "vec3", value: [value[0], value[1], value[2]] }, `material-instance:${name}`),
      };
    }
    if (inherited.kind === "vec4") {
      return {
        ...base,
        kind: "vector3",
        axes: ["X", "Y", "Z", "W"],
        value: [...(current as typeof inherited).value],
        defaultValue: [...inherited.value],
        onChange: (value) => set({ kind: "vec4", value: [value[0], value[1], value[2], value[3] ?? 0] }, `material-instance:${name}`),
      };
    }
    if (inherited.kind === "color") {
      return {
        ...base,
        kind: "color4",
        value: [...(current as typeof inherited).value],
        defaultValue: [...inherited.value],
        onChange: (value) => set({ kind: "color", value: [...value] }, `material-instance:${name}`),
      };
    }
    const guid = (current as typeof inherited).textureAssetGuid;
    return {
      ...base,
      kind: "asset",
      value: guid,
      defaultValue: inherited.textureAssetGuid,
      placeholder: "None",
      ...(guid ? options.textureIdentity(guid) : {}),
      onPick: () => options.onPickTexture(name),
      onChange: (textureAssetGuid) => set({ kind: "texture", textureAssetGuid }),
    };
  });
}
