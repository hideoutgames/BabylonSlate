/**
 * The IDE support files Haptic writes into a project folder, so a Code asset's `<Name>.ts` opens in an
 * external editor (VS Code, WebStorm…) without errors: `haptic.d.ts`, ambient declarations of what a
 * Code class reaches without imports, and a `tsconfig.json` (only when the project has none). They
 * serve the IDE alone: the editor never type-checks Code. Pure: the editor's tables come in as data
 * (`codeIdeTypesInput`), and the text is built from named sections, so later sections append.
 */
import { classGraphComponentFromHeaderRow, classHeaderComponentRow, codeSourcePathFor, ENGINE_VERSION, type SerializedComponent } from "@haptic/core";
import { engineClassIds, engineParentOf } from "@haptic/editor-kit";
import { CODE_ENGINE_CLASSES, ENGINE_CODE_BASE_CLASSES, codeBaseBeginsOnLoad, codeBaseMembersFor, codeBaseTicksOnPause, codeEngineClassName, codeReferenceClasses, engineClassAncestry, engineScriptApiFor } from "@haptic/object-model";
import { camelCaseName, collectLatentFunctions, isLatentInterfaceMethod, latentSourcesFromSerializedGraph, NodeRegistry, pinFieldName } from "@haptic/scripting";
import { classIdFromClassAsset, codeClassNameFromAsset, type ClassAssetRef } from "./class-asset-lookup";
import { codeBaseTicks } from "./code-members";
import { codeComponentMembers } from "./component-graph-members";
import { mergedPrefabComponentsForClass } from "./prefab-instance-sync";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { codeInterfaceCatalog, codeInterfaceFunctions, codeInterfaceIdentifier } from "./code-interfaces";

export const HAPTIC_DTS_FILE = "haptic.d.ts";
export const IDE_TSCONFIG_FILE = "tsconfig.json";

/** One engine base a Code class may extend, with its nearest engine parent among the bases (null: a root base). */
export interface CodeIdeBase {
  id: string;
  parent: string | null;
  /** Whether its classes tick, and so have `tickEnabled` and `tickInterval`. */
  ticks?: boolean;
  /** Whether its classes have `tickOnPause`: actors and the Game Instance. */
  ticksOnPause?: boolean;
  /** Whether its classes have `beginPlayOnLoad`: actors that a save can hold. */
  beginsOnLoad?: boolean;
}

/** One overridable member of an engine base, as the shared member table (`codeBaseMembersFor`) lists it. */
export interface CodeIdeMember {
  name: string;
  kind: "event" | "function";
  /** Parameter names with their TypeScript annotations, as templates write them. */
  params: ReadonlyArray<{ name: string; type: string }>;
  /** The TypeScript return annotation; none returns `void`. */
  returns?: string;
  description?: string;
}

/** A Code class `haptic.d.ts` declares as a global, by the name its source declares, so another class can extend it. */
export interface CodeIdeClass {
  classId: string;
  /** The name its source declares (`codeClassNameFromAsset`), which other Code writes. */
  name: string;
  /**
   * The `.ts` of a Code asset in the project folder (its own or a project plugin's), which types it:
   * `assets/Code/Mover.ts`. Without it (an engine plugin's) it is declared loosely, its source not there to read.
   */
  sourcePath?: string;
}

/**
 * The engine functions' declarations (`code-api-declarations.ts`, from the node API): `Engine` with `Engine.Assets` and
 * `Engine.GlobalEvents`, the engine's `Math` additions, the asset types, and one `<Base>EngineMembers` interface per
 * base with the engine members its classes have on `this`. Until the node API is built, `Engine` is `any`.
 */
export interface CodeIdeEngineApi {
  /** `engineApiDeclarations` then `engineMemberDeclarations`, as script declarations. */
  declarations: string;
  /** The bases with a `<Base>EngineMembers` interface, which their class declarations merge. */
  memberBases: readonly string[];
  /** Per class only references have: the lines its class declares itself, for functions that share an inherited one's name. */
  redeclared?: ReadonlyMap<string, readonly string[]>;
  /** Type names the declarations declare (the asset types), which the loose engine types leave to them. */
  typeNames: readonly string[];
}

/** A typed value of a graph Class's header: a pin or a variable. */
export interface CodeIdeGraphValue {
  name: string;
  typeId?: string;
  container?: string;
}

/**
 * A project graph Class `haptic.d.ts` declares, from its saved header, so Code reaching one of its objects type-checks:
 * its functions, custom events and variables as Code reaches them (camelCase), extending its parent.
 */
export interface CodeIdeGraphClass {
  classId: string;
  parent: string | null;
  functions: ReadonlyArray<{ name: string; inputs: readonly CodeIdeGraphValue[]; outputs: readonly CodeIdeGraphValue[]; async?: boolean }>;
  variables: readonly CodeIdeGraphValue[];
  /** Its Event Dispatchers, by name, with their inputs. */
  dispatchers?: ReadonlyArray<{ name: string; inputs: readonly CodeIdeGraphValue[] }>;
  /** Its components, inherited ones included, by the names Code reads them (`codeComponentMembers`), each with its class id. */
  components?: ReadonlyArray<{ name: string; classId: string }>;
  /** Its custom events, by name, with their inputs: functions that return nothing. */
  events?: ReadonlyArray<{ name: string; inputs: readonly CodeIdeGraphValue[] }>;
}

/** A project Script Interface `haptic.d.ts` declares: a TypeScript interface of its functions, and its name as a value. */
export interface CodeIdeInterface {
  /** Its name as Code writes it (`codeInterfaceIdentifier`). */
  name: string;
  /** `mayWait`: an implementation in the project waits, so a call can give a Promise. */
  functions: ReadonlyArray<{ name: string; inputs: readonly CodeIdeGraphValue[]; outputs: readonly CodeIdeGraphValue[]; mayWait?: boolean }>;
}

/** Every engine base's members (inherited ones included, as `codeBaseMembersFor` gives them), by base id. */
export type BaseClassMemberTable = Readonly<Record<string, readonly CodeIdeMember[]>>;

export interface CodeIdeTypesInput {
  engineVersion: string;
  bases: readonly CodeIdeBase[];
  /** The script context's members (`this.ctx.…`), as the Code tab completes them. */
  contextMembers: readonly string[];
  codeClasses: readonly CodeIdeClass[];
  /** The project's graph Classes (`codeIdeGraphClasses`). */
  graphClasses?: readonly CodeIdeGraphClass[];
  /** The class ids of its Function Libraries, graph and Code: as a value each is the library, its functions its members. */
  libraries?: readonly string[];
  /** The project's Script Interfaces (`codeIdeInterfaces`). */
  interfaces?: readonly CodeIdeInterface[];
  engineApi?: CodeIdeEngineApi;
  baseMembers?: BaseClassMemberTable;
  /** Every engine class id (`engineClassIds`): those not declared otherwise are loose types an annotation can name. */
  engineClasses?: readonly string[];
  /** The project's Enums (`codeIdeEnums`): a value of one is its member's name. */
  enums?: readonly CodeIdeEnum[];
  /** The project's Structures (`codeIdeStructures`): a value of one is an object keyed by its fields' names. */
  structures?: readonly CodeIdeStructure[];
}

/** A project Enum `haptic.d.ts` declares as the union of its member names, the values Code holds for it. */
export interface CodeIdeEnum {
  guid: string;
  name: string;
  members: readonly string[];
}

/** A project Structure `haptic.d.ts` declares as an interface of its fields, by their names as written. */
export interface CodeIdeStructure {
  guid: string;
  name: string;
  fields: ReadonlyArray<CodeIdeGraphValue & { typeClassId?: string }>;
}

/** A member's declaration line, at `optional` for one merged into the global `Object`. */
function memberLine(member: CodeIdeMember, optional: boolean): string {
  const params = member.params.map((param) => `${param.name}: ${param.type}`).join(", ");
  return `${member.name}${optional ? "?" : ""}(${params}): ${member.returns ?? "void"};`;
}

/**
 * Extension point, filled from the shared member table: each base's overridable events and functions as
 * declaration lines (with their descriptions), by base id. Empty without a table.
 */
export function baseClassMembers(table?: BaseClassMemberTable): ReadonlyMap<string, readonly string[]> {
  return new Map(Object.entries(table ?? {}).map(([base, members]) => [base,
    members.flatMap((member) => [...(member.description ? [`/** ${member.description.replace(/\*\//g, "*\\/")} */`] : []), memberLine(member, false)])]));
}

/** What every Code class has from its root base (`CODE_RESERVED_MEMBERS`, the runtime's `engineBase`). */
const COMMON_BASE_MEMBERS: readonly string[] = [
  "/** The engine object this class runs on. */",
  "self: any;",
  "/** A component's actor; null for any other object. */",
  "owner: any;",
  "/** The script API of the call that is running. */",
  "ctx: ScriptContext;",
  "/** Seconds the current tick covers. */",
  "deltaSeconds: number;",
  "/** Writes the values to the Output Log. */",
  "log(...values: any[]): void;",
  "/** Shows the value on screen for `duration` seconds. */",
  "print(value: any, duration?: number): void;",
  "/** Destroys the actor. */",
  "destroy(): void;",
];

/** Engine value shapes, as their pins store them. */
const VALUE_SHAPES: readonly string[] = [
  "interface Vector2 { x: number; y: number }",
  "interface Vector3 { x: number; y: number; z: number }",
  "interface Vector4 { x: number; y: number; z: number; w: number }",
  "type Vector = Vector3;",
  "interface Rotator { pitch: number; yaw: number; roll: number }",
  "/** RGBA, 0 to 1. */",
  "interface Color { x: number; y: number; z: number; w: number }",
  "/** A swatch of a Project Settings color palette, by id; Engine.ColorPalettes reads its color. */",
  "interface PaletteColor { paletteId: string; swatchId: string }",
  "interface Transform { location: Vector3; rotation: Rotator; scale: Vector3 }",
];

/** What a Code class declares its Event Dispatchers with, and what every dispatcher it reaches is. */
const EVENT_DISPATCHER: readonly string[] = [
  "/** An Event Dispatcher: declare one as a field, name = new EventDispatcher<[name: Type, …]>(); its values are the tuple. */",
  "declare class EventDispatcher<T extends unknown[] = []> {",
  "  /** Runs every event bound to it, graph and Code, in the order they were bound, with these values. */",
  "  call(...values: T): void;",
  "  /** Runs the function with the values on every call, as a call on the object whose method binds it; a function binds once. */",
  "  bind(handler: (...values: T) => unknown): void;",
  "  /** Unbinds a function this object bound. */",
  "  unbind(handler: (...values: T) => unknown): void;",
  "  /** Unbinds every event, graph and Code. */",
  "  unbindAll(): void;",
  "}",
];

/** A dispatcher's type from its inputs: `EventDispatcher<[killer: any, score: number]>`. */
function dispatcherType(inputs: readonly Pick<CodeIdeGraphValue, "name" | "typeId" | "container">[]): string {
  return `EventDispatcher<[${inputs.map((pin) => `${pinFieldName(pin.name)}: ${graphValueType(pin)}`).join(", ")}]>`;
}

/** A dispatcher member's line, or none when its name is no identifier. */
function dispatcherLine(dispatcher: { name: string; inputs: readonly Pick<CodeIdeGraphValue, "name" | "typeId" | "container">[] }): string[] {
  const name = camelCaseName(dispatcher.name);
  return /^[A-Za-z_$][\w$]*$/.test(name) ? [`readonly ${name}: ${dispatcherType(dispatcher.inputs)};`] : [];
}

/** The dispatchers the engine declares on a base and not on its parent base (a default actor's component events). */
function engineDispatcherLines(base: CodeIdeBase): string[] {
  const inherited = new Set((base.parent ? engineScriptApiFor(base.parent)?.dispatchers ?? [] : []).map((entry) => entry.name));
  return (engineScriptApiFor(base.id)?.dispatchers ?? []).filter((entry) => !inherited.has(entry.name))
    .flatMap((entry) => dispatcherLine({ name: entry.name, inputs: entry.pins }));
}

/** Global names of the ES library a declaration must merge into rather than redeclare. */
const LIBRARY_GLOBALS = new Set(["Object", "Function", "Array", "Map", "Set", "Promise", "Error", "Date", "Math", "JSON", "Number", "String", "Boolean", "Symbol"]);

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `  ${line}`);
}

/** Type names member annotations use that every IDE knows or this file declares. */
const KNOWN_TYPE_NAMES = new Set([
  "number", "string", "boolean", "void", "unknown", "object", "any", "undefined", "null", "never",
  "Vector", "Vector2", "Vector3", "Vector4", "Color", "PaletteColor", "Rotator", "Transform", "ScriptContext", "Promise", "Array",
]);

/** The engine classes only references have, by name in Code, with their class ids; none without the bases (a test's own input). */
function referenceClasses(input: CodeIdeTypesInput): Map<string, string> {
  return new Map(input.bases.some((base) => base.id === "ActorComponent") ? codeReferenceClasses().map((id) => [codeEngineClassName(id), id]) : []);
}

/**
 * Each engine component and 2D default actor as a class of its name in Code: a value functions that take a class accept,
 * whose objects have its members (declared with the Engine API below) and its parent's. The other engine classes only
 * references have (a Layer Camera, a Scene) are no values: a type of their members.
 */
function referenceClassDeclarations(input: CodeIdeTypesInput): string[] {
  const merged = new Set(input.engineApi?.memberBases ?? []);
  const bases = new Set(input.bases.map((base) => base.id));
  return [...referenceClasses(input)].flatMap(([name, classId]) => {
    const members = merged.has(name) ? [`interface ${name} extends ${name}EngineMembers {}`] : [];
    if (!CODE_ENGINE_CLASSES.has(name)) return members.length > 0 ? members : [`type ${name} = any;`];
    const parent = engineClassAncestry(classId).slice(1).find((id) => bases.has(id));
    const head = `declare class ${name}${parent && !LIBRARY_GLOBALS.has(parent) ? ` extends ${parent}` : ""}`;
    const own = input.engineApi?.redeclared?.get(name);
    return [...(own ? [`${head} {`, ...indent(own), "}"] : [`${head} {}`]), ...members];
  });
}

/**
 * The loose type map: engine types a member names that this file does not declare (an asset, a component class)
 * are `any`, so a template's annotation always resolves.
 */
function engineTypeAliases(input: CodeIdeTypesInput): string[] {
  const declared = new Set([...KNOWN_TYPE_NAMES, ...input.bases.map((base) => base.id), ...input.engineApi?.typeNames ?? [], ...referenceClasses(input).keys()]);
  const names = new Set<string>();
  for (const members of Object.values(input.baseMembers ?? {})) {
    for (const member of members) {
      for (const type of [...member.params.map((param) => param.type), member.returns ?? ""]) {
        // Identifiers outside string literals (`"success" | "failure"` names none).
        for (const match of type.replace(/"[^"]*"/g, "").matchAll(/[A-Za-z_$][\w$]*/g)) {
          if (!declared.has(match[0])) names.add(match[0]);
        }
      }
    }
  }
  // Every other engine class an annotation can name (a component class, a Material Object), as Code types a field of one.
  for (const classId of input.engineClasses ?? []) if (!declared.has(classId) && /^[A-Za-z_$][\w$]*$/.test(classId)) names.add(classId);
  return [...names].sort().map((name) => `type ${name} = any;`);
}

/** The Tick settings a ticking base adds. */
const TICK_MEMBERS: readonly string[] = [
  "/** Whether tick runs; set it in the constructor or any method, read every frame; physicsTick ignores it. */",
  "tickEnabled: boolean;",
  "/** Seconds of game time between ticks, as a graph Class's Tick Interval; 0 ticks every frame. physicsTick ignores it. */",
  "tickInterval: number;",
];

const TICK_ON_PAUSE_MEMBER: readonly string[] = [
  "/** Whether it ticks while the game is paused, as Tick on Pause in a graph Class's defaults; off unless set. */",
  "tickOnPause: boolean;",
];

const BEGIN_ON_LOAD_MEMBER: readonly string[] = [
  "/** Whether beginPlay runs when Load Game makes the actor, as Begin Play on Load in a graph Class's defaults; on unless set. */",
  "beginPlayOnLoad: boolean;",
];

/**
 * What a Debug Command declares its console command with (`static override debugCommand = { … }`), read from the
 * source by the compile; every key is optional, as on the Event On Command Run node.
 */
const DEBUG_COMMAND_INFO: readonly string[] = [
  "/** A Debug Command's `static override debugCommand`; annotate it with this when a child class names its own. */",
  "interface DebugCommandInfo { name?: string; description?: string; category?: string }",
];
const DEBUG_COMMAND_STATIC: readonly string[] = [
  "/** The console command: its name (default: the class id lower-cased), description and category (default: game). */",
  "static debugCommand?: DebugCommandInfo;",
];

/** A base's declaration: the base API on root bases, and the members it adds to its parent's. */
function baseDeclaration(base: CodeIdeBase, members: ReadonlyMap<string, readonly string[]>, table: BaseClassMemberTable, bases: readonly CodeIdeBase[]): string[] {
  const inherited = new Set((base.parent ? table[base.parent] ?? [] : []).map((member) => member.name));
  const own = (table[base.id] ?? []).filter((member) => !inherited.has(member.name));
  const lines = own.flatMap((member) => {
    const all = members.get(base.id) ?? [];
    const index = all.findIndex((line) => line.startsWith(`${member.name}(`));
    return index > 0 && all[index - 1]!.startsWith("/**") ? [all[index - 1]!, all[index]!] : index >= 0 ? [all[index]!] : [];
  });
  if (LIBRARY_GLOBALS.has(base.id)) {
    // `extends Object` names the global Object, so its members merge into it, optional so nothing else must have them.
    const optional = [...COMMON_BASE_MEMBERS, ...lines].map((line) => line.startsWith("/**") ? line : line.replace(/^(\w+)(\(|:)/, "$1?$2"));
    return [`interface ${base.id} {`, ...indent(optional), "}"];
  }
  const heritage = base.parent && !LIBRARY_GLOBALS.has(base.parent) ? ` extends ${base.parent}` : "";
  const parent = heritage ? bases.find((entry) => entry.id === base.parent) : undefined;
  const body = [
    ...(heritage ? [] : ["constructor();", ...COMMON_BASE_MEMBERS]),
    ...(base.ticks && !parent?.ticks ? TICK_MEMBERS : []),
    ...(base.ticksOnPause && !parent?.ticksOnPause ? TICK_ON_PAUSE_MEMBER : []),
    ...(base.beginsOnLoad && !parent?.beginsOnLoad ? BEGIN_ON_LOAD_MEMBER : []),
    ...(base.id === "DebugCommand" ? DEBUG_COMMAND_STATIC : []),
    ...lines,
    ...engineDispatcherLines(base),
  ];
  const declaration = body.length === 0 ? [`declare class ${base.id}${heritage} {}`] : [`declare class ${base.id}${heritage} {`, ...indent(body), "}"];
  return base.id === "DebugCommand" ? [...DEBUG_COMMAND_INFO, ...declaration] : declaration;
}

/**
 * The Code classes with a name of their own. One that is no identifier (a saved file stem before its source declares a
 * class), an ES global or an engine base, or that a second class declares too, names nothing in Code either
 * (`resolveCodeParent`).
 */
function declaredCodeClasses(input: CodeIdeTypesInput): CodeIdeClass[] {
  const bases = new Set([...input.bases.map((base) => base.id), ...referenceClasses(input).keys()]);
  const counts = new Map<string, number>();
  for (const { name } of input.codeClasses) counts.set(name, (counts.get(name) ?? 0) + 1);
  return input.codeClasses.filter(({ name }) =>
    /^[A-Za-z_$][\w$]*$/.test(name) && !LIBRARY_GLOBALS.has(name) && !bases.has(name) && counts.get(name) === 1);
}

/** A named part of `haptic.d.ts`; sections render in this order, each under its name. */
export interface CodeIdeSection {
  name: string;
  render(input: CodeIdeTypesInput): string[];
}

/** The script context's calls that take variables by name, which scripts write most; the rest of it is untyped. */
const CONTEXT_VARIABLE_CALLS: Readonly<Record<string, readonly string[]>> = {
  getVariable: ["/** The variable of this object called `name`, as graphs show it (`\"Max Health\"` for a field `maxHealth`); undefined for a name that is none. */", "getVariable(name: string): any;"],
  setVariable: ["/** Sets the variable of this object called `name`. A name that is none sets nothing. */", "setVariable(name: string, value: unknown): void;"],
  getVariableFrom: ["/** `object`'s variable called `name`, as `getVariable` reads this object's; on a component also a property, by the name its Get node shows. */", "getVariableFrom(object: object | null, name: string): any;"],
  setVariableOn: ["/** Sets `object`'s variable called `name`, or a component's property. */", "setVariableOn(object: object | null, name: string, value: unknown): void;"],
  variableReference: ["/** `object`'s variable called `name` for `tweenValue` to move; `own`: this object's. Null for a name that is none. */", "variableReference(object: object | null, name: string, own?: boolean): any;"],
  createObject: ["/** A new object of Class `classId`; `values` set its variables by their names before On Init. */", "createObject(classId: string, values?: Record<string, unknown>): any;"],
  spawnActorAsync: ["/** Spawns an actor of Class `classId`, loading it first if it must; `values` set its variables by their names before its Begin Play. */", "spawnActorAsync(classId: string, transform?: unknown, values?: Record<string, unknown>): any;"],
  beginDeferredSpawnActorAsync: ["/** As `spawnActorAsync`, but the actor begins play only when it is given to `finishDeferredSpawnActor`. */", "beginDeferredSpawnActorAsync(classId: string, transform?: unknown, values?: Record<string, unknown>): any;"],
};

export const CODE_IDE_SECTIONS: readonly CodeIdeSection[] = [
  { name: "Value types", render: () => [...VALUE_SHAPES] },
  { name: "Event Dispatchers", render: () => [...EVENT_DISPATCHER] },
  {
    name: "Script context",
    render: (input) => ["/** `this.ctx`: the script API of the running call. */", "interface ScriptContext {",
      ...indent([...input.contextMembers.flatMap((name) => CONTEXT_VARIABLE_CALLS[name] ?? [`${name}: any;`]), "/** Members added at run time. */", "[member: string]: any;"]), "}"],
  },
  {
    name: "Engine base classes",
    render: (input) => {
      const members = baseClassMembers(input.baseMembers);
      const merged = new Set(input.engineApi?.memberBases ?? []);
      return input.bases.flatMap((base) => [
        ...baseDeclaration(base, members, input.baseMembers ?? {}, input.bases),
        // The engine members on `this` (`this.getActorLocation()`), declared with the Engine API below.
        ...(merged.has(base.id) && !LIBRARY_GLOBALS.has(base.id) ? [`interface ${base.id} extends ${base.id}EngineMembers {}`] : []),
      ]);
    },
  },
  { name: "Engine components and objects", render: (input) => referenceClassDeclarations(input) },
  { name: "Engine types", render: (input) => engineTypeAliases(input) },
  {
    name: "Engine API",
    render: (input) => input.engineApi ? input.engineApi.declarations.trimEnd().split("\n") : ["declare const Engine: any;"],
  },
  {
    name: "Project Code classes",
    // A Code class is its file's default export; as a global it can be a parent (`extends Mover`).
    render: (input) => declaredCodeClasses(input)
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((entry) => {
        if (!entry.sourcePath) return [`declare const ${entry.name}: any;`, `type ${entry.name} = any;`];
        const module = `./${entry.sourcePath.replace(/\.ts$/, "")}`;
        // A Function Library is never made: as a value its name is the library, with its methods (`Helpers.clamp01(x)`).
        if (input.libraries?.includes(entry.classId)) {
          return [
            `declare const ${entry.name}: InstanceType<typeof import(${JSON.stringify(module)}).default>;`,
            `type ${entry.name} = typeof ${entry.name};`,
          ];
        }
        return [
          `declare const ${entry.name}: typeof import(${JSON.stringify(module)}).default;`,
          `type ${entry.name} = InstanceType<typeof ${entry.name}>;`,
        ];
      }),
  },
  {
    name: "Project graph Classes",
    // As a value a graph Class is its class id (`Engine.Actor.spawnActor(Door)`); its objects have its functions and variables.
    render: (input) => graphClassDeclarations(input),
  },
  {
    name: "Project Script Interfaces",
    render: (input) => interfaceDeclarations(input),
  },
  {
    name: "Project Enums and Structures",
    render: (input) => enumStructureDeclarations(input),
  },
];

/**
 * Each Enum as the union of its member names and each Structure as an interface of its fields (names as written,
 * quoted where they are no identifier), under a name that is a free identifier no other declaration or engine type
 * takes and no second Enum or Structure shares, as a field or parameter annotation names them in Code.
 */
function enumStructureDeclarations(input: CodeIdeTypesInput): string[] {
  const taken = new Set([...KNOWN_TYPE_NAMES, ...LIBRARY_GLOBALS, ...input.bases.map((base) => base.id), ...referenceClasses(input).keys(),
    ...input.codeClasses.map((entry) => entry.name), ...(input.graphClasses ?? []).map((entry) => entry.classId),
    ...(input.interfaces ?? []).map((entry) => entry.name), ...input.engineApi?.typeNames ?? [],
    ...engineTypeAliases(input).map((line) => /^type (\S+)/.exec(line)![1]!)]);
  const counts = new Map<string, number>();
  for (const entry of [...input.enums ?? [], ...input.structures ?? []]) counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
  const free = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name) && !taken.has(name) && counts.get(name) === 1;
  const byGuid = new Map([...input.enums ?? [], ...input.structures ?? []].filter((entry) => free(entry.name)).map((entry) => [entry.guid, entry.name]));
  const fieldType = (field: CodeIdeStructure["fields"][number]): string => {
    const named = (field.typeId === "enum" || field.typeId === "struct") && field.typeClassId ? byGuid.get(field.typeClassId) : undefined;
    if (!named) return graphValueType(field);
    return field.container === "array" ? `Array<${named}>` : field.container === "map" ? `Map<any, ${named}>` : named;
  };
  return [
    ...(input.enums ?? []).filter((entry) => free(entry.name)).sort((a, b) => a.name.localeCompare(b.name)).map((entry) =>
      `type ${entry.name} = ${entry.members.length > 0 ? entry.members.map((member) => JSON.stringify(member)).join(" | ") : "string"};`),
    ...(input.structures ?? []).filter((entry) => free(entry.name)).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => [
      `interface ${entry.name} {`,
      ...indent(entry.fields.map((field) => `${/^[A-Za-z_$][\w$]*$/.test(field.name) ? field.name : JSON.stringify(field.name)}: ${fieldType(field)};`)),
      "}",
    ]),
  ];
}

/** A graph function's or interface function's parameters and result, as Code calls it. `mayWait`: whether it waits depends on the object. */
function functionSignature(fn: { inputs: readonly CodeIdeGraphValue[]; outputs: readonly CodeIdeGraphValue[]; async?: boolean; mayWait?: boolean }): string {
  const params = fn.inputs.map((pin) => `${pinFieldName(pin.name)}: ${graphValueType(pin)}`).join(", ");
  const result = fn.outputs.length === 0 ? "void" : fn.outputs.length === 1 ? graphValueType(fn.outputs[0]!)
    : `{ ${fn.outputs.map((pin) => `${camelCaseName(pin.name)}: ${graphValueType(pin)}`).join("; ")} }`;
  return `(${params}): ${fn.async ? `Promise<${result}>` : fn.mayWait ? `${result} | Promise<${result}>` : result}`;
}

/**
 * Each Script Interface as a TypeScript interface, its functions in camelCase (so `implements Interactable` checks the
 * methods), and its name as a value of `HapticInterface<…>`, which `Engine.Interfaces` takes.
 */
function interfaceDeclarations(input: CodeIdeTypesInput): string[] {
  const taken = new Set([...input.bases.map((base) => base.id), ...referenceClasses(input).keys(), ...input.codeClasses.map((entry) => entry.name),
    ...(input.graphClasses ?? []).map((entry) => entry.classId), ...LIBRARY_GLOBALS]);
  const counts = new Map<string, number>();
  for (const iface of input.interfaces ?? []) counts.set(iface.name, (counts.get(iface.name) ?? 0) + 1);
  const declared = (input.interfaces ?? []).filter((iface) => /^[A-Za-z_$][\w$]*$/.test(iface.name) && !taken.has(iface.name) && counts.get(iface.name) === 1);
  return [
    // The Engine API declares it with `Engine.Interfaces`; without the API, the interfaces' values still need it.
    ...(input.engineApi ? [] : [
      "/** A Script Interface as a value in Code (its name): what Engine.Interfaces takes. */",
      "interface HapticInterface<I> { readonly guid: string; readonly __hapticInterface?: I }",
    ]),
    ...[...declared].sort((a, b) => a.name.localeCompare(b.name)).flatMap((iface) => [
      `interface ${iface.name} {`,
      ...indent(iface.functions.flatMap((fn) => {
        const name = camelCaseName(fn.name);
        return /^[A-Za-z_$][\w$]*$/.test(name) ? [`${name}${functionSignature(fn)};`] : [];
      })),
      "}",
      `declare const ${iface.name}: HapticInterface<${iface.name}>;`,
    ]),
  ];
}

/** A graph pin or variable type as TypeScript. */
function graphValueType(value: Pick<CodeIdeGraphValue, "typeId" | "container">): string {
  const single = ({
    float: "number", int: "number", bool: "boolean", string: "string", name: "string", text: "string", tag: "number",
    vec2: "Vector2", vec3: "Vector3", vec4: "Vector4", rotator: "Rotator", color: "Color", transform: "Transform",
  } as Record<string, string>)[value.typeId ?? ""] ?? "any";
  return value.container === "array" ? `Array<${single}>` : value.container === "map" ? `Map<any, ${single}>` : single;
}

/** Each graph Class whose class id is a free identifier, under its nearest declared parent. */
function graphClassDeclarations(input: CodeIdeTypesInput): string[] {
  const graphClasses = [...input.graphClasses ?? []];
  const taken = new Set([...input.bases.map((base) => base.id), ...referenceClasses(input).keys(), ...input.codeClasses.map((entry) => entry.name), ...LIBRARY_GLOBALS]);
  const declared = graphClasses.filter((entry) => /^[A-Za-z_$][\w$]*$/.test(entry.classId) && !taken.has(entry.classId));
  // What a parent class id is declared as here: a Code class by its own name.
  const names = new Map([...[...input.bases.map((base) => base.id), ...declared.map((entry) => entry.classId)].map((id) => [id, id] as const),
    ...[...referenceClasses(input)].map(([name, id]) => [id, name] as const),
    ...declaredCodeClasses(input).map((entry) => [entry.classId, entry.name] as const)]);
  return declared.sort((a, b) => a.classId.localeCompare(b.classId)).flatMap((entry) => {
    const parent = entry.parent ? names.get(entry.parent) : undefined;
    const heritage = parent && !LIBRARY_GLOBALS.has(parent) ? ` extends ${parent}` : "";
    const functions = entry.functions.flatMap((fn) => {
      const name = camelCaseName(fn.name);
      return /^[A-Za-z_$][\w$]*$/.test(name) ? [`${name}${functionSignature(fn)};`] : [];
    });
    // A Function Library is never made: as a value its name is the library, its functions its members (`MathLib.double(2)`).
    if (input.libraries?.includes(entry.classId)) {
      return [`declare const ${entry.classId}: {`, ...indent(functions), "};", `type ${entry.classId} = typeof ${entry.classId};`];
    }
    // A function, a variable or a dispatcher of the same name comes first, as the game resolves it.
    const named = new Set([...entry.functions, ...entry.variables, ...entry.dispatchers ?? []].map((member) => camelCaseName(member.name)));
    const eventNames = new Set((entry.events ?? []).map((event) => camelCaseName(event.name)));
    const members = [
      ...functions,
      ...(entry.events ?? []).flatMap((event) => {
        const name = camelCaseName(event.name);
        return /^[A-Za-z_$][\w$]*$/.test(name) && !named.has(name) ? [`${name}${functionSignature({ inputs: event.inputs, outputs: [] })};`] : [];
      }),
      ...entry.variables.flatMap((variable) => {
        const name = camelCaseName(variable.name);
        return /^[A-Za-z_$][\w$]*$/.test(name) ? [`${name}: ${graphValueType(variable)};`] : [];
      }),
      ...(entry.dispatchers ?? []).flatMap(dispatcherLine),
      ...(entry.components ?? []).flatMap((component) =>
        named.has(component.name) || eventNames.has(component.name) ? [] : [`readonly ${component.name}: ${names.get(component.classId) ?? "any"};`]),
    ];
    return [`declare class ${entry.classId}${heritage} {`, ...indent(members), "}"];
  });
}

/** The text of `haptic.d.ts` for `input`. */
export function hapticDts(input: CodeIdeTypesInput, sections: readonly CodeIdeSection[] = CODE_IDE_SECTIONS): string {
  const parts = sections.map((section) => [`// ${section.name}`, ...section.render(input)].join("\n"));
  return [
    `// Generated by Haptic ${input.engineVersion} for external code editors. Haptic rewrites this file; edits are lost.`,
    "// Types here help an IDE read Code assets; Haptic itself never checks them.",
    ...parts.map((part) => `\n${part}`),
    "",
  ].join("\n");
}

/** The `tsconfig.json` Haptic writes when a project has none: the IDE reads the Code sources and `haptic.d.ts`, nothing is emitted. */
export function ideTsconfig(): string {
  return `${JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: false,
      noEmit: true,
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      noImplicitOverride: true,
      lib: ["ES2022"],
      types: [],
    },
    include: [HAPTIC_DTS_FILE, "assets/**/*.ts", "plugins/**/*.ts"],
  }, null, 2)}\n`;
}

/** The engine bases a Code class may extend (`ENGINE_CODE_BASE_CLASSES`), each under its nearest base ancestor. */
export function codeIdeBases(): CodeIdeBase[] {
  const bases: readonly string[] = ENGINE_CODE_BASE_CLASSES;
  return bases.map((id) => {
    let parent = engineParentOf(id) ?? null;
    while (parent && !bases.includes(parent)) parent = engineParentOf(parent) ?? null;
    return { id, parent, ticks: codeBaseTicks(codeBaseMembersFor(id).members), ticksOnPause: codeBaseTicksOnPause(id), beginsOnLoad: codeBaseBeginsOnLoad(id) };
  });
}

/** The shared member table for every base: each base's events and functions, inherited ones included. */
export function codeIdeMemberTable(): BaseClassMemberTable {
  return Object.fromEntries(ENGINE_CODE_BASE_CLASSES.map((id) => [id, codeBaseMembersFor(id).members.map((member) => ({
    name: member.name, kind: member.kind, params: member.params.map((param) => ({ name: param.name, type: param.type })),
    ...(member.returns ? { returns: member.returns } : {}), ...(member.description ? { description: member.description } : {}),
    // A Debug Command's run takes the command's own arguments, and a string it returns is the command's output.
    ...(member.eventType === "flow.event.commandRun" ? { params: [{ name: "...args", type: "any[]" }], returns: "string | void | Promise<string | void>" } : {}),
  }))]));
}

/**
 * Every Code asset of `assets` the IDE can see: one in the project folder by its `.ts` path, one elsewhere
 * (`inProjectFolder` false: an engine plugin's) declared loosely.
 */
export function codeIdeClasses(
  assets: ReadonlyArray<ClassAssetRef & { path: string }>,
  inProjectFolder: (asset: ClassAssetRef & { path: string }) => boolean = () => true,
): CodeIdeClass[] {
  return assets
    .filter((asset) => asset.header.type === "Code")
    .map((asset) => ({
      classId: classIdFromClassAsset(asset), name: codeClassNameFromAsset(asset),
      ...(inProjectFolder(asset) ? { sourcePath: codeSourcePathFor(asset.path) } : {}),
    }));
}

/** A Class's own components, from its saved header. */
export function headerComponents(asset: ClassAssetRef): SerializedComponent[] {
  const rows = asset.header.payload?.components;
  return Array.isArray(rows) ? rows.flatMap((row) => {
    const component = classHeaderComponentRow(row);
    return component ? [classGraphComponentFromHeaderRow(component)] : [];
  }) : [];
}

/** The graph Classes of `assets`, from their saved headers (`classHeaderMeta`: functions with pins, variables). */
export function codeIdeGraphClasses(assets: ReadonlyArray<ClassAssetRef & { path: string }>): CodeIdeGraphClass[] {
  const values = (list: unknown): CodeIdeGraphValue[] => Array.isArray(list)
    ? list.flatMap((entry) => entry && typeof entry === "object" && typeof (entry as CodeIdeGraphValue).name === "string" ? [entry as CodeIdeGraphValue] : [])
    : [];
  const classes = assets.filter((asset) => asset.header.type === "Class");
  const parents = new Map(assets.map((asset) => [classIdFromClassAsset(asset), asset.header.parentClass ?? null] as const));
  const graphs = Object.fromEntries(classes.map((asset) => [classIdFromClassAsset(asset), { nodes: [], edges: [], components: headerComponents(asset) }]));
  return classes.map((asset) => {
    const payload = asset.header.payload ?? {};
    const functions = values(payload.functions).map((fn) => {
      const pins = values((fn as unknown as { pins?: unknown }).pins).filter((pin) => pin.typeId !== "exec");
      const direction = (pin: CodeIdeGraphValue) => (pin as { direction?: string }).direction;
      return {
        name: fn.name,
        inputs: pins.filter((pin) => direction(pin) === "in"),
        outputs: pins.filter((pin) => direction(pin) === "out"),
        ...((fn as { async?: unknown }).async === true ? { async: true } : {}),
      };
    });
    const dispatchers = values(payload.dispatchers).map((dispatcher) => ({
      name: dispatcher.name,
      inputs: values((dispatcher as unknown as { pins?: unknown }).pins).filter((pin) => pin.typeId !== "exec" && (pin as { direction?: string }).direction !== "out"),
    }));
    const events = values(payload.events).map((event) => ({
      name: event.name,
      inputs: values((event as unknown as { pins?: unknown }).pins).filter((pin) => pin.typeId !== "exec"),
    }));
    const classId = classIdFromClassAsset(asset);
    const components = codeComponentMembers(mergedPrefabComponentsForClass({ classId, parentOf: (id) => parents.get(id) ?? null, graphs }) ?? []);
    return {
      classId, parent: asset.header.parentClass ?? null, functions, variables: values(payload.variables),
      ...(components.length > 0 ? { components: components.map(({ name, component }) => ({ name, classId: component.classId })) } : {}),
      ...(dispatchers.length > 0 ? { dispatchers } : {}),
      ...(events.length > 0 ? { events } : {}),
    };
  });
}

/** `haptic.d.ts` input for a project's assets, with the running engine's tables. */
export function codeIdeTypesInput(
  assets: ReadonlyArray<ClassAssetRef & { path: string }>,
  contextMembers: readonly string[],
  inProjectFolder?: (asset: ClassAssetRef & { path: string }) => boolean,
  engineApi?: CodeIdeEngineApi,
): CodeIdeTypesInput {
  return {
    engineVersion: ENGINE_VERSION, bases: codeIdeBases(), contextMembers,
    codeClasses: codeIdeClasses(assets, inProjectFolder), graphClasses: codeIdeGraphClasses(assets), baseMembers: codeIdeMemberTable(),
    libraries: codeIdeLibraries(assets), interfaces: codeIdeInterfaces(assets),
    enums: codeIdeEnums(assets), structures: codeIdeStructures(assets), engineClasses: engineClassIds(),
    ...(engineApi ? { engineApi } : {}),
  };
}

/** The project's Enums, from their saved headers (`asEnumAsset`): each one's guid, name and member names. */
export function codeIdeEnums(assets: ReadonlyArray<ClassAssetRef>): CodeIdeEnum[] {
  return assets.filter((asset) => asset.header.type === "Enum" && asset.header.guid).map((asset) => {
    const members = Array.isArray(asset.header.payload?.members) ? asset.header.payload.members as Array<{ name?: unknown }> : [];
    return { guid: asset.header.guid!, name: asset.header.name, members: members.flatMap((member) => typeof member?.name === "string" ? [member.name] : []) };
  });
}

/** The project's Structures, from their saved headers (`asStructureAsset`): each one's guid, name and typed fields. */
export function codeIdeStructures(assets: ReadonlyArray<ClassAssetRef>): CodeIdeStructure[] {
  return assets.filter((asset) => asset.header.type === "Structure" && asset.header.guid).map((asset) => {
    const fields = Array.isArray(asset.header.payload?.fields) ? asset.header.payload.fields as Array<Record<string, unknown>> : [];
    return {
      guid: asset.header.guid!, name: asset.header.name,
      fields: fields.flatMap((field) => typeof field?.name === "string" ? [{
        name: field.name,
        ...(typeof field.typeId === "string" ? { typeId: field.typeId } : {}),
        ...(typeof field.container === "string" ? { container: field.container } : {}),
        ...(typeof field.typeClassId === "string" ? { typeClassId: field.typeClassId } : {}),
      }] : []),
    };
  });
}

/** The class ids of the Function Libraries (and Editor Function Libraries) among `assets`, graph and Code. */
export function codeIdeLibraries(assets: ReadonlyArray<ClassAssetRef>): string[] {
  const parents = new Map(assets.filter((asset) => asset.header.type === "Class" || asset.header.type === "Code")
    .map((asset) => [classIdFromClassAsset(asset), asset.header.parentClass ?? null] as const));
  const parentOf = (id: string) => parents.has(id) ? parents.get(id)! : engineParentOf(id) ?? null;
  return [...parents.keys()].filter((id) => {
    for (let current: string | null = parentOf(id), seen = 0; current && seen < 64; current = parentOf(current), seen++) {
      if (current === "FunctionLibrary" || current === "EditorFunctionLibrary") return true;
    }
    return false;
  });
}

/** The Script Interfaces of `assets`, from their saved headers (`codeInterfaceCatalog`). */
export function codeIdeInterfaces(assets: ReadonlyArray<ClassAssetRef>): CodeIdeInterface[] {
  const classes = assets.filter((asset) => asset.header.type === "Class" || asset.header.type === "Code");
  const parents = new Map(classes.map((asset) => [classIdFromClassAsset(asset), asset.header.parentClass ?? null] as const));
  // A header says which functions wait and holds no nodes, so the analysis needs no catalog.
  const waiting = collectLatentFunctions(classes.flatMap((asset) => latentSourcesFromSerializedGraph(classIdFromClassAsset(asset), classGraphFromHeaderPayload(asset.header.payload))),
    new NodeRegistry(), (id) => parents.get(id) ?? null);
  return codeInterfaceCatalog(assets).map((iface) => ({
    name: codeInterfaceIdentifier(iface.name),
    functions: [...codeInterfaceFunctions([iface]).values()].map((fn) => ({
      name: fn.method.name, inputs: fn.inputs, outputs: fn.outputs,
      ...(isLatentInterfaceMethod({ interfaceGuid: iface.guid, methodId: fn.method.id, method: fn.method.name }, waiting) ? { mayWait: true } : {}),
    })),
  }));
}
