/**
 * A project class's name as a value in Code: `Engine.Actor.spawnActor(Minion)`. Each name a Code module reads but
 * never declares, and that names exactly one project class (a Code class by the name its source declares, a graph
 * Class by its class id), is bound at the start of the module's `__define` to the value a class pin holds for that
 * class: its class id, as `Engine.Assets.loadAsset<Class>` returns it. Lines never move. An ambiguous name, a name the
 * source declares anywhere, the class's Parent (`extends Minion` binds `Minion` to the class itself) and JavaScript's
 * own globals are left alone. The value is a class id, not a JavaScript class, so `instanceof` on it is a warning.
 */
import type { CodeCompileResult } from "./code-compile";
import type { CodeApiParse } from "./code-api-compile";
import type { CodeSourceDiagnostic } from "./code-source";

/** JavaScript's standard globals and the Code API's names, which a class value never replaces. */
const RESERVED_GLOBALS = new Set([
  "Object", "Function", "Array", "Number", "Boolean", "String", "Symbol", "BigInt", "Math", "JSON", "Date", "RegExp",
  "Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "AggregateError",
  "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "FinalizationRegistry", "Promise", "Proxy", "Reflect", "Intl", "Atomics",
  "ArrayBuffer", "SharedArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array",
  "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
  "globalThis", "Infinity", "NaN", "undefined", "console", "Engine",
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
function namesOf(program: AstNode): { declared: Set<string>; read: Set<string>; instanceofs: Array<{ name: string; line: number; column: number }> } {
  const declared = new Set<string>();
  const read = new Set<string>();
  const instanceofs: Array<{ name: string; line: number; column: number }> = [];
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
  return { declared, read, instanceofs };
}

/**
 * The class values a project offers Code: each Code class by its declared name and each graph Class by its class id,
 * a name two classes share left out.
 */
export function codeClassValues(codeClasses: ReadonlyMap<string, ReadonlyArray<{ classId: string }>>, graphClasses: Iterable<string>): Map<string, string> {
  const found = new Map<string, string[]>();
  const add = (name: string, classId: string) => found.set(name, [...new Set([...found.get(name) ?? [], classId])]);
  for (const [name, entries] of codeClasses) for (const entry of entries) add(name, entry.classId);
  for (const classId of graphClasses) add(classId, classId);
  return new Map([...found].flatMap(([name, ids]) => ids.length === 1 && /^[A-Za-z_$][\w$]*$/.test(name) ? [[name, ids[0]!] as const] : []));
}

/** `result` with the class names its module reads bound to their class values (`codeClassValues`). */
export function applyCodeClassValues(
  result: CodeCompileResult,
  stripped: string,
  extendsName: string,
  parse: CodeApiParse,
  classValues: ReadonlyMap<string, string>,
): CodeCompileResult {
  const entry = result.entry;
  if (!entry || classValues.size === 0) return result;
  const { declared, read, instanceofs } = namesOf(parse(stripped) as AstNode);
  const bound = [...read].filter((name) =>
    classValues.has(name) && !declared.has(name) && name !== extendsName && !RESERVED_GLOBALS.has(name)).sort();
  const warnings: CodeSourceDiagnostic[] = instanceofs.filter((use) => bound.includes(use.name)).map((use) => ({
    code: "code.class_instanceof",
    severity: "warning",
    message: `${use.name} is a class value (its class id), not a JavaScript class: instanceof always throws. Use Engine.Casting.castToObject(value, ${use.name}).`,
    line: use.line,
    column: use.column,
    length: use.name.length,
  }));
  if (bound.length === 0) return warnings.length > 0 ? { ...result, diagnostics: [...result.diagnostics, ...warnings] } : result;
  const lines = entry.source.split("\n");
  const define = lines.findIndex((line) => line.startsWith("export function __define("));
  if (define < 0) throw new Error("A Code module has its __define line.");
  // On `__define`'s own line, so no authored line moves.
  lines[define] += ` ${bound.map((name) => `const ${name} = ${JSON.stringify(classValues.get(name))};`).join(" ")}`;
  return { ...result, diagnostics: [...result.diagnostics, ...warnings], entry: { ...entry, source: lines.join("\n") } };
}
