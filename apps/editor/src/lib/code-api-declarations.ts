/**
 * TypeScript declarations of the node API for Code's IDE types: `Engine` with every namespace and
 * function, the engine additions to `Math`, and one branded type per asset type (`Texture`, `Audio`,
 * …, and `Class` for Class and Code assets), so `Engine.Assets.loadAsset<Texture>(…)` is typed and
 * its result is accepted where a node function takes a Texture. Generated from the API, so it never
 * drifts; nothing reads it at runtime.
 */
import { INPUT_KEYS } from "@haptic/core";
import type { NodeApi, NodeApiFunction } from "@haptic/scripting";

const PRIMITIVES: Readonly<Record<string, string>> = {
  Float: "number",
  Int: "number",
  Bool: "boolean",
  String: "string",
  Tag: "number",
  Vector2: "HapticVector2",
  Vector3: "HapticVector3",
  Vector4: "HapticVector4",
  Color: "HapticVector4",
  PaletteColor: "HapticPaletteColor",
  Quaternion: "HapticVector4",
  Rotator: "HapticRotator",
  Vector: "HapticVector2 | HapticVector3 | HapticVector4",
  void: "void",
  any: "any",
  T: "T",
};

/** Translates a signature type (`Asset<Texture>[]`, `Map<String, Float>`, `{ hit: Bool }`) to TypeScript. */
function translate(type: string, assetTypes: ReadonlySet<string>): string {
  let at = 0;
  const peek = () => type.slice(at).trimStart();
  const skip = () => { while (type[at] === " ") at++; };
  const word = (): string => {
    skip();
    const match = /^[\w$]+/.exec(type.slice(at));
    if (!match) throw new Error(`Cannot read the type ${type}.`);
    at += match[0].length;
    return match[0];
  };
  const expect = (char: string) => {
    skip();
    if (type[at] !== char) throw new Error(`Cannot read the type ${type}.`);
    at++;
  };
  const union = (): string => {
    const parts = [postfix()];
    while (peek().startsWith("|")) {
      expect("|");
      parts.push(postfix());
    }
    return parts.join(" | ");
  };
  const postfix = (): string => {
    let text = primary();
    while (peek().startsWith("[]")) {
      skip();
      at += 2;
      text = `Array<${text}>`;
    }
    return text;
  };
  const primary = (): string => {
    skip();
    if (type[at] === "{") {
      at++;
      const fields: string[] = [];
      while (!peek().startsWith("}")) {
        const name = word();
        expect(":");
        fields.push(`${name}: ${union()}`);
        if (peek().startsWith(",")) expect(",");
      }
      expect("}");
      return `{ ${fields.join("; ")} }`;
    }
    const name = word();
    if ((name === "Asset" || name === "Class") && peek().startsWith("<")) {
      // An asset pin's type names its asset type: that type's branded value, or any asset.
      expect("<");
      const of = word();
      expect(">");
      return name === "Class" ? "Class" : types(of);
    }
    if (peek().startsWith("<")) {
      expect("<");
      const args = [union()];
      while (peek().startsWith(",")) {
        expect(",");
        args.push(union());
      }
      expect(">");
      if (name === "Map") return `Map<${args[0]}, ${args[1]}>`;
      return `${name}<${args.join(", ")}>`;
    }
    // Objects, Structures and Enums are engine values code passes along: any.
    return PRIMITIVES[name] ?? "any";
  };
  const types = (of: string) => (assetTypes.has(of) && of !== "Class" ? of : "HapticAnyAsset");
  const result = union();
  skip();
  if (at !== type.length) throw new Error(`Cannot read the type ${type}.`);
  return result;
}

/** The parameters as declared: an optional parameter before a required one (Self Target, then the value) takes `undefined` instead. */
function parameterDeclarations(params: NodeApiFunction["params"], assetTypes: ReadonlySet<string>): string[] {
  return params.map((param, index) => {
    const type = translate(param.type, assetTypes);
    if (!param.optional) return `${param.name}: ${type}`;
    return params.slice(index + 1).every((next) => next.optional) ? `${param.name}?: ${type}` : `${param.name}: ${type} | undefined`;
  });
}

function signature(fn: NodeApiFunction, assetTypes: ReadonlySet<string>): string {
  if (fn.declaration) return fn.declaration;
  const generic = fn.returns === "T" ? "<T = unknown>" : "";
  const result = translate(fn.returns, assetTypes);
  return `${fn.name}${generic}(${parameterDeclarations(fn.params, assetTypes).join(", ")}): ${fn.async ? `Promise<${result}>` : result};`;
}

/** The types of `Engine.Input`'s hand-written functions (`node-api-input.ts`). */
const INPUT_DECLARATIONS = [
  "/** A key, mouse button, gamepad button or gamepad stick direction, as the Key pins name it. */",
  `type HapticKey = ${INPUT_KEYS.map((entry) => JSON.stringify(entry.key)).join(" | ")};`,
  "/** An Input Action or Input Axis: its Asset Reference (Copy Asset Reference), or the value an Input pin holds. */",
  "type HapticInputReference = string | { Name?: string; Asset: string } | { Input: { Name?: string; Asset: string } };",
  "/** What an input binding's handler receives, as Event Input Action and Event Input Axis give it. */",
  "interface HapticInputEvent<TValue> {",
  "  /** True or false for an action; a number, or X and Y, for an axis. */",
  "  value: TValue;",
  "  /** How long the current press has lasted, in seconds; 0 once it is released. */",
  "  heldSeconds: number;",
  "  /** How long the last finished press lasted, in seconds. */",
  "  lastHeldSeconds: number;",
  "}",
  "/** The phases of an Input Action or Input Axis a binding runs; leave out those you do not need. */",
  "interface HapticInputPhaseHandlers<TValue> {",
  "  /** Once when the input becomes active. */",
  "  started?: (input: HapticInputEvent<TValue>) => void | Promise<void>;",
  "  /** Every tick while it is active, including the first. */",
  "  held?: (input: HapticInputEvent<TValue>) => void | Promise<void>;",
  "  /** Once when it stops. */",
  "  released?: (input: HapticInputEvent<TValue>) => void | Promise<void>;",
  "}",
  "/** An Input Action's or Input Axis's state this tick. */",
  "interface HapticInputState<TValue> extends HapticInputEvent<TValue> {",
  "  /** Whether it became active this tick. */",
  "  started: boolean;",
  "  /** Whether it is active. */",
  "  held: boolean;",
  "  /** Whether it stopped this tick. */",
  "  released: boolean;",
  "}",
  "/** A touch, pen tip or left mouse button press, as the Touch pins give it. */",
  "interface HapticTouch { Finger: number; Position: HapticVector2; Delta: HapticVector2; Velocity: HapticVector2; StartPosition: HapticVector2; Pressure: number; Phase: string; Type: string }",
  "/** The touch events a binding runs, once for each touch of that phase in a tick; leave out those you do not need. */",
  "interface HapticTouchHandlers {",
  "  began?: (touch: { touch: HapticTouch; finger: number; position: HapticVector2 }) => void | Promise<void>;",
  "  moved?: (touch: { touch: HapticTouch; finger: number; position: HapticVector2; delta: HapticVector2 }) => void | Promise<void>;",
  "  /** Also for a cancelled touch, with `cancelled` true. */",
  "  ended?: (touch: { touch: HapticTouch; finger: number; position: HapticVector2; cancelled: boolean }) => void | Promise<void>;",
  "}",
];

/**
 * The declarations, as a script file (no imports or exports): they add the global `Engine`, merge the engine
 * additions into the global `Math`, and declare the asset types. `mathFunctions` are those `Math` gains.
 */
export function engineApiDeclarations(api: NodeApi, mathFunctions: ReadonlyMap<string, NodeApiFunction>, assetTypes: readonly string[]): string {
  const types = new Set([...assetTypes, "Class"]);
  const lines = [
    "/** The engine's values: vectors are plain objects. */",
    "interface HapticVector2 { x: number; y: number }",
    "interface HapticVector3 { x: number; y: number; z: number }",
    "interface HapticVector4 { x: number; y: number; z: number; w: number }",
    "interface HapticRotator { pitch: number; yaw: number; roll: number }",
    "/** A swatch of a Project Settings color palette, by id. */",
    "interface HapticPaletteColor { paletteId: string; swatchId: string }",
    "/** What Engine.Assets.loadAsset gives for an asset of one type, as asset and class pins take it. */",
    "interface HapticAssetOf<Type extends string> { readonly __hapticAsset: Type }",
    ...[...types].sort().map((type) => `type ${type} = string & HapticAssetOf<${JSON.stringify(type)}>;`),
    `type HapticAnyAsset = ${[...types].sort().filter((type) => type !== "Class").join(" | ")};`,
    ...INPUT_DECLARATIONS,
    "/** The engine's functions, by category: each does what its node does in a graph. */",
    "declare const Engine: {",
  ];
  const namespaces = new Map<string, NodeApiFunction[]>();
  for (const fn of api.functions) namespaces.set(fn.namespace, [...(namespaces.get(fn.namespace) ?? []), fn]);
  for (const [namespace, fns] of namespaces) {
    lines.push(`  readonly ${namespace}: {`);
    for (const fn of fns) lines.push(`    /** ${(fn.description || fn.title).replace(/\*\//g, "* /")} */`, `    ${signature(fn, types)}`);
    lines.push("  };");
  }
  lines.push("};", "/** The engine's math functions, beside JavaScript's own. */", "interface Math {");
  for (const [name, fn] of mathFunctions) lines.push(`  ${signature({ ...fn, name }, types)}`);
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** A catalog member's engine type id as a signature type, for `translate`. */
const CATALOG_TYPES: Readonly<Record<string, string>> = {
  float: "Float", int: "Int", bool: "Bool", string: "String", name: "String", text: "String", tag: "Tag",
  vec2: "Vector2", vec3: "Vector3", vec4: "Vector4", rotator: "Rotator", quat: "Quaternion", color: "Color",
  paletteColor: "PaletteColor",
};

/** The members one engine base gives `this`, as `engineMemberDeclarations` writes them. */
export interface EngineMemberDeclaration {
  name: string;
  kind: "method" | "property";
  async: boolean;
  readOnly?: boolean;
  /** A node function member: the function, its Self parameter is left out. */
  fn?: NodeApiFunction;
  /** A catalog member: its type id (and container) or its inputs and outputs. */
  typeId?: string;
  container?: string;
}

/** An engine member method as `engineMemberDeclarations` declares it: its parameters, their names and its result type. */
export interface EngineMemberMethod {
  /** `location: HapticVector3`, `scale?: HapticVector2`, `...args: any[]`. */
  params: string[];
  /** What a call passes them on as: `location`, `...args`. */
  args: string[];
  /** `void`, `HapticVector3`, `Promise<void>`. */
  returns: string;
  async: boolean;
}

/**
 * The declaration of method member `member` (a node function's without its Self parameter, a catalog function's
 * untyped), from the same text `haptic.d.ts` declares, so a method written from it overrides it under
 * `noImplicitOverride`. Undefined for a property, and for a hand-written or generic function, whose declaration is text.
 */
export function engineMemberMethod(member: Pick<EngineMemberDeclaration, "kind" | "async" | "fn">, assetTypes: ReadonlySet<string>): EngineMemberMethod | undefined {
  if (member.kind !== "method") return undefined;
  const fn = member.fn;
  if (!fn) return { params: ["...args: any[]"], args: ["...args"], returns: member.async ? "Promise<any>" : "any", async: member.async };
  if (fn.declaration || fn.returns === "T") return undefined;
  const params = fn.params.filter((_, index) => index !== fn.selfParam?.index);
  const result = translate(fn.returns, assetTypes);
  return {
    params: parameterDeclarations(params, assetTypes),
    args: params.map((param) => param.name),
    returns: fn.async ? `Promise<${result}>` : result,
    async: fn.async,
  };
}

/**
 * One interface per engine base, `<Base>EngineMembers`, declaring the engine members its Code classes have on `this`
 * (`this.getActorLocation()`): the base class declarations merge it (`interface Actor extends ActorEngineMembers {}`).
 */
export function engineMemberDeclarations(
  byBase: ReadonlyMap<string, readonly EngineMemberDeclaration[]>,
  assetTypes: readonly string[],
): string {
  const types = new Set([...assetTypes, "Class"]);
  const lines: string[] = [];
  for (const [base, members] of byBase) {
    lines.push(`/** What a Code class of ${base} has on \`this\` from the engine. */`, `interface ${base}EngineMembers {`);
    for (const member of members) {
      if (member.fn) {
        const fn = member.fn;
        const params = fn.params.filter((_, index) => index !== fn.selfParam?.index);
        lines.push(`  ${signature({ ...fn, params }, types)}`);
      } else if (member.kind === "property") {
        const single = translate(CATALOG_TYPES[member.typeId ?? ""] ?? "any", types);
        const type = member.container === "array" ? `Array<${single}>` : member.container === "map" ? `Map<any, ${single}>` : single;
        lines.push(`  ${member.readOnly ? "readonly " : ""}${member.name}: ${type};`);
      } else {
        const method = engineMemberMethod(member, types)!;
        lines.push(`  ${member.name}(${method.params.join(", ")}): ${method.returns};`);
      }
    }
    lines.push("}");
  }
  return `${lines.join("\n")}\n`;
}
