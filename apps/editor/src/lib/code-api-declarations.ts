/**
 * TypeScript declarations of the node API for Code's IDE types: `Engine` with every namespace and
 * function, the engine additions to `Math`, and one branded type per asset type (`Texture`, `Audio`,
 * …, and `Class` for Class and Code assets), so `Engine.Assets.loadAsset<Texture>(…)` is typed and
 * its result is accepted where a node function takes a Texture. Generated from the API, so it never
 * drifts; nothing reads it at runtime.
 */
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

function signature(fn: NodeApiFunction, assetTypes: ReadonlySet<string>): string {
  if (fn.declaration) return fn.declaration;
  // An optional parameter before a required one (Self Target, then the value) takes `undefined` instead.
  const params = fn.params.map((param, index) => {
    const type = translate(param.type, assetTypes);
    if (!param.optional) return `${param.name}: ${type}`;
    return fn.params.slice(index + 1).every((next) => next.optional) ? `${param.name}?: ${type}` : `${param.name}: ${type} | undefined`;
  }).join(", ");
  const generic = fn.returns === "T" ? "<T = unknown>" : "";
  const result = translate(fn.returns, assetTypes);
  return `${fn.name}${generic}(${params}): ${fn.async ? `Promise<${result}>` : result};`;
}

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
    "/** What Engine.Assets.loadAsset gives for an asset of one type, as asset and class pins take it. */",
    "interface HapticAssetOf<Type extends string> { readonly __hapticAsset: Type }",
    ...[...types].sort().map((type) => `type ${type} = string & HapticAssetOf<${JSON.stringify(type)}>;`),
    `type HapticAnyAsset = ${[...types].sort().filter((type) => type !== "Class").join(" | ")};`,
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
