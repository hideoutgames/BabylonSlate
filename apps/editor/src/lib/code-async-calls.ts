/**
 * `code.async_dropped` (warning, at the call): an `async` method or function started as a statement of its own in a
 * function that is not `async`, so nothing awaits or returns its Promise. The runtime keeps a call's context only while
 * the Promise that call returned is pending (`CodeClassTable.run`), so the started method has no call to resume in
 * after its first wait, and `this.ctx`, `Engine` and other objects' members throw there.
 *
 * Read from the syntax alone, as nothing type checks Code: methods and `async` function fields of the class and its
 * Code ancestors through `this` and `super`, and `async` functions by their own name. Another object's method is not
 * known, so it is never reported. An engine member that waits (a tween) is left out: started without `await` it runs
 * to its end, and no Code of this class follows it. A Promise that is awaited, returned, assigned, passed on or
 * discarded with `void` is deliberate.
 */
import { codeColumnMap } from "./code-compile";
import type { CodeApiParse } from "./code-api-compile";
import { isNode, patternNames, type AstNode } from "./code-ast";
import type { CodeSourceDiagnostic } from "./code-source";

/** Whether each name declared in one scope is an `async` function. */
type Scope = ReadonlyMap<string, boolean>;

interface Place {
  /** Scopes from the innermost out. */
  scopes: readonly Scope[];
  /** Whether the nearest function around it is `async`; null outside every function. */
  async: boolean | null;
  /** The methods `this` and `super` have here; null where `this` is not the class's object. */
  self: { own: ReadonlyMap<string, boolean>; inherited: ReadonlyMap<string, boolean> } | null;
}

const FUNCTIONS: ReadonlySet<string> = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** Whether `node` is a function whose call gives a Promise (an `async` generator's gives an iterator). */
function isAsyncFunction(node: unknown): boolean {
  return isNode(node) && FUNCTIONS.has(node.type) && node.async === true && node.generator !== true;
}

function memberKey(node: AstNode): string | null {
  const key = (node.type === "MemberExpression" ? node.property : node.key) as AstNode;
  if (node.computed) return null;
  if (key.type === "PrivateIdentifier") return `#${String(key.name)}`;
  return key.type === "Identifier" ? String(key.name) : null;
}

/** The names `statements` declare directly. */
function declaredIn(statements: readonly AstNode[]): Scope {
  const names = new Map<string, boolean>();
  for (const statement of statements) {
    const declaration = isNode(statement.declaration) ? statement.declaration : statement;
    if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
      if (isNode(declaration.id)) names.set(String(declaration.id.name), isAsyncFunction(declaration));
    } else if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations as AstNode[]) {
        const bound = new Set<string>();
        patternNames(declarator.id, bound);
        // Only a `const` keeps the function it starts with.
        for (const name of bound) names.set(name, declaration.kind === "const" && (declarator.id as AstNode).type === "Identifier" && isAsyncFunction(declarator.init));
      }
    }
  }
  return names;
}

/** The scope `node` opens around its children, or null. */
function scopeOf(node: AstNode): Scope | null {
  if (node.type === "Program" || node.type === "BlockStatement" || node.type === "StaticBlock") return declaredIn(node.body as AstNode[]);
  if (node.type === "SwitchStatement") return declaredIn((node.cases as AstNode[]).flatMap((entry) => entry.consequent as AstNode[]));
  if (node.type === "ForStatement") return isNode(node.init) ? declaredIn([node.init]) : null;
  if (node.type === "ForInStatement" || node.type === "ForOfStatement") return declaredIn([node.left as AstNode]);
  const patterns = FUNCTIONS.has(node.type) ? node.params as AstNode[] : node.type === "CatchClause" ? [node.param] : null;
  if (!patterns) return null;
  const names = new Set<string>();
  for (const pattern of patterns) patternNames(pattern, names);
  const scope = new Map([...names].map((name) => [name, false]));
  if (node.type === "FunctionExpression" && isNode(node.id) && !names.has(String(node.id.name))) scope.set(String(node.id.name), isAsyncFunction(node));
  return scope;
}

/** The class's instance members by name (private ones as `#name`): whether each is an `async` method or function. */
function instanceMembers(classNode: AstNode): Map<string, boolean> {
  const members = new Map<string, boolean>();
  for (const member of (classNode.body as AstNode).body as AstNode[]) {
    if (member.type !== "MethodDefinition" && member.type !== "PropertyDefinition") continue;
    const name = member.static === true ? null : memberKey(member);
    if (name) members.set(name, (member.type === "PropertyDefinition" || member.kind === "method") && isAsyncFunction(member.value));
  }
  return members;
}

/** The calls whose result the statement `expression` drops. */
function droppedCalls(expression: AstNode): AstNode[] {
  switch (expression.type) {
    case "CallExpression": return [expression];
    case "ChainExpression": return droppedCalls(expression.expression as AstNode);
    case "LogicalExpression": return droppedCalls(expression.right as AstNode);
    case "ConditionalExpression": return [expression.consequent, expression.alternate].flatMap((branch) => droppedCalls(branch as AstNode));
    case "SequenceExpression": return (expression.expressions as AstNode[]).flatMap(droppedCalls);
    default: return [];
  }
}

/** The `async` function `callee` names, as the source writes it (`this.later`), or null. */
function asyncCallee(callee: AstNode, place: Place): string | null {
  if (callee.type === "Identifier") {
    const name = String(callee.name);
    return place.scopes.find((scope) => scope.has(name))?.get(name) ? name : null;
  }
  if (callee.type !== "MemberExpression" || !place.self) return null;
  const name = memberKey(callee);
  const object = (callee.object as AstNode).type;
  if (name === null || (object !== "ThisExpression" && object !== "Super")) return null;
  const { own, inherited } = place.self;
  if (object === "Super") return inherited.get(name) ? `super.${name}` : null;
  return (own.has(name) ? own : inherited).get(name) ? `this.${name}` : null;
}

/**
 * The warnings of a Code source, `stripped` of its types. `inherited` says of each Code ancestor's method whether it is
 * `async`, the nearest ancestor's first. A source that does not parse has its own error.
 */
export function codeDroppedAsyncDiagnostics(
  stripped: string,
  source: string,
  parse: CodeApiParse,
  inherited: ReadonlyMap<string, boolean>,
): CodeSourceDiagnostic[] {
  if (!/\basync\b/.test(stripped) && ![...inherited.values()].includes(true)) return [];
  let program: AstNode;
  try {
    program = parse(stripped) as AstNode;
  } catch {
    return [];
  }
  const exported = (program.body as AstNode[]).find((statement) => statement.type === "ExportDefaultDeclaration")?.declaration;
  const diagnostics: CodeSourceDiagnostic[] = [];
  const strippedLines = stripped.split("\n");
  const sourceLines = source.split("\n");
  const report = (callee: AstNode, name: string) => {
    const { line, column } = callee.loc.start;
    const text = strippedLines[line - 1]!;
    // The strip only removes text, so the call is found at its authored columns.
    const map = codeColumnMap(text, sourceLines[line - 1] ?? text);
    const authored = (at: number) => map[at] ?? at + 1;
    const start = authored(column);
    const end = column + callee.end - callee.start;
    diagnostics.push({
      code: "code.async_dropped",
      severity: "warning",
      message: `${name}() is async and starts without await or return, so engine functions fail in it after its first wait. Await it in an async method, or return it.`,
      line,
      column: start,
      // A callee written over several lines is marked at its start only.
      ...(end <= text.length ? { length: authored(end - 1) + 1 - start } : {}),
    });
  };
  const visit = (node: AstNode, parent: AstNode | null, outer: Place): void => {
    let place = outer;
    const scope = scopeOf(node);
    if (scope) place = { ...place, scopes: [scope, ...place.scopes] };
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      place = { ...place, async: null, self: node === exported ? { own: instanceMembers(node), inherited } : null };
    } else if ((node.type === "MethodDefinition" || node.type === "PropertyDefinition" || node.type === "StaticBlock") && (node.static === true || node.type === "StaticBlock")) {
      place = { ...place, self: null };
    }
    if (FUNCTIONS.has(node.type)) {
      place = { ...place, async: node.async === true };
      // `this` in a function of an object literal is not the class's object.
      if (node.type !== "ArrowFunctionExpression" && parent?.type === "Property") place = { ...place, self: null };
    }
    if (node.type === "ExpressionStatement" && place.async === false) {
      for (const call of droppedCalls(node.expression as AstNode)) {
        const name = asyncCallee(call.callee as AstNode, place);
        if (name) report(call.callee as AstNode, name);
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc") continue;
      for (const entry of Array.isArray(child) ? child : [child]) if (isNode(entry)) visit(entry, node, place);
    }
  };
  visit(program, null, { scopes: [], async: null, self: null });
  return diagnostics;
}
