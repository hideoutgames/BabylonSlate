/**
 * TypeScript declarations of the node API for Code's IDE types: `Engine` with every namespace and
 * function, the engine additions to `Math`, and one branded type per asset type (`Texture`, `Audio`,
 * …, and `Class` for Class and Code assets), so `Engine.Assets.loadAsset<Texture>(…)` is typed and
 * its result is accepted where a node function takes a Texture. Generated from the API, so it never
 * drifts; nothing reads it at runtime.
 */
import { INPUT_KEYS } from "@haptic/core";
import { CODE_ENGINE_CLASSES, codeReferenceBasesOf } from "@haptic/object-model";
import { nodeApiParamsWithout, pinFieldName, type NodeApi, type NodeApiFunction } from "@haptic/scripting";
import { CODE_API_CLASS_MEMBER_GENERICS } from "./code-api-class-generics";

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
  TimerHandle: "TimerHandle",
  void: "void",
  any: "any",
  T: "T",
};

/**
 * Translates a signature type (`Asset<Texture>[]`, `Map<String, Float>`, `{ hit: Bool }`) to TypeScript. What code
 * passes (`passed`) for a class is a class pin's value or a class by its name; what it gets is the pin's value.
 */
function translate(type: string, assetTypes: ReadonlySet<string>, passed = false): string {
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
    // An Event is a function code passes, run later with the event's values.
    if (name === "Event") {
      const inputs: string[] = [];
      if (peek().startsWith("<")) {
        expect("<");
        inputs.push(union());
        while (peek().startsWith(",")) {
          expect(",");
          inputs.push(union());
        }
        expect(">");
      }
      return `((${inputs.map((input, index) => `value${index}: ${input}`).join(", ")}) => unknown)`;
    }
    if ((name === "Asset" || name === "Class") && peek().startsWith("<")) {
      // An asset pin's type names its asset type: that type's branded value, or any asset.
      expect("<");
      const of = word();
      expect(">");
      return name === "Class" ? passed ? "HapticClassValue" : "Class" : types(of);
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

/** The parameters as declared: `?` where a call can leave one out, `| undefined` where it passes `undefined` for the default. */
function parameterDeclarations(params: NodeApiFunction["params"], assetTypes: ReadonlySet<string>): string[] {
  return params.map((param) => {
    const type = translate(param.type, assetTypes, true);
    if (param.optional) return `${param.name}?: ${type}`;
    return param.undefinedForDefault ? `${param.name}: ${type} | undefined` : `${param.name}: ${type}`;
  });
}

/**
 * The function's declarations: one, or one per form of a function whose operand types vary (`overloads`), so
 * `Engine.Math.add(1, 2)` is a number and `add(vector, 2)` that vector's type.
 */
function signatures(fn: NodeApiFunction, assetTypes: ReadonlySet<string>): string[] {
  if (fn.declaration) return [fn.declaration];
  const forms = fn.overloads ?? [{ params: fn.params.map((param) => param.type), returns: fn.returns }];
  return forms.map((form) => {
    const params = fn.params.map((param, index) => ({ ...param, type: form.params[index] ?? param.type }));
    const generic = form.returns === "T" ? "<T = unknown>" : "";
    const result = translate(form.returns, assetTypes);
    return `${fn.name}${generic}(${parameterDeclarations(params, assetTypes).join(", ")}): ${fn.async ? `Promise<${result}>` : result};`;
  });
}

/** What a function's node page says (`DocsNodeEntry`): its summary and its pins' descriptions, keyed `in:<Pin>`. */
export interface EngineFunctionDocs {
  summary: string;
  pins: Readonly<Record<string, string>>;
}

/**
 * A function's JSDoc lines: its node page's summary (else a hand-written function's description, else its title), then
 * an `@param` for each parameter whose input pin the page describes.
 */
function jsDoc(fn: NodeApiFunction, docs: EngineFunctionDocs | undefined, indent: string): string[] {
  const text = (value: string) => value.replace(/\*\//g, "* /").replace(/\s*\n\s*/g, " ");
  const params = fn.params.flatMap((param) => {
    const described = Object.entries(docs?.pins ?? {}).find(([key]) => key.startsWith("in:") && pinFieldName(key.slice(3)) === param.name);
    return described ? [`@param ${param.name} ${text(described[1])}`] : [];
  });
  const summary = text(docs?.summary || fn.description || fn.title);
  if (params.length === 0) return [`${indent}/** ${summary} */`];
  return [`${indent}/**`, ...[summary, ...params].map((line) => `${indent} * ${line}`), `${indent} */`];
}

/** The types of `Engine.Input`'s hand-written functions (`node-api-input.ts`). */
const INPUT_DECLARATIONS = [
  "/** A key, mouse button, gamepad button, trigger or stick direction, as the Key pins name it. */",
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
 * additions into the global `Math`, and declare the asset types. `mathFunctions` are those `Math` gains; `docs` gives
 * each function's node page, which its JSDoc is written from.
 */
export function engineApiDeclarations(
  api: NodeApi,
  mathFunctions: ReadonlyMap<string, NodeApiFunction>,
  assetTypes: readonly string[],
  docs?: (fn: NodeApiFunction) => EngineFunctionDocs | undefined,
): string {
  const types = new Set([...assetTypes, "Class"]);
  const lines = [
    "/** The engine's values: vectors are plain objects. */",
    "interface HapticVector2 { x: number; y: number }",
    "interface HapticVector3 { x: number; y: number; z: number }",
    "interface HapticVector4 { x: number; y: number; z: number; w: number }",
    "interface HapticRotator { pitch: number; yaw: number; roll: number }",
    "/** A timer Engine.Timers.setTimerByEvent set, which the other Engine.Timers functions take; Id 0 names no timer. */",
    "interface TimerHandle { Id: number }",
    "/** A swatch of a Project Settings color palette, by id. */",
    "interface HapticPaletteColor { paletteId: string; swatchId: string }",
    "/** What Engine.Assets.loadAsset gives for an asset of one type, as asset and class pins take it. */",
    "interface HapticAssetOf<Type extends string> { readonly __hapticAsset: Type }",
    // `Class<Actor>` limits a field to one kind of class in the Inspector.
    // `Scene` and `SceneLayer` also name the objects in the game, whose members merge into the interface.
    ...[...types].sort().map((type) => codeReferenceBasesOf([type]).length > 0
      ? `interface ${type} extends HapticAssetOf<${JSON.stringify(type)}> {}`
      : `type ${type}${type === "Class" ? "<_Of = any>" : ""} = string & HapticAssetOf<${JSON.stringify(type)}>;`),
    `type HapticAnyAsset = ${[...types].sort().filter((type) => type !== "Class").join(" | ")};`,
    "/** What a function that takes a class accepts: a class by its name, or the value of a class pin. */",
    "type HapticClassValue = Class | (abstract new (...args: any) => any);",
    "/** A Script Interface as a value in Code (its name): what Engine.Interfaces takes. */",
    "interface HapticInterface<I> { readonly guid: string; readonly __hapticInterface?: I }",
    ...INPUT_DECLARATIONS,
    "/** The engine's functions, by category: each does what its node does in a graph. */",
    "declare const Engine: {",
  ];
  const namespaces = new Map<string, NodeApiFunction[]>();
  for (const fn of api.functions) namespaces.set(fn.namespace, [...(namespaces.get(fn.namespace) ?? []), fn]);
  for (const [namespace, fns] of namespaces) {
    lines.push(`  readonly ${namespace}: {`);
    for (const fn of fns) {
      for (const line of signatures(fn, types)) lines.push(...jsDoc(fn, docs?.(fn), "    "), `    ${line}`);
    }
    lines.push("  };");
  }
  lines.push("};", "/** The engine's math functions, beside JavaScript's own. */", "interface Math {");
  for (const [name, fn] of mathFunctions) {
    for (const line of signatures({ ...fn, name }, types)) lines.push(...jsDoc(fn, docs?.(fn), "  "), `  ${line}`);
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** A member an engine class's objects have, as `engineMemberDeclarations` writes it. */
export interface EngineMemberDeclaration {
  name: string;
  kind: "method" | "property";
  async: boolean;
  readOnly?: boolean;
  /** A node function member: the function, its Self parameter is left out. */
  fn?: NodeApiFunction;
  /** A catalog variable's type, and a catalog function's parameters and result, as signatures write them. */
  type?: string;
  signature?: Pick<NodeApiFunction, "returns"> & { params: readonly NodeApiFunction["params"][number][] };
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
 * The declaration of method member `member` (a node function's without its Self parameter, a catalog function's), from the same text `haptic.d.ts` declares, so a method written from it overrides it under
 * `noImplicitOverride`. Undefined for a property, and for a hand-written or generic function, whose declaration is text.
 */
export function engineMemberMethod(member: Pick<EngineMemberDeclaration, "kind" | "async" | "fn" | "signature">, assetTypes: ReadonlySet<string>): EngineMemberMethod | undefined {
  if (member.kind !== "method") return undefined;
  const fn = member.fn;
  if (fn?.declaration || fn?.returns === "T") return undefined;
  const signature = fn ? { params: fn.selfParam ? nodeApiParamsWithout(fn.params, fn.selfParam.index) : fn.params, returns: fn.returns } : member.signature!;
  const result = translate(signature.returns, assetTypes);
  return {
    params: parameterDeclarations([...signature.params], assetTypes),
    args: signature.params.map((param) => param.name),
    returns: member.async ? `Promise<${result}>` : result,
    async: member.async,
  };
}

/** One engine member's declaration, as a member of an interface or class. */
export function engineMemberLines(member: EngineMemberDeclaration, assetTypes: readonly string[]): string[] {
  const types = new Set([...assetTypes, "Class"]);
  if (member.fn?.declaration && member.fn.selfParam) {
    // A declaration written as text keeps its object parameter: the member's is written apart, else untyped.
    const fn = member.fn;
    return [CODE_API_CLASS_MEMBER_GENERICS[`${fn.namespace}.${fn.name}`] ?? `${fn.name}(...args: any[]): any;`];
  }
  if (member.fn) {
    const fn = member.fn;
    const params = fn.selfParam ? nodeApiParamsWithout(fn.params, fn.selfParam.index) : fn.params;
    return signatures({ ...fn, params }, types);
  }
  if (member.kind === "property") {
    const type = translate(member.type!, types), set = translate(member.type!, types, true);
    // A class variable takes a class by its name, and gives the class pin's value.
    return !member.readOnly && set !== type
      ? [`get ${member.name}(): ${type};`, `set ${member.name}(value: ${set});`]
      : [`${member.readOnly ? "readonly " : ""}${member.name}: ${type};`];
  }
  const method = engineMemberMethod(member, types)!;
  return [`${member.name}(${method.params.join(", ")}): ${method.returns};`];
}

/**
 * One interface per engine base, `<Base>EngineMembers`, declaring the engine members its Code classes have on `this`
 * (`this.getActorLocation()`), and per engine class only references have, by its name in Code, that reference's: the class
 * declarations merge it (`interface Actor extends ActorEngineMembers {}`).
 */
export function engineMemberDeclarations(
  byBase: ReadonlyMap<string, readonly EngineMemberDeclaration[]>,
  assetTypes: readonly string[],
): string {
  const lines: string[] = [];
  for (const [base, members] of byBase) {
    lines.push(`/** What ${codeReferenceBasesOf([CODE_ENGINE_CLASSES.get(base) ?? base]).length > 0 ? `a reference to a ${base} has` : `a Code class of ${base} has on \`this\``} from the engine. */`, `interface ${base}EngineMembers {`);
    lines.push(...members.flatMap((member) => engineMemberLines(member, assetTypes)).map((line) => `  ${line}`), "}");
  }
  return `${lines.join("\n")}\n`;
}
