import type { LogicGraph } from "./ir";
import type { Diagnostic } from "./diagnostics";
import type { ClassHierarchy } from "./types";
import type { StructField } from "./type-assets";
import type { VariableTypeSpec } from "./member-pin-type";

export type ClassMemberSymbol = {
  id: string;
  name: string;
  kind: "variable" | "function" | "event" | "dispatcher";
  classId: string;
  functionId?: string;
  typeId?: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Delegate variables: the signature's input types. */
  signature?: readonly VariableTypeSpec[];
  pins?: Array<{
    container?: "single" | "array" | "map";
    name: string;
    typeId: string;
    direction: "in" | "out";
    typeClassId?: string;
    signature?: readonly VariableTypeSpec[];
  }>;
  implementsInterface?: { assetGuid: string; methodId: string };
  overrides?: { classId: string; memberId: string };
  /** Functions: a Pure function's Calls have no exec pins. */
  pure?: boolean;
  componentId?: string;
  propertyKey?: string;
  getOnly?: boolean;
  runtime?: string;
  /**
   * An engine-owned member (an engine Class's function, variable or dispatcher, a Timeline's dispatcher): references
   * name it, since the engine never renames it. Every other member is referenced by `id`.
   */
  nameKeyed?: true;
};

export type InterfaceMethodContext = {
  guid: string;
  name: string;
  methods: Array<{
    id: string;
    name: string;
    /** Off: a Class may leave it unimplemented, with a warning. */
    requireImplementation?: false;
    pins: Array<{
      name: string;
      typeId: string;
      direction: "in" | "out";
      typeClassId?: string;
      container?: "single" | "array" | "map";
    }>;
  }>;
};

export type ParentFunctionSignature = {
  classId: string;
  /** The declaration's member id, which an override's `overrides.memberId` names. */
  id: string;
  name: string;
  /** Only an overridable declaration may be overridden. */
  overridable?: boolean;
  /** A Code method its doc comment seals (`@sealed`): an override of it is `member.override_sealed`. */
  sealed?: boolean;
  /** An override is Pure exactly when the function it overrides is. */
  pure?: boolean;
  pins: Array<{
    name: string;
    typeId: string;
    direction: "in" | "out";
    typeClassId?: string;
    container?: "single" | "array" | "map";
  }>;
};

export type TypeContext = {
  assetGuid: string;
  hierarchy?: ClassHierarchy;
  /** Optional known enum/struct/interface guids (project + engine). */
  knownGuids?: ReadonlySet<string>;
  /** Optional Enum schemas keyed by guid (`engine:…` or asset guid). */
  enums?: Readonly<Record<string, { name: string; members: Array<{ name: string; value: number }> }>>;
  /** Optional Structure schemas keyed by guid. */
  structs?: Readonly<
    Record<
      string,
      {
        name: string;
        fields: StructField[];
      }
    >
  >;
  /** Optional known class ids. */
  knownClassIds?: ReadonlySet<string>;
  /** Optional Material asset domains keyed by guid (`surface` / `postProcess` / …). */
  materialDomains?: Readonly<Record<string, string>>;
  classId?: string;
  members?: readonly ClassMemberSymbol[];
  /** An Animation Graph's script: its variables take their Enum in the Variables window, not in the Inspector. */
  animationGraph?: boolean;
  implementedInterfaces?: readonly InterfaceMethodContext[];
  parentFunctionSignatures?: readonly ParentFunctionSignature[];
  /** True when the graph being validated is an interface method implementation. */
  interfaceImplementation?: boolean;
  /** Prefab components currently on this class (local + inherited). */
  attachedComponents?: ReadonlyArray<{ id: string; classId: string }>;
  /** Event node type ids mapped to the engine/user class ids that expose them. */
  eventTypeClassIds?: Readonly<Record<string, readonly string[]>>;
  /** Ids of the custom events declared on parent ancestry: what an inherited event override and Call Parent Event name. */
  parentEventIds?: ReadonlySet<string>;
  /** A Class's display name for diagnostics; its class id when absent. */
  classDisplayName?: (classId: string) => string;
};

export type ValidationRule = {
  id: string;
  run(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[];
};

const rules: ValidationRule[] = [];

export function registerValidationRule(rule: ValidationRule): void {
  if (rules.some((r) => r.id === rule.id)) {
    throw new Error(`Validation rule already registered: ${rule.id}`);
  }
  rules.push(rule);
}

export function clearValidationRules(): void {
  rules.length = 0;
}

export function listValidationRules(): readonly ValidationRule[] {
  return rules;
}

export type ValidateOptions = {
  /** Optional registry so structured-flow rules can read node metadata. */
  registry?: import("./node-registry").NodeRegistry;
  /**
   * Strips the types from each Execute Script body before its syntax is checked, as
   * `CompileOptions.transformScriptBody` does before it compiles. Without it a body is read as plain
   * JavaScript.
   */
  transformScriptBody?: import("@haptic/core").ScriptBodyTransform;
  /** Whether a node that is not latent by itself waits: a Call of a function that waits. Without it none does. */
  callWaits?: (node: import("./ir").GraphNode) => boolean;
};
