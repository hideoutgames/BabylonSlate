import { classVariableKey, ENGINE_DEFAULT_ACTOR_CLASSES, err, ok, mapFromDefaultEntries, type Result } from "@haptic/core";
import {
  ENGINE_BT_BUILTIN_CLASSES,
  ENGINE_COMPONENT_CLASS_IDS,
  GAME_SUBSYSTEM_CLASS_ID,
  CUSTOM_EASING_CURVE_CLASS_ID,
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  RICH_TEXT_2D_LETTER_CLASS_ID,
  SCENE_SUBSYSTEM_CLASS_ID,
  SUBSYSTEM_CLASS_ID,
  isLockedEngineClassId,
} from "./ids";

/** Max ancestry length including the class itself (15 parents above). */
export const MAX_CLASS_INHERITANCE_DEPTH = 16;

export type VariableDef = {
  /**
   * The declaring Class member's id: a placed actor's, a component's or a child Class's stored value names the
   * variable by it (`classVariableValuesByKey`); the running object keeps its values by `variableKey`. Engine-owned
   * variables have none.
   */
  id?: string;
  name: string;
  /** A value the engine reads on the object, kept under its plain name. */
  engineOwned?: true;
  type: string;
  typeClassId?: string;
  defaultValue?: unknown;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  /**
   * A Code field whose initialiser is computed: the class has no default, and the object takes the value its instance's
   * initialiser computes, so a spawn leaves it unset rather than starting an empty Array or Map.
   */
  instanceDefault?: true;
};

/** The key an object keeps the variable's value under. */
export const variableKey = (variable: Pick<VariableDef, "name" | "engineOwned">): string =>
  variable.engineOwned ? variable.name : classVariableKey(variable.name);

/**
 * Resolve a Class variable's spawn value, including empty Array / Map. Each
 * call returns its own deep copy, so no spawn shares (or edits) the default.
 */
export function hydrateClassVariableValue(variable: VariableDef): unknown {
  if (variable.instanceDefault && variable.defaultValue === undefined) return undefined;
  const value = variable.defaultValue !== null && typeof variable.defaultValue === "object"
    ? structuredClone(variable.defaultValue)
    : variable.defaultValue;
  if (variable.container === "array") return Array.isArray(value) ? value : [];
  if (variable.container === "map") return mapFromDefaultEntries(value);
  return value;
}

/**
 * Stored values of Class variables keyed by member id (`variables`), by the keys an object keeps `defs` under. Values
 * whose id names none of `defs`, or that a Float, Int, Bool or String variable does not take, are left out: the
 * document keeps them and the editor reports them.
 */
export function classVariableValuesByKey(
  defs: readonly VariableDef[],
  variables: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!variables) return out;
  for (const def of defs) {
    if (!def.id || !Object.hasOwn(variables, def.id)) continue;
    // A value the variable's type no longer takes (it was retyped) leaves its default (`member.value_type_mismatch`).
    if (!storedValueFits(def, variables[def.id])) continue;
    out[variableKey(def)] = structuredClone(variables[def.id]);
  }
  return out;
}

function storedValueFits(def: VariableDef, value: unknown): boolean {
  if (def.container === "array") return Array.isArray(value);
  if (def.container === "map") return typeof value === "object" && value !== null;
  switch (def.type) {
    case "float": return typeof value === "number" && Number.isFinite(value);
    case "int": return typeof value === "number" && Number.isInteger(value);
    case "bool": return typeof value === "boolean";
    case "string": return typeof value === "string";
    default: return true;
  }
}

export type ClassKind =
  | "object"
  | "actor"
  | "component"
  | "gameInstance"
  | "other";

export interface ClassDef {
  id: string;
  parentClassId: string | null;
  kind: ClassKind;
  variables: VariableDef[];
  /** ScriptInterface guids this class declares. */
  implementedInterfaces: string[];
}

export interface ReparentResult {
  classId: string;
  previousParentId: string | null;
  newParentId: string;
  /** Inherited member names that are no longer valid under the new parent. */
  invalidatedMembers: string[];
}

export class ClassRegistry {
  private readonly classes = new Map<string, ClassDef>();
  /** Advances whenever a class is registered or unregistered: what `isA` answers can only change then. */
  revision = 0;

  constructor() {
    this.registerEngineDefaults();
  }

  private registerEngineDefaults(): void {
    this.register({
      id: "Object",
      parentClassId: null,
      kind: "object",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "Actor",
      parentClassId: "Object",
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
    for (const id of ["MaterialObject", "LayerCamera", "SceneCameraManager", RICH_TEXT_2D_LETTER_CLASS_ID]) {
      this.register({ id, parentClassId: "Object", kind: "object", variables: [], implementedInterfaces: [] });
    }
    for (const id of ["FloatCurveObject", "VectorCurveObject", "ColorCurveObject", "TimelineClip", "Timeline"]) {
      this.register({ id, parentClassId: "Object", kind: "object", variables: [], implementedInterfaces: [] });
    }
    this.register({
      id: "RenderTargetCapture",
      parentClassId: "Actor",
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "Scene",
      parentClassId: "Object",
      kind: "object",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "SceneLayer",
      parentClassId: "Object",
      kind: "object",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "SceneLayerActor",
      parentClassId: "Actor",
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "SceneLayerActorSwitcher",
      parentClassId: "SceneLayerActor",
      kind: "actor",
      variables: [
        { name: "sceneLayerActors", engineOwned: true, type: "class", container: "array", defaultValue: [] },
        { name: "initialIndex", engineOwned: true, type: "int", defaultValue: 0 },
      ],
      implementedInterfaces: [],
    });
    this.register({
      id: "ActorComponent",
      parentClassId: "Object",
      kind: "component",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "SceneStreamingActor",
      parentClassId: "Actor",
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
    // Default actor classes (one per default actor kind); RenderTargetCapture and SceneStreamingActor are above.
    for (const entry of ENGINE_DEFAULT_ACTOR_CLASSES) {
      if (this.classes.has(entry.classId)) continue;
      this.register({ id: entry.classId, parentClassId: entry.parent, kind: "actor", variables: [], implementedInterfaces: [] });
    }
    this.register({
      id: "GameInstance",
      parentClassId: "Object",
      kind: "gameInstance",
      variables: [],
      implementedInterfaces: [],
    });
    // Subsystems stay kind "object" (never spawnable); lineage is gated by isA.
    for (const [id, parentClassId] of [
      [SUBSYSTEM_CLASS_ID, "Object"],
      [GAME_SUBSYSTEM_CLASS_ID, SUBSYSTEM_CLASS_ID],
      [SCENE_SUBSYSTEM_CLASS_ID, SUBSYSTEM_CLASS_ID],
    ] as const) {
      this.register({
        id,
        parentClassId,
        kind: "object",
        variables: [],
        implementedInterfaces: [],
      });
    }
    this.register({
      id: "FunctionLibrary",
      parentClassId: "Object",
      kind: "other",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "DebugCommand",
      parentClassId: "Object",
      kind: "other",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "EditorUtilityObject",
      parentClassId: "Object",
      kind: "other",
      variables: [],
      implementedInterfaces: [],
    });
    this.register({
      id: "EditorFunctionLibrary",
      parentClassId: "FunctionLibrary",
      kind: "other",
      variables: [],
      implementedInterfaces: [],
    });
    for (const id of ["BTTask", "BTDecorator", "BTService", RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID, RICH_TEXT_2D_DECORATOR_CLASS_ID, CUSTOM_EASING_CURVE_CLASS_ID] as const) {
      this.register({
        id,
        parentClassId: "Object",
        kind: "other",
        variables: [],
        implementedInterfaces: [],
      });
    }
    for (const entry of ENGINE_BT_BUILTIN_CLASSES) {
      this.register({
        id: entry.id,
        parentClassId: entry.parentClassId,
        kind: "other",
        variables: [],
        implementedInterfaces: [],
      });
    }
    for (const id of ENGINE_COMPONENT_CLASS_IDS) {
      this.register({
        id,
        parentClassId: "ActorComponent",
        kind: "component",
        variables: [],
        implementedInterfaces: [],
      });
    }
  }

  register(def: ClassDef): Result<void, string> {
    if (this.classes.has(def.id)) {
      return err(`class already registered: ${def.id}`);
    }
    if (def.parentClassId && !this.classes.has(def.parentClassId)) {
      return err(`unknown parent class: ${def.parentClassId}`);
    }
    if (def.parentClassId) {
      const parentDepth = this.ancestry(def.parentClassId).length;
      if (parentDepth >= MAX_CLASS_INHERITANCE_DEPTH) {
        return err(
          `inheritance depth limit (${MAX_CLASS_INHERITANCE_DEPTH}) exceeded for parent ${def.parentClassId}`,
        );
      }
    }
    this.revision++;
    this.classes.set(def.id, {
      ...def,
      variables: [...def.variables],
      implementedInterfaces: [...def.implementedInterfaces],
    });
    return ok(undefined);
  }

  get(classId: string): ClassDef | undefined {
    const def = this.classes.get(classId);
    if (!def) return undefined;
    return {
      ...def,
      variables: [...def.variables],
      implementedInterfaces: [...def.implementedInterfaces],
    };
  }

  has(classId: string): boolean {
    return this.classes.has(classId);
  }

  /** Remove an unowned user definition after its instances and children retire. */
  unregister(classId: string): boolean {
    if (isLockedEngineClassId(classId)) return false;
    if ([...this.classes.values()].some((entry) => entry.parentClassId === classId)) return false;
    const removed = this.classes.delete(classId);
    if (removed) this.revision++;
    return removed;
  }

  /** Every registered class id (engine defaults first), in registration order. */
  classIds(): string[] {
    return [...this.classes.keys()];
  }

  /** Ancestry from classId up to root (inclusive), root last. */
  ancestry(classId: string): string[] {
    const chain: string[] = [];
    let current: string | null | undefined = classId;
    const seen = new Set<string>();
    while (current) {
      if (seen.has(current)) break;
      seen.add(current);
      chain.push(current);
      const def = this.classes.get(current);
      current = def?.parentClassId ?? null;
    }
    return chain;
  }

  /**
   * `ancestry(classId).includes(ancestorId)` without the chain: called per
   * tick by scripts, so it allocates nothing. The step bound ends a parent
   * cycle the way `ancestry`'s visited set does.
   */
  isA(classId: string, ancestorId: string): boolean {
    let current: string | null | undefined = classId;
    for (let steps = 0; current && steps <= this.classes.size; steps++) {
      if (current === ancestorId) return true;
      current = this.classes.get(current)?.parentClassId;
    }
    return false;
  }

  /** All variable defs from ancestors then self (self overrides one of the same key). */
  inheritedVariables(classId: string): VariableDef[] {
    const chain = this.ancestry(classId).reverse();
    const byKey = new Map<string, VariableDef>();
    for (const id of chain) {
      const def = this.classes.get(id);
      if (!def) continue;
      for (const v of def.variables) {
        byKey.set(variableKey(v), { ...v });
      }
    }
    return [...byKey.values()];
  }

  /** Interface guids declared on ancestors then self, unique, ancestor-first. */
  inheritedInterfaces(classId: string): string[] {
    const chain = this.ancestry(classId).reverse();
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const id of chain) {
      const def = this.classes.get(id);
      if (!def) continue;
      for (const iface of def.implementedInterfaces) {
        if (seen.has(iface)) continue;
        seen.add(iface);
        ordered.push(iface);
      }
    }
    return ordered;
  }

  /**
   * Register `def` if missing; otherwise merge variables (by key) and
   * unique-union interface guids. Engine locked classes are left unchanged.
   */
  ensure(def: ClassDef): Result<void, string> {
    if (isLockedEngineClassId(def.id)) {
      return this.classes.has(def.id)
        ? ok(undefined)
        : err(`unknown engine class: ${def.id}`);
    }
    const existing = this.classes.get(def.id);
    if (!existing) {
      return this.register(def);
    }
    const byKey = new Map(
      existing.variables.map((variable) => [variableKey(variable), { ...variable }]),
    );
    for (const variable of def.variables) {
      byKey.set(variableKey(variable), { ...variable });
    }
    existing.variables = [...byKey.values()];
    const interfaces = new Set(existing.implementedInterfaces);
    for (const iface of def.implementedInterfaces) {
      interfaces.add(iface);
    }
    existing.implementedInterfaces = [...interfaces];
    this.revision++;
    return ok(undefined);
  }

  reparent(
    classId: string,
    newParentId: string,
  ): Result<ReparentResult, string> {
    const def = this.classes.get(classId);
    if (!def) return err(`unknown class: ${classId}`);
    if (isLockedEngineClassId(classId)) {
      return err(`cannot reparent engine class: ${classId}`);
    }
    if (!this.classes.has(newParentId)) {
      return err(`unknown parent class: ${newParentId}`);
    }
    if (classId === newParentId || this.isA(newParentId, classId)) {
      return err(`reparent would create a cycle: ${classId} -> ${newParentId}`);
    }
    const parentDepth = this.ancestry(newParentId).length;
    // The class moves with its whole subtree, so the parent's depth must leave
    // room for this class and its deepest descendant.
    let subtreeHeight = 1;
    for (const id of this.classes.keys()) {
      const below = this.ancestry(id).indexOf(classId);
      if (below >= 0) subtreeHeight = Math.max(subtreeHeight, below + 1);
    }
    if (parentDepth + subtreeHeight > MAX_CLASS_INHERITANCE_DEPTH) {
      return err(
        `inheritance depth limit (${MAX_CLASS_INHERITANCE_DEPTH}) exceeded for parent ${newParentId}`,
      );
    }

    const before = new Set(this.inheritedVariables(classId).map((v) => v.name));
    const previousParentId = def.parentClassId;
    def.parentClassId = newParentId;
    this.revision++;
    const after = new Set(this.inheritedVariables(classId).map((v) => v.name));
    const invalidatedMembers = [...before].filter((name) => !after.has(name));
    invalidatedMembers.sort();

    return ok({
      classId,
      previousParentId,
      newParentId,
      invalidatedMembers,
    });
  }
}
