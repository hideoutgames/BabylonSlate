/**
 * The IDE support files Haptic writes into a project folder, so a Code asset's `<Name>.ts` opens in an
 * external editor (VS Code, WebStorm…) without errors: `haptic.d.ts`, ambient declarations of what a
 * Code class reaches without imports, and a `tsconfig.json` (only when the project has none). They
 * serve the IDE alone: the editor never type-checks Code. Pure: the editor's tables come in as data
 * (`codeIdeTypesInput`), and the text is built from named sections, so later sections append.
 */
import { codeSourcePathFor, ENGINE_VERSION } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import { CODE_ENGINE_BASE_CLASSES, classIdFromClassAsset, type ClassAssetRef } from "./class-asset-lookup";
import { codeLifecycleFor } from "./code-template";

export const HAPTIC_DTS_FILE = "haptic.d.ts";
export const IDE_TSCONFIG_FILE = "tsconfig.json";

/** One engine base a Code class may extend, with its engine parent and the lifecycle methods it runs. */
export interface CodeIdeBase {
  id: string;
  /** Its engine parent among the bases, or null for a root base. */
  parent: string | null;
  lifecycle: ReadonlyArray<{ method: string; params: ReadonlyArray<{ name: string; type: string }> }>;
}

/** A Code asset of the project: its class id and its `.ts` path from the project folder (`assets/Code/Mover.ts`). */
export interface CodeIdeClass {
  classId: string;
  sourcePath: string;
}

/**
 * Declarations of a global Engine API (an `Engine` namespace and `Math` additions) from its metadata
 * manifest. Another change fills it in; until then there is none and `Engine` is declared `any`.
 */
export interface EngineApiManifest {
  /** TypeScript declaration lines, each written as given. */
  declarations: readonly string[];
}

/** Per-base member declarations beyond the common base API (`baseClassMembers`), by base id. */
export type BaseClassMemberTable = Readonly<Record<string, readonly string[]>>;

export interface CodeIdeTypesInput {
  engineVersion: string;
  bases: readonly CodeIdeBase[];
  /** The script context's members (`this.ctx.…`), as the Code tab completes them. */
  contextMembers: readonly string[];
  codeClasses: readonly CodeIdeClass[];
  engineApi?: EngineApiManifest;
  baseMembers?: BaseClassMemberTable;
}

/**
 * Extension point: the global Engine API's declarations. Empty without a manifest, and the file then
 * declares `Engine` as `any` so IDE users are not blocked.
 */
export function engineApiDeclarations(manifest?: EngineApiManifest): string[] {
  return manifest ? [...manifest.declarations] : [];
}

/** Extension point: extra members each engine base declares, by base id. Empty without a table. */
export function baseClassMembers(table?: BaseClassMemberTable): ReadonlyMap<string, readonly string[]> {
  return new Map(Object.entries(table ?? {}));
}

/** What every Code class has from its root base (`CODE_RESERVED_MEMBERS`, the runtime's `engineBase`). */
const COMMON_BASE_MEMBERS: readonly string[] = [
  "/** The engine object this class runs on. */",
  "self: any;",
  "/** A component's actor (the object itself for an actor). */",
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
  "interface Transform { location: Vector3; rotation: Rotator; scale: Vector3 }",
];

/** Global names of the ES library a declaration must merge into rather than redeclare. */
const LIBRARY_GLOBALS = new Set(["Object", "Function", "Array", "Map", "Set", "Promise", "Error", "Date", "Math", "JSON", "Number", "String", "Boolean", "Symbol"]);

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `  ${line}`);
}

function lifecycleLines(lifecycle: CodeIdeBase["lifecycle"], optional: boolean): string[] {
  return lifecycle.map((row) => `${row.method}${optional ? "?" : ""}(${row.params.map((param) => `${param.name}: ${param.type}`).join(", ")}): void;`);
}

/** A base's class declaration: the common API on root bases, its own lifecycle methods and table members. */
function baseDeclaration(base: CodeIdeBase, byId: ReadonlyMap<string, CodeIdeBase>, members: ReadonlyMap<string, readonly string[]>): string[] {
  const parent = base.parent ? byId.get(base.parent) : undefined;
  const inherited = new Set(parent?.lifecycle.map((row) => row.method) ?? []);
  const own = base.lifecycle.filter((row) => !inherited.has(row.method));
  if (LIBRARY_GLOBALS.has(base.id)) {
    // `extends Object` names the global Object, so its members merge into it, optional so nothing else must have them.
    const optional = COMMON_BASE_MEMBERS.map((line) => line.startsWith("/**") ? line : line.replace(/^(\w+)(\(|:)/, "$1?$2"));
    return [`interface ${base.id} {`, ...indent([...optional, ...lifecycleLines(own, true), ...(members.get(base.id) ?? [])]), "}"];
  }
  const heritage = parent && !LIBRARY_GLOBALS.has(parent.id) ? ` extends ${parent.id}` : "";
  const body = [...(heritage ? [] : COMMON_BASE_MEMBERS), ...lifecycleLines(own, false), ...(members.get(base.id) ?? [])];
  return body.length === 0 ? [`declare class ${base.id}${heritage} {}`] : [`declare class ${base.id}${heritage} {`, ...indent(body), "}"];
}

/** A named part of `haptic.d.ts`; sections render in this order, each under its name. */
export interface CodeIdeSection {
  name: string;
  render(input: CodeIdeTypesInput): string[];
}

export const CODE_IDE_SECTIONS: readonly CodeIdeSection[] = [
  { name: "Value types", render: () => [...VALUE_SHAPES] },
  {
    name: "Script context",
    render: (input) => ["/** `this.ctx`: the script API of the running call. */", "interface ScriptContext {",
      ...indent([...input.contextMembers.map((name) => `${name}: any;`), "/** Members added at run time. */", "[member: string]: any;"]), "}"],
  },
  {
    name: "Engine base classes",
    render: (input) => {
      const byId = new Map(input.bases.map((base) => [base.id, base]));
      const members = baseClassMembers(input.baseMembers);
      return input.bases.flatMap((base) => baseDeclaration(base, byId, members));
    },
  },
  {
    name: "Engine API",
    render: (input) => {
      const declarations = engineApiDeclarations(input.engineApi);
      return declarations.length > 0 ? declarations : ["declare const Engine: any;"];
    },
  },
  {
    name: "Project Code classes",
    // A Code class is its file's default export; as a global it can be a parent (`extends Mover`).
    render: (input) => [...input.codeClasses]
      .filter((entry) => !LIBRARY_GLOBALS.has(entry.classId))
      .sort((a, b) => a.classId.localeCompare(b.classId))
      .flatMap((entry) => {
        const module = `./${entry.sourcePath.replace(/\.ts$/, "")}`;
        return [
          `declare const ${entry.classId}: typeof import(${JSON.stringify(module)}).default;`,
          `type ${entry.classId} = InstanceType<typeof ${entry.classId}>;`,
        ];
      }),
  },
];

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
      lib: ["ES2022"],
      types: [],
    },
    include: [HAPTIC_DTS_FILE, "assets/**/*.ts", "plugins/**/*.ts"],
  }, null, 2)}\n`;
}

/** The engine bases a Code class may extend, from the editor's class tables. */
export function codeIdeBases(): CodeIdeBase[] {
  return CODE_ENGINE_BASE_CLASSES.map((id) => {
    const parent = engineParentOf(id) ?? null;
    return {
      id,
      parent: parent && CODE_ENGINE_BASE_CLASSES.includes(parent) ? parent : null,
      lifecycle: codeLifecycleFor(id).map((row) => ({ method: row.method, params: row.params })),
    };
  });
}

/** Every Code asset of `assets` (Code assets only), by class id and `.ts` path. */
export function codeIdeClasses(assets: ReadonlyArray<ClassAssetRef & { path: string }>): CodeIdeClass[] {
  return assets
    .filter((asset) => asset.header.type === "Code")
    .map((asset) => ({ classId: classIdFromClassAsset(asset), sourcePath: codeSourcePathFor(asset.path) }));
}

/** `haptic.d.ts` input for a project's assets, with the running engine's tables. */
export function codeIdeTypesInput(assets: ReadonlyArray<ClassAssetRef & { path: string }>, contextMembers: readonly string[]): CodeIdeTypesInput {
  return { engineVersion: ENGINE_VERSION, bases: codeIdeBases(), contextMembers, codeClasses: codeIdeClasses(assets) };
}
