import {
  copyMaterialParameterValue,
  isFiniteMaterialParameterValue,
  normalizeMaterialParameterCatalog,
  normalizeMaterialParameterOverrides,
  POST_PROCESSING_PANEL_CLASS_ID,
  type MaterialParameterCatalog,
  type MaterialParameterValue,
} from "@haptic/core";
import {
  PostProcessMaterialObject,
  type MaterialInstanceObject,
} from "@haptic/object-model";

type Definition = MaterialParameterCatalog[string];

/** The Material domain a reference's parameters come from: a post-process pass's, a Post-Processing Panel's, or a surface. */
function materialDomainOf(material: MaterialInstanceObject): "surface" | "postProcess" {
  if (material instanceof PostProcessMaterialObject) return "postProcess";
  return material.component.classId === POST_PROCESSING_PANEL_CLASS_ID ? "postProcess" : "surface";
}
type State = {
  /** The catalog definition the defaults came from; a replaced definition rebuilds the state. */
  definition: Definition;
  revision: number;
  authoredNames?: Set<string>;
  defaults: ReadonlyMap<string, MaterialParameterValue>;
  values: Map<string, MaterialParameterValue>;
  /** Names whose value the renderer was sent since the material was last assigned; only those can skip an unchanged write. */
  sent?: Set<string>;
};
const copy = copyMaterialParameterValue;

const equal = (left: MaterialParameterValue, right: MaterialParameterValue | undefined): boolean =>
  right?.kind === left.kind && (left.kind === "float" ? left.value === (right as typeof left).value
    : left.kind === "texture" ? left.textureAssetGuid === (right as typeof left).textureAssetGuid
      : left.value.every((channel, index) => channel === (right as typeof left).value[index]));

/** The same value, channel by channel (`Object.is`, so -0 against 0 differs). */
const same = (left: MaterialParameterValue, right: MaterialParameterValue | undefined): boolean =>
  right?.kind === left.kind && (left.kind === "float" ? Object.is(left.value, (right as typeof left).value)
    : left.kind === "texture" ? left.textureAssetGuid === (right as typeof left).textureAssetGuid
      : left.value.length === (right as typeof left).value.length && left.value.every((channel, index) => Object.is(channel, (right as typeof left).value[index])));

/** Whether the texture parameter `name` takes a cube: a Cube Texture Parameter's does, and a Texture Parameter's takes none. */
const takesCube = (definition: Definition, name: string): boolean => definition.cubeParameters?.includes(name) === true;

const sameDefinition = (left: Definition, right: Definition): boolean => {
  if (left.domain !== right.domain || left.planHash !== right.planHash) return false;
  const names = Object.keys(left.parameters);
  return names.length === Object.keys(right.parameters).length && String(left.cubeParameters) === String(right.cubeParameters) &&
    names.every((name) => equal(left.parameters[name]!, right.parameters[name]));
};

/** Session-owned values for synchronous worker reads; assets and entry overrides remain immutable. */
export class RuntimeMaterialParameters {
  private catalog: MaterialParameterCatalog;
  private textures: ReadonlySet<string>;
  private cubes: ReadonlySet<string>;
  private readonly states = new WeakMap<MaterialInstanceObject, State>();
  constructor(
    catalog: MaterialParameterCatalog | undefined,
    textures: readonly string[] | undefined,
    cubes?: readonly string[],
  ) {
    this.catalog = normalizeMaterialParameterCatalog(catalog);
    this.textures = new Set(textures);
    this.cubes = new Set(cubes);
  }

  /** Loaded catalog admission for an assignment of that domain (a surface by default); never accepts made-up assets. */
  acceptsAssignment(assetGuid: string, domain: "surface" | "postProcess" = "surface"): boolean {
    return Object.hasOwn(this.catalog, assetGuid) && this.catalog[assetGuid]!.domain === domain;
  }

  /** Whether the texture parameter `name` takes cubes, and only those. */
  takesCube(material: MaterialInstanceObject, name: string): boolean {
    const state = this.state(material);
    return !!state && takesCube(state.definition, name);
  }

  revision(material: MaterialInstanceObject): number { return this.state(material)?.revision ?? -1; }

  describe(material: MaterialInstanceObject): Record<string, MaterialParameterValue> | null {
    const state = this.state(material);
    return state ? Object.fromEntries([...state.values].map(([name, value]) => [name, copy(value)])) : null;
  }

  /**
   * An unchanged definition keeps its identity, so its materials keep their
   * session values; a changed one rebuilds each material's defaults and values
   * from the new definition on next use.
   */
  replaceCatalog(catalog: MaterialParameterCatalog | undefined, textures: readonly string[] | undefined, cubes?: readonly string[]): void {
    const previous = this.catalog;
    this.catalog = Object.fromEntries(Object.entries(normalizeMaterialParameterCatalog(catalog)).map(([guid, definition]) => {
      const kept = Object.hasOwn(previous, guid) ? previous[guid]! : undefined;
      return [guid, kept && sameDefinition(kept, definition) ? kept : definition];
    }));
    this.textures = new Set(textures);
    this.cubes = new Set(cubes);
  }

  accepts(
    material: MaterialInstanceObject,
    name: string,
    value: MaterialParameterValue,
  ): boolean {
    const state = this.state(material);
    const expected = state?.defaults.get(name);
    return !!expected && this.valid(state!.definition, name, value) && expected.kind === value.kind;
  }

  /** Why a loaded Texture cannot be set on a texture parameter: one takes cubes and the other takes none. Null where it can, or where there is no such parameter. */
  refusedTextureKind(material: MaterialInstanceObject, name: string, guid: string): string | null {
    const state = this.state(material);
    if (state?.defaults.get(name)?.kind !== "texture") return null;
    const cube = takesCube(state.definition, name);
    if (!(cube ? this.textures : this.cubes).has(guid)) return null;
    return cube ? `The parameter "${name}" takes cube Textures only, and Texture ${guid} is not one` : `The parameter "${name}" takes no cube Textures, and Texture ${guid} is one`;
  }

  get(
    material: MaterialInstanceObject,
    name: string,
    kind: MaterialParameterValue["kind"],
  ): MaterialParameterValue | null {
    const value = this.state(material)?.values.get(name);
    return value?.kind === kind ? copy(value) : null;
  }

  set(
    material: MaterialInstanceObject,
    name: string,
    value: MaterialParameterValue,
  ): boolean {
    if (!this.accepts(material, name, value)) return false;
    const state = this.state(material)!;
    state.values.set(name, copy(value)); state.revision++;
    (state.sent ??= new Set()).add(name);
    return true;
  }

  /**
   * Whether a script write of `value` would send the renderer what it already has: the parameter
   * holds that value and was sent since the material's last assignment. A value only seeded from
   * the asset's default was never sent, so its first write still compiles the private instance.
   * Textures always send.
   */
  unchanged(material: MaterialInstanceObject, name: string, value: MaterialParameterValue): boolean {
    // The renderer takes a texture only once it has that texture, which the runtime cannot see.
    if (value.kind === "texture") return false;
    const state = this.state(material);
    return !!state?.sent?.has(name) && same(value, state.values.get(name));
  }

  /** The renderer is assigned the material again: the next write of each parameter is sent. */
  resend(material: MaterialInstanceObject): void {
    this.state(material)?.sent?.clear();
  }

  /** Atomic reapply boundary; validates every value before changing any state. */
  seed(material: MaterialInstanceObject, overrides: Readonly<Record<string, MaterialParameterValue>>): boolean {
    const state = this.state(material);
    if (!state || Object.entries(overrides).some(([name, value]) => !this.accepts(material, name, value))) return false;
    const defaults = new Map(state.defaults);
    for (const [name, value] of Object.entries(overrides)) {
      defaults.set(name, copy(value));
      (state.authoredNames ??= new Set()).add(name);
      state.values.set(name, copy(value));
    }
    state.defaults = defaults;
    state.revision++;
    state.sent?.clear();
    return true;
  }

  /** Copies authoring data only; never exposes WeakMap or MaterialObject references. */
  captureOverrides(material: MaterialInstanceObject): Record<string, MaterialParameterValue> | null {
    const state = this.state(material);
    if (!state) return null;
    const assetDefaults = this.catalog[material.materialAssetGuid]!.parameters;
    if ([...state.values].some(([name, value]) => assetDefaults[name]?.kind !== value.kind || !this.valid(state.definition, name, value))) return null;
    return Object.fromEntries([...state.values]
      .filter(([name, value]) => state.authoredNames?.has(name) || !equal(value, assetDefaults[name]))
      .map(([name, value]) => [name, copy(value)]));
  }

  resetValue(
    material: MaterialInstanceObject,
    name: string,
    kind: MaterialParameterValue["kind"],
  ): MaterialParameterValue | null {
    const state = this.state(material), value = state?.defaults.get(name);
    return value?.kind === kind && this.valid(state!.definition, name, value) ? copy(value) : null;
  }

  hasPostProcessDefinition(material: PostProcessMaterialObject): boolean {
    return (
      Object.hasOwn(this.catalog, material.materialAssetGuid) &&
      this.catalog[material.materialAssetGuid]!.domain === "postProcess"
    );
  }

  private valid(definition: Definition, name: string, value: MaterialParameterValue): boolean {
    if (!value || typeof value !== "object") return false;
    if (value.kind === "texture")
      return (
        value.textureAssetGuid === null ||
        (takesCube(definition, name) ? this.cubes : this.textures).has(value.textureAssetGuid)
      );
    return isFiniteMaterialParameterValue(value);
  }

  private state(material: MaterialInstanceObject): State | undefined {
    if (
      material.destroyed ||
      (material instanceof PostProcessMaterialObject
        ? !material.isCurrent()
        : material.component.getVariable("materialObject") !== material)
    )
      return undefined;
    if (!Object.hasOwn(this.catalog, material.materialAssetGuid))
      return undefined;
    const definition = this.catalog[material.materialAssetGuid]!;
    if (definition.domain !== materialDomainOf(material)) return undefined;
    const previous = this.states.get(material);
    if (previous?.definition === definition) return previous;
    const authored =
      material instanceof PostProcessMaterialObject
        ? normalizeMaterialParameterOverrides(material.entry.parameters)
        : material.component.materialInstance?.materialGuid === material.materialAssetGuid
          ? normalizeMaterialParameterOverrides(material.component.materialInstance.parameters)
          : {};
    const defaults = new Map<string, MaterialParameterValue>();
    let authoredNames: Set<string> | undefined;
    for (const [name, fallback] of Object.entries(definition.parameters)) {
      const override = Object.hasOwn(authored, name)
        ? authored[name]
        : undefined;
      const value =
        override?.kind === fallback.kind && this.valid(definition, name, override)
          ? override
          : fallback;
      if (override?.kind === fallback.kind && this.valid(definition, name, override)) (authoredNames ??= new Set()).add(name);
      // An unavailable default must not remove the declared parameter: a later
      // valid texture assignment can recover it, while reset remains rejected.
      defaults.set(name, copy(value));
    }
    const state = {
      definition,
      // A rebuilt state never reuses a revision an edit gate already recorded.
      revision: previous ? previous.revision + 1 : 0,
      authoredNames,
      defaults,
      values: new Map(
        [...defaults]
          .filter(([name, value]) => this.valid(definition, name, value))
          .map(([name, value]) => [name, copy(value)]),
      ),
    };
    this.states.set(material, state);
    return state;
  }
}
