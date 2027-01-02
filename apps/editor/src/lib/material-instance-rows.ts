import { GLOBAL_PARAMETER_TYPE_LABELS } from "@haptic/core";
import type { PropertyRow, assetRowIdentity } from "@haptic/editor-kit";
import {
  isMaterialParameterNode,
  materialNodeTakesCubeTexture,
  materialParameterKind,
  materialParameterName,
  staticSwitchValue,
  STATIC_SWITCH_PARAMETER_TYPE,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialInstanceDocument,
  type MaterialInstanceOverride,
  type materialGraphParameters,
} from "@haptic/shader-graph";

/** A parameter the root Material exposes, with the value the Instance inherits. */
export interface MaterialInstanceParameter {
  name: string;
  inherited: MaterialInstanceOverride;
  /** Its Texture is a cube: a Cube Texture Parameter. */
  cube?: true;
}

/** A parameter of the root that a switch leaves out at the Instance's own choices: an override of it stays and waits. */
export interface HiddenMaterialParameter {
  name: string;
  kind: MaterialInstanceOverride["kind"];
}

/**
 * The root's parameters as an Instance sees them: what the graph shows at the Instance's own choices (`exposed`), with
 * what its parent Instances set (`parent`), and the parameters a switch of that graph leaves out.
 */
export function materialInstanceParameters(
  root: Pick<MaterialDocument, "nodes">,
  exposed: NonNullable<ReturnType<typeof materialGraphParameters>>,
  parent: Readonly<Record<string, MaterialInstanceOverride>>,
): { parameters: MaterialInstanceParameter[]; hidden: HiddenMaterialParameter[] } {
  const own: Array<[string, MaterialInstanceOverride]> = [
    // The exposed choice is the Instance's: what it inherits is the one the root holds.
    ...root.nodes.flatMap((node): Array<[string, MaterialInstanceOverride]> => node.type === STATIC_SWITCH_PARAMETER_TYPE && materialParameterName(node) in exposed.staticSwitches
      ? [[materialParameterName(node), { kind: "staticSwitch", value: staticSwitchValue(node.properties) }]] : []),
    ...Object.entries(exposed.values),
  ];
  const shown = new Set(own.map(([name]) => name));
  const cubes = new Set(root.nodes.filter(({ type }) => isMaterialParameterNode(type) && materialNodeTakesCubeTexture(type)).map(materialParameterName));
  return {
    parameters: own.map(([name, value]) => ({ name, inherited: parent[name]?.kind === value.kind ? parent[name] : value, ...(cubes.has(name) ? { cube: true as const } : {}) })),
    hidden: !exposed.switched ? [] : root.nodes.flatMap((node) => isMaterialParameterNode(node.type) && !shown.has(materialParameterName(node))
      ? [{ name: materialParameterName(node), kind: materialParameterKind(node.type) as HiddenMaterialParameter["kind"] }] : []),
  };
}

function sameValue(a: MaterialInstanceOverride, b: MaterialInstanceOverride): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "float" || a.kind === "staticSwitch") return a.value === (b as typeof a).value;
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
  value: MaterialInstanceOverride | null,
  inherited: MaterialInstanceOverride,
): MaterialInstanceDocument {
  const overrides = { ...document.overrides };
  if (!value || sameValue(value, inherited)) delete overrides[name];
  else overrides[name] = value;
  return { ...document, overrides };
}

/** Overrides whose parameter the root Material no longer has with that kind. */
export function unusedMaterialInstanceOverrides(
  document: MaterialInstanceDocument,
  parameters: readonly MaterialInstanceParameter[],
  hidden: readonly HiddenMaterialParameter[],
): string[] {
  const kinds = new Map([...hidden, ...parameters.map(({ name, inherited }) => ({ name, kind: inherited.kind }))].map(({ name, kind }) => [name, kind]));
  return Object.entries(document.overrides)
    .filter(([name, value]) => kinds.get(name) !== value.kind)
    .map(([name]) => name)
    .sort();
}

function parameterKindLabel(kind: MaterialInstanceOverride["kind"]): string {
  return kind === "texture" ? "Texture" : kind === "staticSwitch" ? "Static Switch" : GLOBAL_PARAMETER_TYPE_LABELS[kind];
}

/**
 * A Compiler Results warning for each override the Instance skips (`unusedMaterialInstanceOverrides`, the list the
 * Inspector's "Unused overrides" shows): one of another kind than the root's parameter, or naming none.
 */
export function materialInstanceOverrideDiagnostics(
  document: MaterialInstanceDocument,
  parameters: readonly MaterialInstanceParameter[],
  hidden: readonly HiddenMaterialParameter[],
): MaterialDiagnostic[] {
  return unusedMaterialInstanceOverrides(document, parameters, hidden).map((name) => {
    const override = document.overrides[name]!;
    const kind = parameters.find((entry) => entry.name === name)?.inherited.kind ?? hidden.find((entry) => entry.name === name)?.kind;
    return {
      code: "materialInstance.unusedOverride",
      severity: "warning",
      message: kind
        ? `Override "${name}" is a ${parameterKindLabel(override.kind)}, but the parent Material's "${name}" parameter is a ${parameterKindLabel(kind)}, so it is not used.`
        : `Override "${name}" names no parameter of the parent Material, so it is not used.`,
    };
  });
}

export function materialInstanceParameterRows(
  document: MaterialInstanceDocument,
  parameters: readonly MaterialInstanceParameter[],
  options: {
    commit: (next: MaterialInstanceDocument, mergeKey?: string) => void;
    textureIdentity: (guid: string) => ReturnType<typeof assetRowIdentity>;
    onPickTexture: (name: string, cube: boolean) => void;
  },
): PropertyRow[] {
  return parameters.map(({ name, inherited, cube }): PropertyRow => {
    const own = document.overrides[name];
    const current = own?.kind === inherited.kind ? own : inherited;
    const set = (value: MaterialInstanceOverride | null, mergeKey?: string) =>
      options.commit(setMaterialInstanceOverride(document, name, value, inherited), mergeKey);
    const base = {
      id: `parameter-${name}`,
      label: name,
      testId: `material-instance-parameter-${name}`,
      inherits: true,
      overridden: own?.kind === inherited.kind,
      // Escape in a row that followed its parent resets it: the same key keeps that in the step its typing made.
      onReset: () => set(null, `material-instance:${name}`),
    };
    if (inherited.kind === "staticSwitch") {
      return {
        ...base,
        kind: "boolean",
        value: (current as typeof inherited).value,
        defaultValue: inherited.value,
        onChange: (value) => set({ kind: "staticSwitch", value }),
      };
    }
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
      onPick: () => options.onPickTexture(name, cube === true),
      onChange: (textureAssetGuid) => set({ kind: "texture", textureAssetGuid }),
    };
  });
}
