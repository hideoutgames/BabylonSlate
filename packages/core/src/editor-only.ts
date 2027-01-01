import { isExtensionAssetType } from "./document";
import { normalizeClassMemberCategory } from "./class-member-category";
import { normalizeMaterialInstanceOverrides, type MaterialInstanceOverrides } from "./material-parameter-value";
import type { SerializedComponent } from "./scene";
import type { DelegateSignatureType, GraphClassMemberCall } from "./project";
import { declaredValueUnit } from "./value-units";
import { normalizeRootScale, type RootScale } from "./prefab-root-scale";

/** Editor-only assets stripped from Play compile and game export (P12 / P14). */

export function isEditorOnlyAssetType(type: string): boolean {
  return (
    type === "EditorUtilityInterface" ||
    type === "PluginSettings" ||
    type === "SkyboxCreator" ||
    // Never packed as files: gameplay ones reach games inside their extension's library data.
    isExtensionAssetType(type)
  );
}

function ancestryIncludes(
  classId: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
  ancestorId: string,
): boolean {
  let current = classId ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parentOf(current) ?? null;
  }
  return false;
}

export function isEditorUtilityObjectClass(
  classId: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  return ancestryIncludes(classId, parentOf, "EditorUtilityObject");
}

export function isEditorFunctionLibraryClass(
  classId: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  return ancestryIncludes(classId, parentOf, "EditorFunctionLibrary");
}

export function isFunctionLibraryClass(
  classId: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  return ancestryIncludes(classId, parentOf, "FunctionLibrary");
}

export function isEditorGraphClass(
  classId: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  return (
    isEditorUtilityObjectClass(classId, parentOf) ||
    isEditorFunctionLibraryClass(classId, parentOf)
  );
}

export function isEditorGraphHost(options: {
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  assetType?: string | null;
  editorGraph?: boolean;
}): boolean {
  if (options.editorGraph === true) return true;
  const parentOf = options.parentOf ?? (() => null);
  return isEditorGraphClass(options.parentClass, parentOf);
}

export function isEditorOnlyAsset(
  header: { type: string; parentClass?: string | null },
  parentOf: (id: string) => string | null | undefined,
): boolean {
  if (isEditorOnlyAssetType(header.type)) return true;
  // A graph Class or a Code class (`CLASS_ASSET_TYPES`) whose ancestry is an editor utility base.
  if (header.type !== "Class" && header.type !== "Code") return false;
  return isEditorGraphClass(header.parentClass, parentOf);
}

export type ClassHeaderPin = {
  /** The row's id (`GraphClassMemberPin.id`), so a closed Class's Calls keep their wires through a rename. */
  id?: string;
  name: string;
  typeId?: string;
  direction?: "in" | "out";
  typeClassId?: string;
  /** An Array or Map pin; missing is a single value. */
  container?: "single" | "array" | "map";
  unit?: string;
  /** Delegate pins: the signature's input types. */
  signature?: DelegateSignatureType[];
  /** Function inputs passed by reference (`GraphClassMemberPin.byReference`), so a closed Class's Calls keep it. */
  byReference?: boolean;
};

export type ClassHeaderFunction = {
  id: string;
  name: string;
  pins: ClassHeaderPin[];
  overridable?: boolean;
  /** A Code class's method its doc comment seals (`@sealed`): not overridable, and an override of it is reported as sealed. */
  sealed?: true;
  pure?: boolean;
  implementsInterface?: { assetGuid: string; methodId: string };
  overrides?: { classId: string; memberId: string };
  category?: string;
  /** A function a Call waits for: a Code class's `async` method, or a graph Class's latent function in its saved header (`GraphClassMember.async`). */
  async?: true;
  /** What a graph Class's function without a wait of its own calls, which decides whether it waits (`GraphClassMember.calls`). */
  calls?: GraphClassMemberCall[];
  /** A Function Library's function that needs a running game: the first node that does (`GraphClassMember.needsGame`). */
  needsGame?: string;
};

export type ClassHeaderVariable = {
  id: string;
  name: string;
  typeId?: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  category?: string;
  loading?: "soft";
  unit?: string;
  /** Delegate variables: the signature's input types. */
  signature?: DelegateSignatureType[];
  /** Expose on Spawn (`GraphClassMember.exposeOnSpawn`): a closed Class's spawn nodes still show the input. */
  exposeOnSpawn?: true;
  /** Expose on Spawn variables only: the input must be set (`GraphClassMember.required`). */
  required?: true;
  /** The default (`GraphClassMember.defaultValue`): what a closed Class's objects and children, and a spawn node's input, start from. */
  defaultValue?: unknown;
};

export type ClassHeaderEvent = {
  id: string;
  name: string;
  pins: ClassHeaderPin[];
};

export type ClassHeaderDispatcher = {
  id: string;
  name: string;
  pins: ClassHeaderPin[];
  category?: string;
  /** Game code fires it, so graphs never Call it (`GraphClassMember.external`). */
  external?: true;
};

/**
 * A Class component as its header keeps it. A closed Class syncs its placed
 * instances from these rows alone, so a row holds every component field sync
 * copies onto an instance.
 */
export type ClassHeaderComponent = {
  id: string;
  classId: string;
  name?: string;
  parentId?: string | null;
  properties?: Record<string, unknown>;
  transform?: {
    position: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
  };
  /** A Class-typed component's values of its Class's variables, by member id (`SerializedComponent.variables`). */
  variables?: Record<string, unknown>;
  materialInstance?: MaterialInstanceOverrides;
  /** A subclass's override of an inherited row: the fields it owns (`SerializedComponent.overrideKeys`). */
  overrideKeys?: string[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The header row for one Class component, from a Class document's component or
 * a stored row alike, or null when it lacks an id or class. Every writer and
 * reader of header rows goes through here, so a field cannot reach one side
 * only. `category` stays out: it belongs to the Class tree, and sync never
 * copies it onto an instance.
 */
export function classHeaderComponentRow(value: unknown): ClassHeaderComponent | null {
  if (!isPlainObject(value)) return null;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const classId = typeof value.classId === "string" ? value.classId.trim() : "";
  if (!id || !classId) return null;
  const row: ClassHeaderComponent = { id, classId };
  const name = typeof value.name === "string" ? value.name.trim() : "";
  if (name) row.name = name;
  if (value.parentId === null || typeof value.parentId === "string") row.parentId = value.parentId;
  if (isPlainObject(value.properties)) row.properties = { ...value.properties };
  if (isPlainObject(value.variables) && Object.keys(value.variables).length > 0) row.variables = { ...value.variables };
  if (isPlainObject(value.transform)) row.transform = value.transform as ClassHeaderComponent["transform"];
  const materialInstance = normalizeMaterialInstanceOverrides(value.materialInstance);
  if (materialInstance) row.materialInstance = materialInstance;
  if (Array.isArray(value.overrideKeys)) row.overrideKeys = value.overrideKeys.filter((key): key is string => typeof key === "string");
  return row;
}

/** The Class graph component a header row stands for. */
export function classGraphComponentFromHeaderRow(row: ClassHeaderComponent): SerializedComponent {
  return {
    id: row.id,
    classId: row.classId,
    ...(row.name ? { name: row.name } : {}),
    properties: row.properties ? { ...row.properties } : {},
    ...(row.variables ? { variables: { ...row.variables } } : {}),
    parentId: row.parentId ?? null,
    ...(row.transform ? { transform: row.transform } : {}),
    ...(row.materialInstance ? { materialInstance: row.materialInstance } : {}),
    ...(row.overrideKeys ? { overrideKeys: [...row.overrideKeys] } : {}),
  };
}

export type ClassHeaderInterface = {
  id: string;
  name: string;
  assetGuid?: string;
};

export type ClassHeaderMeta = {
  functions: ClassHeaderFunction[];
  variables: ClassHeaderVariable[];
  events: ClassHeaderEvent[];
  interfaces: ClassHeaderInterface[];
  components: ClassHeaderComponent[];
  /**
   * Whether the Class has ever authored its Prefab components (its graph stores a `components` list, even an empty
   * one). A closed Class whose components were all removed is then an empty template that its children and instances
   * follow, rather than one without a list of its own.
   */
  componentsAuthored?: true;
  /** Event Dispatchers; absent when the Class declares none, so older headers stay byte-identical. */
  dispatchers?: ClassHeaderDispatcher[];
  /**
   * A Scene Layer Actor Switcher Class's own Scene Layer Actors and Initial Index (its Actor Defaults), so the editor
   * previews the entry a closed one starts with; absent when its Actor Defaults set neither.
   */
  switcherDefaults?: ClassHeaderSwitcherDefaults;
  /**
   * The Class's own Root Scale (its Actor Defaults), so a closed Class's placed copies sync to its scaled template;
   * absent when it sets none and so inherits its parent's.
   */
  rootScale?: RootScale;
  /**
   * The Class's own defaults for variables it inherits, by member id (`SerializedGraph.classDefaults`), so a closed
   * Class's Class Default shows as the inherited default in its subclasses' rows; absent when it sets none.
   */
  classDefaults?: Record<string, unknown>;
};

export type ClassHeaderSwitcherDefaults = { sceneLayerActors?: unknown[]; initialIndex?: number };

/** The Switcher fields of a Class's Actor Defaults properties, or undefined when it sets neither. */
export function classHeaderSwitcherDefaults(properties: Readonly<Record<string, unknown>> | undefined): ClassHeaderSwitcherDefaults | undefined {
  const entries = properties?.sceneLayerActors, index = properties?.initialIndex;
  if (!Array.isArray(entries) && typeof index !== "number") return undefined;
  return { ...(Array.isArray(entries) ? { sceneLayerActors: structuredClone(entries) } : {}), ...(typeof index === "number" ? { initialIndex: index } : {}) };
}

function copySignature(signature: readonly DelegateSignatureType[] | undefined): DelegateSignatureType[] {
  return (signature ?? []).map((input) => ({
    ...input,
    ...(input.signature ? { signature: copySignature(input.signature) } : {}),
  }));
}

function headerPinsFromMember(
  pins: ClassHeaderPin[] | undefined,
): ClassHeaderPin[] {
  return (pins ?? []).map((pin) => {
    const next: ClassHeaderPin = {
      ...(pin.id ? { id: pin.id } : {}),
      name: pin.name,
      typeId: pin.typeId,
      direction: pin.direction,
    };
    if (pin.typeClassId) next.typeClassId = pin.typeClassId;
    if (pin.container === "array" || pin.container === "map") next.container = pin.container;
    const unit = declaredValueUnit(pin.typeId, pin.unit);
    if (unit) next.unit = unit;
    if (pin.typeId === "delegate") next.signature = copySignature(pin.signature);
    if (pin.byReference === true && pin.direction === "in") next.byReference = true;
    return next;
  });
}

export function classHeaderMeta(graph: {
  members?: Array<{
    id?: string;
    kind: string;
    name: string;
    typeId?: string;
    typeClassId?: string;
    container?: "single" | "array" | "map";
    keyTypeId?: string;
    keyTypeClassId?: string;
    functionId?: string;
    pins?: ClassHeaderPin[];
    assetGuid?: string;
    overridable?: boolean;
    sealed?: boolean;
    pure?: boolean;
    implementsInterface?: { assetGuid: string; methodId: string };
    overrides?: { classId: string; memberId: string };
    async?: boolean;
    calls?: GraphClassMemberCall[];
    needsGame?: string;
    category?: string;
    loading?: "soft";
    unit?: string;
    signature?: DelegateSignatureType[];
    exposeOnSpawn?: boolean;
    required?: boolean;
    external?: boolean;
    defaultValue?: unknown;
  }>;
  components?: Array<Partial<ClassHeaderComponent>>;
  actorDefaults?: { properties?: Record<string, unknown>; rootScale?: unknown };
  classDefaults?: Record<string, unknown>;
}): ClassHeaderMeta {
  const functions: ClassHeaderFunction[] = [];
  const variables: ClassHeaderVariable[] = [];
  const events: ClassHeaderEvent[] = [];
  const interfaces: ClassHeaderInterface[] = [];
  const dispatchers: ClassHeaderDispatcher[] = [];
  for (const member of graph.members ?? []) {
    if (!member.id || !member.name) continue;
    if (member.kind === "function") {
      const fn: ClassHeaderFunction = {
        id: member.id,
        name: member.name,
        pins: headerPinsFromMember(member.pins),
      };
      if (member.overridable === true) fn.overridable = true;
      if (member.sealed === true) fn.sealed = true;
      if (member.pure === true) fn.pure = true;
      if (member.async === true) fn.async = true;
      if (member.calls?.length) fn.calls = member.calls;
      if (member.needsGame) fn.needsGame = member.needsGame;
      if (member.implementsInterface?.assetGuid && member.implementsInterface.methodId) {
        fn.implementsInterface = {
          assetGuid: member.implementsInterface.assetGuid,
          methodId: member.implementsInterface.methodId,
        };
      }
      if (member.overrides?.classId && member.overrides.memberId) {
        fn.overrides = {
          classId: member.overrides.classId,
          memberId: member.overrides.memberId,
        };
      }
      const fnCategory = normalizeClassMemberCategory(member.category);
      if (fnCategory) fn.category = fnCategory;
      functions.push(fn);
      continue;
    }
    if (member.kind === "variable") {
      if (member.functionId) continue;
      const variable: ClassHeaderVariable = {
        id: member.id,
        name: member.name,
        typeId: member.typeId,
      };
      if (member.typeClassId) variable.typeClassId = member.typeClassId;
      if (member.container && member.container !== "single") {
        variable.container = member.container;
      }
      if (member.keyTypeId) variable.keyTypeId = member.keyTypeId;
      if (member.keyTypeClassId) variable.keyTypeClassId = member.keyTypeClassId;
      const variableCategory = normalizeClassMemberCategory(member.category);
      if (variableCategory) variable.category = variableCategory;
      if (member.loading === "soft") variable.loading = "soft";
      const unit = declaredValueUnit(member.typeId, member.unit);
      if (unit) variable.unit = unit;
      if (member.typeId === "delegate") variable.signature = copySignature(member.signature);
      if (member.exposeOnSpawn === true) {
        variable.exposeOnSpawn = true;
        if (member.required === true) variable.required = true;
      }
      if (member.defaultValue !== undefined) variable.defaultValue = member.defaultValue;
      variables.push(variable);
      continue;
    }
    if (member.kind === "dispatcher") {
      const dispatcher: ClassHeaderDispatcher = {
        id: member.id,
        name: member.name,
        pins: headerPinsFromMember(member.pins),
      };
      const dispatcherCategory = normalizeClassMemberCategory(member.category);
      if (dispatcherCategory) dispatcher.category = dispatcherCategory;
      if (member.external === true) dispatcher.external = true;
      dispatchers.push(dispatcher);
      continue;
    }
    if (member.kind === "event") {
      events.push({
        id: member.id,
        name: member.name,
        pins: headerPinsFromMember(member.pins),
      });
      continue;
    }
    if (member.kind === "interface") {
      const iface: ClassHeaderInterface = {
        id: member.id,
        name: member.name,
      };
      if (member.assetGuid) iface.assetGuid = member.assetGuid;
      interfaces.push(iface);
    }
  }
  const components: ClassHeaderComponent[] = [];
  for (const component of graph.components ?? []) {
    const row = classHeaderComponentRow(component);
    if (row) components.push(row);
  }
  const switcherDefaults = classHeaderSwitcherDefaults(graph.actorDefaults?.properties);
  const rootScale = normalizeRootScale(graph.actorDefaults?.rootScale);
  return {
    functions,
    variables,
    events,
    interfaces,
    components,
    ...(Array.isArray(graph.components) ? { componentsAuthored: true as const } : {}),
    ...(dispatchers.length > 0 ? { dispatchers } : {}),
    ...(switcherDefaults ? { switcherDefaults } : {}),
    ...(rootScale ? { rootScale } : {}),
    ...(graph.classDefaults && Object.keys(graph.classDefaults).length > 0 ? { classDefaults: structuredClone(graph.classDefaults) } : {}),
  };
}
