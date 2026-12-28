/**
 * A project class's, Script Interface's or Function Library's name as a value in Code. Each name a Code module reads
 * but never declares, and that names exactly one of them (a Code class by the name its source declares, a graph Class
 * by its class id, an Interface by its asset name as an identifier), or an engine class, is bound at the start of the module's `__define`:
 * - a class to the value a class pin holds for it, its class id, as `Engine.Assets.loadAsset<Class>` returns it
 *   (`Engine.Actor.spawnActor(Minion)`);
 * - an engine class, by its name in Code (`MovementComponent`, `Slider2DComponent`, `LightActor`), to its class id too
 *   (`Engine.Component.getComponent(actor, MovementComponent)`);
 * - a Function Library (graph or Code; a library is never spawned) to the library: an object whose members are its
 *   functions in camelCase (`MathLib.double(2)`), which the runtime's scope builds (`CodeApiScope.library`);
 * - an Interface to what `Engine.Interfaces` takes (`codeInterfaceValueSource`);
 * - `EventDispatcher`, which every module has, to the scope's (`CodeApiScope.EventDispatcher`).
 * Lines never move. An ambiguous name, a name the source declares anywhere, the class's Parent (`extends Minion` binds
 * `Minion` to the class itself) and JavaScript's own globals are left alone. A class value is a class id, not a
 * JavaScript class, so `instanceof` on it is a warning.
 */
import { isCodeIdentifier } from "@haptic/core";
import { CODE_ENGINE_CLASSES } from "@haptic/object-model";
import type { DefaultSchemas } from "@haptic/scripting";
import type { CodeCompileResult } from "./code-compile";
import { CODE_API_SCOPE, type CodeApiParse } from "./code-api-compile";
import { CODE_EVENT_DISPATCHER, type CodeSourceDiagnostic } from "./code-source";
import { codeInterfaceIdentifier, codeInterfaceValueSource, type CodeInterfaceAsset } from "./code-interfaces";

/** What a name is bound to. */
export type CodeNameValue =
  | { kind: "class"; classId: string }
  /** `functions`: its functions' camelCase names, when known (a saved header's or a compiled source's). */
  | { kind: "library"; classId: string; editorOnly: boolean; functions?: readonly string[] }
  /** `schemas`: the project's types, for the values its functions' outputs read when nothing answers. */
  | { kind: "interface"; iface: CodeInterfaceAsset; schemas?: DefaultSchemas };

/** JavaScript's standard globals and the Code API's names, which a class value never replaces. */
const RESERVED_GLOBALS = new Set([
  "Object", "Function", "Array", "Number", "Boolean", "String", "Symbol", "BigInt", "Math", "JSON", "Date", "RegExp",
  "Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "AggregateError",
  "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "FinalizationRegistry", "Promise", "Proxy", "Reflect", "Intl", "Atomics",
  "ArrayBuffer", "SharedArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array",
  "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
  "globalThis", "Infinity", "NaN", "undefined", "console", "Engine", "EventDispatcher",
]);

type AstNode = { type: string; start: number; end: number; loc: { start: { line: number; column: number } } } & Record<string, unknown>;

function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as { type?: unknown }).type === "string";
}

/** Names a binding pattern declares (`const { a, b: [c] } = …`). */
function patternNames(pattern: unknown, into: Set<string>): void {
  if (!isNode(pattern)) return;
  if (pattern.type === "Identifier") into.add(String(pattern.name));
  else if (pattern.type === "ObjectPattern") for (const property of pattern.properties as AstNode[]) patternNames(property.type === "RestElement" ? property.argument : property.value, into);
  else if (pattern.type === "ArrayPattern") for (const element of pattern.elements as unknown[]) patternNames(element, into);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, into);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, into);
}

/** Whether an Identifier at `key` of `parent` reads a binding (rather than naming a property, key or label). */
function isReference(parent: AstNode | null, key: string): boolean {
  if (!parent) return true;
  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) return false;
  if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") && key === "key" && !parent.computed) {
    return parent.type === "Property" && parent.shorthand === true;
  }
  if ((parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") && key === "label") return false;
  return true;
}

/** Every name the module declares, in any scope, and every name it reads, with where `instanceof` reads one. */
type MemberRead = { object: string; property: string; line: number; column: number };

function namesOf(program: AstNode): { declared: Set<string>; read: Set<string>; instanceofs: Array<{ name: string; line: number; column: number }>; members: MemberRead[] } {
  const declared = new Set<string>();
  const read = new Set<string>();
  const instanceofs: Array<{ name: string; line: number; column: number }> = [];
  const members: MemberRead[] = [];
  const visit = (node: AstNode, parent: AstNode | null, key: string): void => {
    switch (node.type) {
      case "VariableDeclarator": patternNames(node.id, declared); break;
      case "FunctionDeclaration": case "FunctionExpression": case "ArrowFunctionExpression":
        patternNames(node.id, declared);
        for (const param of node.params as unknown[]) patternNames(param, declared);
        break;
      case "ClassDeclaration": case "ClassExpression": patternNames(node.id, declared); break;
      case "CatchClause": patternNames(node.param, declared); break;
      case "BinaryExpression":
        if (node.operator === "instanceof" && isNode(node.right) && node.right.type === "Identifier") {
          instanceofs.push({ name: String(node.right.name), line: node.right.loc.start.line, column: node.right.loc.start.column + 1 });
        }
        break;
      case "Identifier":
        if (isReference(parent, key)) read.add(String(node.name));
        break;
      case "MemberExpression":
        if (!node.computed && isNode(node.object) && node.object.type === "Identifier" && isNode(node.property) && node.property.type === "Identifier") {
          members.push({ object: String(node.object.name), property: String(node.property.name), line: node.property.loc.start.line, column: node.property.loc.start.column + 1 });
        }
        break;
    }
    for (const [childKey, child] of Object.entries(node)) {
      if (childKey === "loc") continue;
      if (Array.isArray(child)) {
        for (const entry of child) if (isNode(entry)) visit(entry, node, childKey);
      } else if (isNode(child)) {
        visit(child, node, childKey);
      }
    }
  };
  visit(program, null, "");
  return { declared, read, instanceofs, members };
}

/**
 * The values a project offers Code: each Code class by its declared name, each graph Class by its class id (a Function
 * Library among them is its library, `libraryOf`), and each Interface by its name; a name two of them share left out.
 * With them the engine classes (`CODE_ENGINE_CLASSES`), whose names no project class or Interface takes from Code.
 */
export function codeClassValues(
  codeClasses: ReadonlyMap<string, ReadonlyArray<{ classId: string }>>,
  graphClasses: Iterable<string>,
  extras: {
    interfaces?: readonly CodeInterfaceAsset[];
    typeSchemas?: DefaultSchemas;
    /** Whether a class is a Function Library, and an Editor Function Library; null for any other class. */
    libraryOf?: (classId: string) => "game" | "editor" | null;
    /** A library's functions by camelCase name, its parents' included, when known. */
    libraryFunctions?: (classId: string) => readonly string[] | undefined;
  } = {},
): Map<string, CodeNameValue> {
  const found = new Map<string, CodeNameValue[]>();
  const key = (value: CodeNameValue) => value.kind === "interface" ? `i:${value.iface.guid}` : `c:${value.classId}`;
  const add = (name: string, value: CodeNameValue) => {
    const list = found.get(name) ?? [];
    if (!list.some((entry) => key(entry) === key(value))) list.push(value);
    found.set(name, list);
  };
  const classValue = (classId: string): CodeNameValue => {
    const library = extras.libraryOf?.(classId) ?? null;
    if (!library) return { kind: "class", classId };
    const functions = extras.libraryFunctions?.(classId);
    return { kind: "library", classId, editorOnly: library === "editor", ...(functions ? { functions } : {}) };
  };
  for (const [name, entries] of codeClasses) for (const entry of entries) add(name, classValue(entry.classId));
  for (const classId of graphClasses) add(classId, classValue(classId));
  for (const iface of extras.interfaces ?? []) add(codeInterfaceIdentifier(iface.name), { kind: "interface", iface, ...(extras.typeSchemas ? { schemas: extras.typeSchemas } : {}) });
  return new Map([
    ...[...found].flatMap(([name, values]) => values.length === 1 && isCodeIdentifier(name) ? [[name, values[0]!] as const] : []),
    ...[...CODE_ENGINE_CLASSES].map(([name, classId]) => [name, { kind: "class", classId }] as const),
  ]);
}

/** The JavaScript a bound name's value is, on the module's `__define` line. */
function valueSource(value: CodeNameValue): string {
  if (value.kind === "class") return JSON.stringify(value.classId);
  if (value.kind === "library") return `${CODE_API_SCOPE}.library(${JSON.stringify(value.classId)})`;
  return codeInterfaceValueSource(value.iface, value.schemas);
}

/**
 * `result` with the names its module reads bound to their values (`codeClassValues`). `editorCode` says whether the
 * class may call an Editor Function Library (an Editor Utility Object or Editor Function Library itself): elsewhere
 * naming one is an error, as its functions are offered only to editor graphs.
 */
export function applyCodeClassValues(
  result: CodeCompileResult,
  stripped: string,
  extendsName: string,
  parse: CodeApiParse,
  classValues: ReadonlyMap<string, CodeNameValue>,
  editorCode = false,
): CodeCompileResult {
  const entry = result.entry;
  if (!entry || (classValues.size === 0 && !stripped.includes(CODE_EVENT_DISPATCHER))) return result;
  const { declared, read, instanceofs, members } = namesOf(parse(stripped) as AstNode);
  // `new EventDispatcher<[…]>()` in a field: the scope's placeholder, which the runtime replaces with the object's dispatcher.
  const dispatcherValue = read.has(CODE_EVENT_DISPATCHER) && !declared.has(CODE_EVENT_DISPATCHER);
  const bound = [...read].filter((name) =>
    classValues.has(name) && !declared.has(name) && name !== extendsName && !RESERVED_GLOBALS.has(name)).sort();
  const warnings: CodeSourceDiagnostic[] = instanceofs.filter((use) => bound.includes(use.name) && classValues.get(use.name)!.kind === "class").map((use) => ({
    code: "code.class_instanceof",
    severity: "warning",
    message: `${use.name} is a class value (its class id), not a JavaScript class: instanceof always throws. Use Engine.Casting.castToObject(value, ${use.name}).`,
    line: use.line,
    column: use.column,
    length: use.name.length,
  }));
  // A library function that is not there reads as undefined, as a member another object does not have; calling it throws.
  for (const use of members) {
    const value = bound.includes(use.object) ? classValues.get(use.object)! : null;
    if (value?.kind !== "library" || !value.functions || value.functions.includes(use.property)) continue;
    warnings.push({
      code: "code.library_function",
      severity: "warning",
      message: `${use.object} has no function ${use.property}. Call a function it has, or check its spelling.`,
      line: use.line,
      column: use.column,
      length: use.property.length,
    });
  }
  const editorLibraries = editorCode ? [] : bound.filter((name) => {
    const value = classValues.get(name)!;
    return value.kind === "library" && value.editorOnly;
  });
  if (editorLibraries.length > 0) {
    const errors = editorLibraries.map((name): CodeSourceDiagnostic => ({
      code: "code.editor_library",
      message: `${name} is an Editor Function Library: only Editor Utility Objects and Editor Function Libraries call it.`,
      ...firstUse(stripped, name),
    }));
    return { entry: null, diagnostics: [...result.diagnostics, ...warnings, ...errors] };
  }
  if (bound.length === 0 && !dispatcherValue) return warnings.length > 0 ? { ...result, diagnostics: [...result.diagnostics, ...warnings] } : result;
  const lines = entry.source.split("\n");
  const define = lines.findIndex((line) => line.startsWith("export function __define("));
  if (define < 0) throw new Error("A Code module has its __define line.");
  // A library is the scope's: `__define` takes it as its second parameter, which a module without the node API lacks.
  if ((dispatcherValue || bound.some((name) => classValues.get(name)!.kind === "library")) && !lines[define]!.includes(CODE_API_SCOPE)) {
    lines[define] = lines[define]!.replace(/^export function __define\(([^)]*)\)/, `export function __define($1, ${CODE_API_SCOPE})`);
  }
  // On `__define`'s own line, so no authored line moves.
  lines[define] += ` ${[
    ...dispatcherValue ? [`const ${CODE_EVENT_DISPATCHER} = ${CODE_API_SCOPE}.${CODE_EVENT_DISPATCHER};`] : [],
    ...bound.map((name) => `const ${name} = ${valueSource(classValues.get(name)!)};`),
  ].join(" ")}`;
  return { ...result, diagnostics: [...result.diagnostics, ...warnings], entry: { ...entry, source: lines.join("\n") } };
}

/** Where `name` is first written as a whole word in `stripped` (its lines are the authored source's). */
function firstUse(stripped: string, name: string): { line: number; column: number; length: number } {
  const lines = stripped.split("\n");
  const pattern = new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, "\\$")}(?![\\w$])`);
  for (let index = 0; index < lines.length; index++) {
    const match = pattern.exec(lines[index]!);
    if (match) return { line: index + 1, column: match.index + 1, length: name.length };
  }
  return { line: 1, column: 1, length: name.length };
}
