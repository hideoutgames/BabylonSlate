/**
 * What a Code source says of its references to engine objects: which engine class an expression holds an object of, as
 * far as the source alone tells, and the members it names on components. Read from the stripped code's syntax tree, with
 * the annotations the strip removed read back from the authored lines. An expression holds an object of a class when it is
 * - a call that takes an engine class by name and gives objects of it (`Engine.Component.getComponent(actor,
 *   MovementComponent)`, `this.addComponent(…)`, `Engine.Casting.castToObject(…)`), awaited or not;
 * - a variable, parameter or field of this class annotated with one (a `declare` field too), or holding such a call's
 *   result;
 * - an element of an array of them (`all[0]`, `for (const text of all)`).
 * Anything else is unknown, and nothing is said of it: the runtime then reports what a wrong name did
 * (`runtime.lostWrite`). Completion after a reference (`codeEngineClassAt`) and the Code tab's problems
 * (`codeComponentUse`) read the same inference.
 */
import { ENGINE_DEFAULT_ACTOR_CLASS_IDS } from "@haptic/core";
import {
  CODE_COMPONENT_CLASSES, CODE_ENGINE_CLASSES, codeEngineClassName, ENGINE_CLASS_SCRIPT_APIS, engineScriptApiFor, isComponentMemberName, isEngineObjectMemberName,
} from "@haptic/object-model";
import type { NodeApiFunction } from "@haptic/scripting";
import { codeNodeApi } from "./code-api";
import { CODE_API_CLASS_GENERICS } from "./code-api-class-generics";
import type { CodeApiParse } from "./code-api-compile";
import { isNode, patternNames, type AstNode } from "./code-ast";
import { codeObjectMembersOf } from "./code-api-members";
import { engineClassDisplayName } from "./code-members";
import type { CodeSourceDiagnostic } from "./code-source";
import { codeAnnotationValueType } from "./code-types";

/** A reference to an object of engine class `classId`, or an array of them. */
interface EngineObjectType {
  classId: string;
  array: boolean;
}

/** A name's binding in one scope: what it holds, or null when the source does not say. */
type Binding = { type: EngineObjectType | null; annotated: boolean; init: AstNode | null; iterated: boolean; resolving: boolean };
type Scope = { names: Map<string, Binding>; parent: Scope | null };

const isFunction = (node: AstNode) => node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";

const nameOf = (node: unknown): string | null => isNode(node) && node.type === "Identifier" ? String(node.name) : null;

/** The class parameters of an engine function: where each is. */
function classParameters(fn: Pick<NodeApiFunction, "params">): number[] {
  return fn.params.flatMap((param, index) => /^Class\b/.test(param.type) ? [index] : []);
}

let classFunctions: { byCall: Map<string, NodeApiFunction>; byMember: Map<string, NodeApiFunction> } | null = null;

/** The engine functions that take a class, by `Namespace.name` and, those that are members of an object too, by name. */
function functionsTakingClass() {
  if (classFunctions) return classFunctions;
  const taking = codeNodeApi().functions.filter((fn) => classParameters(fn).length > 0);
  return classFunctions = {
    byCall: new Map(taking.map((fn) => [`${fn.namespace}.${fn.name}`, fn])),
    byMember: new Map(taking.filter((fn) => fn.selfParam).map((fn) => [fn.name, fn])),
  };
}

/** The engine function a call runs and the arguments of its listed parameters (a member's object left out: undefined). */
function engineCall(call: AstNode): { fn: NodeApiFunction; args: Array<AstNode | undefined> } | null {
  const callee = call.callee;
  if (!isNode(callee) || callee.type !== "MemberExpression" || callee.computed) return null;
  const name = nameOf(callee.property), object = callee.object;
  if (!name || !isNode(object)) return null;
  const args = call.arguments as AstNode[];
  if (object.type === "MemberExpression" && !object.computed && nameOf(object.object) === "Engine") {
    const fn = functionsTakingClass().byCall.get(`${nameOf(object.property)}.${name}`);
    return fn ? { fn, args } : null;
  }
  // `ctx` is the untyped script API: its functions of the same names take the object, and a class as text.
  if (object.type === "MemberExpression" && nameOf(object.property) === "ctx") return null;
  const fn = functionsTakingClass().byMember.get(name);
  if (!fn) return null;
  const bound: Array<AstNode | undefined> = [...args];
  bound.splice(fn.selfParam!.index, 0, undefined);
  return { fn, args: bound };
}

/** The engine class an annotation names (`MovementComponent | null`, `Text2DComponent[]`), or null. */
function annotationType(annotation: string): EngineObjectType | null {
  const type = codeAnnotationValueType(annotation);
  if (type.typeId !== "object" || !type.typeClassId || type.container === "map") return null;
  return codeObjectMembersOf(type.typeClassId).length > 0 ? { classId: type.typeClassId, array: type.container === "array" } : null;
}

/** The annotation written after `name` on an authored line, for its `nth` declaration there: the text up to its end. */
function annotationAfter(line: string, name: string, nth: number): string | null {
  const pattern = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}\\s*[?!]?\\s*:\\s*`, "g");
  for (let index = 0; index <= nth; index++) if (!pattern.test(line)) return null;
  let depth = 0, end = pattern.lastIndex;
  for (; end < line.length; end++) {
    const char = line[end]!;
    if ("<([{".includes(char)) depth++;
    else if (">)]}".includes(char) && --depth < 0) break;
    else if (depth === 0 && ",;=".includes(char)) break;
  }
  return line.slice(pattern.lastIndex, end).trim() || null;
}

interface ObjectSource {
  /** Calls `each` for every node with the reader of what an expression holds where it is. */
  visit(each: (node: AstNode, parent: AstNode | null, key: string, typeOf: (node: unknown) => EngineObjectType | null) => void): void;
}

/** The inference over one source: `stripped` parsed as `program`, `authored` the source before the strip. */
function objectSource(program: AstNode, authored: string): ObjectSource {
  const lines = authored.split("\n");
  const declaredAt = new Map<string, number>();
  const annotationOf = (identifier: AstNode): string | null => {
    const name = String(identifier.name), line = identifier.loc.start.line;
    const nth = declaredAt.get(`${line}:${name}`) ?? 0;
    declaredAt.set(`${line}:${name}`, nth + 1);
    return annotationAfter(lines[line - 1] ?? "", name, nth);
  };
  const scopes = new Map<AstNode, Scope>();
  const fields = new Map<string, Binding>();
  const reassigned = new Set<Binding>();
  const lookup = (scope: Scope | null, name: string): Binding | null => {
    for (let at = scope; at; at = at.parent) {
      const found = at.names.get(name);
      if (found) return found;
    }
    return null;
  };
  const bind = (scope: Scope, target: AstNode, init: AstNode | null, iterated = false) => {
    const identifier = target.type === "AssignmentPattern" ? target.left as AstNode : target;
    if (identifier.type !== "Identifier") {
      const names = new Set<string>();
      patternNames(identifier, names);
      for (const name of names) scope.names.set(name, { type: null, annotated: true, init: null, iterated: false, resolving: false });
      return;
    }
    const annotation = annotationOf(identifier);
    scope.names.set(String(identifier.name), {
      type: annotation ? annotationType(annotation) : null, annotated: annotation !== null, init, iterated, resolving: false,
    });
  };
  // Declarations first, so a use before its declaration (a field below its method) is known too.
  const declare = (node: AstNode, scope: Scope): void => {
    let inner = scope;
    if (isFunction(node)) {
      inner = { names: new Map(), parent: scope };
      for (const param of node.params as AstNode[]) bind(inner, param, null);
    } else if (node.type === "BlockStatement" || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "SwitchStatement") {
      inner = { names: new Map(), parent: scope };
    } else if (node.type === "CatchClause") {
      inner = { names: new Map(), parent: scope };
      if (isNode(node.param)) bind(inner, node.param, null);
    }
    if (inner !== scope) scopes.set(node, inner);
    if (node.type === "ForOfStatement" && isNode(node.left) && node.left.type === "VariableDeclaration") {
      bind(inner, (node.left.declarations as AstNode[])[0]!.id as AstNode, node.right as AstNode, true);
    } else if (node.type === "VariableDeclarator" && !inner.names.has(nameOf(node.id) ?? "")) {
      bind(inner, node.id as AstNode, isNode(node.init) ? node.init : null);
    } else if ((node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") && isNode(node.id)) {
      scope.names.set(String(node.id.name), { type: null, annotated: true, init: null, iterated: false, resolving: false });
    } else if (node.type === "PropertyDefinition" && !node.static && !node.computed && isNode(node.key) && node.key.type === "Identifier") {
      const annotation = annotationOf(node.key);
      fields.set(String(node.key.name), {
        type: annotation ? annotationType(annotation) : null, annotated: annotation !== null, init: isNode(node.value) ? node.value : null, iterated: false, resolving: false,
      });
    }
    each(node, (child) => declare(child, inner));
  };
  const each = (node: AstNode, run: (child: AstNode, key: string) => void) => {
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc") continue;
      if (Array.isArray(child)) for (const entry of child) { if (isNode(entry)) run(entry, key); }
      else if (isNode(child)) run(child, key);
    }
  };
  // A component its graph child classes have (`declare readonly play: Button2DComponent;`), which the strip removes.
  for (const match of authored.matchAll(/^[ \t]*(?:(?:public|protected)\s+)?declare\s+(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*:\s*([^;=\n]+)/gm)) {
    fields.set(match[1]!, { type: annotationType(match[2]!.trim()), annotated: true, init: null, iterated: false, resolving: false });
  }
  const root: Scope = { names: new Map(), parent: null };
  declare(program, root);
  const bindingOf = (node: unknown, scope: Scope): Binding | null => {
    if (!isNode(node)) return null;
    if (node.type === "Identifier") return lookup(scope, String(node.name));
    if (node.type === "MemberExpression" && !node.computed && isNode(node.object) && node.object.type === "ThisExpression") return fields.get(nameOf(node.property) ?? "") ?? null;
    return null;
  };
  // A name set again without an annotation may hold anything.
  const assignments = (node: AstNode, scope: Scope): void => {
    const inner = scopes.get(node) ?? scope;
    if (node.type === "AssignmentExpression") {
      const binding = bindingOf(node.left, inner);
      if (binding) reassigned.add(binding);
    }
    each(node, (child) => assignments(child, inner));
  };
  assignments(program, root);
  const bindingType = (binding: Binding, scope: Scope): EngineObjectType | null => {
    if (binding.annotated) return binding.type;
    if (!binding.init || binding.resolving || reassigned.has(binding)) return null;
    binding.resolving = true;
    const held = typeOf(binding.init, scope);
    binding.resolving = false;
    return !binding.iterated ? held : held?.array ? { classId: held.classId, array: false } : null;
  };
  const typeOf = (node: unknown, scope: Scope): EngineObjectType | null => {
    if (!isNode(node)) return null;
    switch (node.type) {
      case "ChainExpression": return typeOf(node.expression, scope);
      case "AwaitExpression": return typeOf(node.argument, scope);
      case "LogicalExpression": return node.operator === "&&" ? typeOf(node.right, scope) : typeOf(node.left, scope);
      case "ConditionalExpression": {
        const first = typeOf(node.consequent, scope), second = typeOf(node.alternate, scope);
        return first && second && first.classId === second.classId && first.array === second.array ? first : null;
      }
      case "CallExpression": {
        const call = engineCall(node);
        if (!call || !(`${call.fn.namespace}.${call.fn.name}` in CODE_API_CLASS_GENERICS)) return null;
        // The class whose objects it gives is its one class parameter.
        const name = nameOf(call.args[classParameters(call.fn)[0]!]);
        const classId = name && !lookup(scope, name) ? CODE_ENGINE_CLASSES.get(name) : undefined;
        return classId ? { classId, array: call.fn.returns.endsWith("[]") } : null;
      }
      case "MemberExpression":
        if (node.computed) {
          const held = typeOf(node.object, scope);
          return held?.array ? { classId: held.classId, array: false } : null;
        }
    }
    const binding = bindingOf(node, scope);
    return binding ? bindingType(binding, scope) : null;
  };
  return {
    visit(run) {
      const walk = (node: AstNode, parent: AstNode | null, key: string, scope: Scope): void => {
        const inner = scopes.get(node) ?? scope;
        run(node, parent, key, (target) => typeOf(target, inner));
        each(node, (child, childKey) => walk(child, node, childKey, inner));
      };
      walk(program, null, "", root);
    },
  };
}

/** An engine class as messages name it: `Movement`, `2D Slider`, `Light Actor`. */
function classTitle(classId: string): string {
  return engineClassDisplayName(classId.replace(/Component$/, "")).replace(/^2 ?D(?=[A-Z])/, "2D ");
}

/** The default actors (Light Actor, 2D Text Actor), which a graph Class can extend and add members to. */
const DEFAULT_ACTORS: ReadonlySet<string> = new Set(ENGINE_DEFAULT_ACTOR_CLASS_IDS);

/**
 * The members of a component or default actor of class `classId` by name; null for an object whose members the source
 * cannot tell: one of the classes projects build on (an Actor, a Scene Layer Actor, an Actor Component), and a Code
 * Component, which has its Code class's members too.
 */
function knownMembers(classId: string) {
  if (classId === "CodeComponent" || classId === "ActorComponent") return null;
  if (!DEFAULT_ACTORS.has(classId) && !CODE_COMPONENT_CLASSES.has(codeEngineClassName(classId))) return null;
  return new Map(codeObjectMembersOf(classId).map((member) => [member.name, member]));
}

/** What a compile adds to a class's entry and reports of its use of components. */
export interface CodeComponentUse {
  /** The property names it assigns on objects other than `this` (`ScriptBundleEntry.code.assigned`), sorted. */
  assigned: string[];
  diagnostics: CodeSourceDiagnostic[];
}

/**
 * The problems of a source's component references:
 * - `code.class_text` (error): a class with a name in Code passed as text (`getComponent(actor, "MovementComponent")`).
 * - `code.component_member` (warning): a member the component does not have, read, called or written, or one a default
 *   actor does not have, written (its child Classes may have others).
 * - `code.component_read_only` (warning): an assignment to a read-only variable or a function, which throws.
 * - `code.component_function` (warning): `ctx.callComponentFunction` with a name no engine class has a function of.
 * `className` gives a project class's name in Code by its class id.
 */
export function codeComponentUse(
  stripped: string,
  authored: string,
  parse: CodeApiParse,
  className: (classId: string) => string | undefined = () => undefined,
): CodeComponentUse {
  const assigned = new Set<string>();
  const diagnostics: CodeSourceDiagnostic[] = [];
  const report = (code: string, message: string, at: AstNode, severity?: "warning") => {
    const length = at.end - at.start;
    diagnostics.push({ code, message, line: at.loc.start.line, column: at.loc.start.column + 1, length, ...(severity ? { severity } : {}) });
  };
  const program = parse(stripped) as AstNode;
  objectSource(program, authored).visit((node, parent, key, typeOf) => {
    if (node.type === "CallExpression") {
      classTextProblem(node, className, report);
      componentFunctionProblem(node, typeOf, report);
    }
    if (node.type !== "MemberExpression" || node.computed || !isNode(node.object) || !isNode(node.property) || node.property.type !== "Identifier") return;
    const name = String(node.property.name);
    const written = (parent?.type === "AssignmentExpression" && key === "left") || (parent?.type === "UpdateExpression" && key === "argument");
    if (written && node.object.type !== "ThisExpression") assigned.add(name);
    const held = typeOf(node.object);
    if (!held || held.array) return;
    const members = knownMembers(held.classId);
    const actor = DEFAULT_ACTORS.has(held.classId);
    if (!members || (actor ? !written || isEngineObjectMemberName(name) : isComponentMemberName(name))) return;
    const member = members.get(name);
    if (!member) {
      // `typeof text.hurt` asks whether there is one.
      if (parent?.type === "UnaryExpression" && parent.operator === "typeof") return;
      report("code.component_member", actor
        ? `${classTitle(held.classId)} has no ${name}. Check its spelling, or cast the object to the Class that has it.`
        : `${classTitle(held.classId)} has no ${name}${written ? ", so this sets nothing" : ""}. Use a member it has, or check its spelling.`, node.property, "warning");
    } else if (written && (member.kind === "method" || member.readOnly)) {
      report("code.component_read_only", member.kind === "method"
        ? `${name} is a function of ${classTitle(held.classId)}; it cannot be assigned.`
        : `${name} is read-only on ${classTitle(held.classId)}; assigning it stops the method with an error.`, node.property, "warning");
    }
  });
  return { assigned: [...assigned].sort(), diagnostics };
}

type Report = (code: string, message: string, at: AstNode, severity?: "warning") => void;

/** The text a literal argument is, or null. */
function literalText(node: AstNode | undefined): string | null {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type !== "TemplateLiteral" || (node.expressions as unknown[]).length > 0) return null;
  return String(((node.quasis as AstNode[])[0]!.value as { cooked?: string }).cooked ?? "");
}

function classTextProblem(node: AstNode, className: (classId: string) => string | undefined, report: Report): void {
  const call = engineCall(node);
  if (!call) return;
  for (const index of classParameters(call.fn)) {
    const text = literalText(call.args[index]);
    if (text === null) continue;
    const name = codeEngineClassName(text);
    const value = CODE_ENGINE_CLASSES.has(name) ? name : className(text);
    // Text that names no value in Code (a class whose name is no identifier) is how such a class is passed.
    if (value) report("code.class_text", `${call.fn.name} takes a class, not its name as text: write ${value} without quotes.`, call.args[index]!);
  }
}

let functionRuntimes: ReadonlySet<string> | null = null;

/** `ctx.callComponentFunction(component, "name")` with a literal name its component, or no engine class, has. */
function componentFunctionProblem(node: AstNode, typeOf: (node: unknown) => EngineObjectType | null, report: Report): void {
  const callee = node.callee;
  if (!isNode(callee) || callee.type !== "MemberExpression" || nameOf(callee.property) !== "callComponentFunction") return;
  const [target, nameArgument] = node.arguments as AstNode[];
  const name = literalText(nameArgument);
  if (name === null) return;
  const held = typeOf(target);
  if (held && !held.array && knownMembers(held.classId)) {
    if (engineScriptApiFor(held.classId)?.functions?.some((fn) => fn.runtime === name)) return;
    report("code.component_function", `${classTitle(held.classId)} has no function "${name}". Call its functions on the component itself.`, nameArgument!, "warning");
    return;
  }
  functionRuntimes ??= new Set(ENGINE_CLASS_SCRIPT_APIS.flatMap((api) => (api.functions ?? []).map((fn) => fn.runtime)));
  if (!functionRuntimes.has(name)) report("code.component_function", `No component has a function "${name}". Call its functions on the component itself.`, nameArgument!, "warning");
}

/** The name completion writes at the caret so the source parses there. */
const CARET = "__hapticCaret";

/**
 * The engine class of the reference before the `.` at `dot`, whose member the caret at `to` is typing; null when
 * the source does not say, or does not parse. `strip` and `parse` are the Code tools'.
 */
export function codeEngineClassAt(source: string, dot: number, to: number, strip: (source: string) => string, parse: CodeApiParse): string | null {
  const authored = `${source.slice(0, dot + 1)}${CARET}${source.slice(to)}`;
  let program: AstNode;
  try {
    program = parse(strip(authored)) as AstNode;
  } catch {
    return null;
  }
  let classId: string | null = null;
  objectSource(program, authored).visit((node, _parent, _key, typeOf) => {
    if (node.type !== "MemberExpression" || nameOf(node.property) !== CARET) return;
    const held = typeOf(node.object);
    classId = held && !held.array ? held.classId : null;
  });
  return classId;
}
