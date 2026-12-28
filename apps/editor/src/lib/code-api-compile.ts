/**
 * Adds the node API to a compiled Code asset: the functions its source names as `Engine.<Namespace>.<fn>`
 * or engine `Math.<fn>` (all of them when it uses `Engine` or `Math` as a value), declared before
 * the module's `__define`, which receives the runtime's `CodeApiScope` as its second parameter and
 * declares `Engine` and `Math` from it on its first line. A source that names neither and has no
 * loop and no `await` is unchanged and pays nothing. The function text is the node registry's own code generation,
 * never asset data.
 *
 * Every `await` becomes `scope.resume(scope.save(), await …)`, on the same line, so what the code does after it
 * still belongs to the call it ran in before it (`code-api.ts` in the runtime), also in a source that names no
 * engine function: it may call a method that does (a child's override), or reach another object's members. Every
 * loop body starts with `scope.loop()`, the infinite-loop guard graphs carry (`code-loop-guard.ts`), in every build
 * but a release export, also in a source that names no engine function.
 * Lines never move: the helpers go above the module and every anchor moves down with it, and each rewritten line's
 * column map follows its insertions, so an error still names the line and column the user wrote.
 */
import { assetReferenceLabel, assetTypeLabel, findCodeCalls, isClassAssetType, parseAssetReference, type CodeCall, type TagRegistry, type TrustGatedNode } from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";
import { GLOBAL_EVENT_BIND, GLOBAL_EVENT_CALL, INPUT_REFERENCE_CALLS, isNodeApiEventType, LOAD_ASSET_CALL, nodeApiModule, type GlobalEventTable, type NodeApiFunction, type NodeApiModule } from "@haptic/scripting";
import { codeMemberBasesOf } from "@haptic/object-model";
import type { GlobalEventField } from "@haptic/core";
import { codeNodeApi, codeNodeApiMath, codeNodeApiTagSources, codeNodeRegistry, JS_MATH_MEMBERS, LOAD_ASSET_TYPES } from "./code-api";
import { codeApiMemberNames, codeApiMembers, codeApiMembersOf } from "./code-api-members";
import { engineClassDisplayName } from "./code-members";
import { codeFunctionWorksInEditorTool } from "./editor-tool-nodes";
import type { CodeCompileResult } from "./code-compile";
import { codeLoopGuardEdits, insertMapped, type CodeSourceEdit } from "./code-loop-guard";
import type { CodeSourceAnalysis, CodeSourceDiagnostic } from "./code-source";

/** Parses stripped JavaScript as acorn does (`CodeTools.parse`). */
export type CodeApiParse = (code: string) => unknown;

export type AstNode = { type: string; start: number; end: number; loc: { start: { line: number; column: number } } } & Record<string, unknown>;

/** The second parameter of a Code module's `__define`: the runtime's `CodeApiScope`. */
export const CODE_API_SCOPE = "__hapticScope";

const NAMES = ["Engine", "Math"] as const;
type ApiName = (typeof NAMES)[number];

/** An `async` function: how many `await`s are directly in it, and where its body opens (none: an arrow's expression). */
interface AsyncFunction {
  awaits: number;
  body?: number;
}

interface CodeApiReferences {
  /** `Namespace.function` per `Engine.Namespace.function`, with where each is and whether its function is async. */
  engine: Array<{ key: string; line: number; column: number; inAsync: boolean }>;
  math: Set<string>;
  /** Each name used as a value, where it is first. */
  dynamic: Map<ApiName, { line: number; column: number }>;
  /** Each `await`, the expression it waits for, and the async function it is in. */
  awaits: Array<{ start: number; end: number; argumentStart: number; argumentEnd: number; fn: AsyncFunction }>;
  /** Each `for await`, where it is. */
  forAwaits: Array<{ line: number; column: number }>;
  declared: Set<ApiName>;
  /** Every name read as a member of anything (`this.x`, `other.x`, `a?.x`, `super.x`): the engine members it may use. */
  memberNames: Set<string>;
  /** Where the source first reads a member of `this` by a computed name (`this[name]`). */
  thisDynamic?: { line: number; column: number };
  /** Each call of an `Engine.Namespace.function`, its arguments' syntax: what an Event parameter is passed. */
  calls: Array<{ key: string; line: number; column: number; args: AstNode[] }>;
}

export function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as { type?: unknown }).type === "string";
}

function identifierName(node: unknown): string | null {
  return isNode(node) && node.type === "Identifier" ? String(node.name) : null;
}

/** Names a pattern declares (`const { a, b: [c] } = …`). */
export function patternNames(pattern: unknown, into: Set<string>): void {
  if (!isNode(pattern)) return;
  if (pattern.type === "Identifier") into.add(String(pattern.name));
  else if (pattern.type === "ObjectPattern") for (const property of pattern.properties as AstNode[]) patternNames(property.type === "RestElement" ? property.argument : property.value, into);
  else if (pattern.type === "ArrayPattern") for (const element of pattern.elements as unknown[]) patternNames(element, into);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, into);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, into);
}

/** The module's own top-level names: a user's `Engine` or `Math` wins over the API's. */
function topLevelNames(program: AstNode): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body as AstNode[]) {
    const declaration = statement.type === "ExportDefaultDeclaration" || statement.type === "ExportNamedDeclaration"
      ? statement.declaration
      : statement;
    if (!isNode(declaration)) continue;
    if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
      const name = identifierName(declaration.id);
      if (name) names.add(name);
    } else if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations as AstNode[]) patternNames(declarator.id, names);
    }
  }
  return names;
}

/** Whether an Identifier at `key` of `parent` names a binding rather than a property or key. */
function isReference(parent: AstNode | null, key: string): boolean {
  if (!parent) return true;
  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) return false;
  if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") && key === "key" && !parent.computed) {
    // `{ Engine }` is a key and a reference at once.
    return parent.type === "Property" && parent.shorthand === true;
  }
  if ((parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") && key === "label") return false;
  return true;
}

function findReferences(program: AstNode): CodeApiReferences {
  const declared = topLevelNames(program);
  const refs: CodeApiReferences = {
    engine: [],
    math: new Set(),
    dynamic: new Map(),
    awaits: [],
    forAwaits: [],
    memberNames: new Set(),
    declared: new Set(NAMES.filter((name) => declared.has(name))),
    calls: [],
  };
  const consumed = new Set<AstNode>();
  const dynamic = (name: ApiName, at: AstNode) => {
    if (!refs.dynamic.has(name)) refs.dynamic.set(name, { line: at.loc.start.line, column: at.loc.start.column + 1 });
  };
  const visit = (node: AstNode, parent: AstNode | null, key: string, inAsync: AsyncFunction | null): void => {
    const isFunction = node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
    const body = node.body as AstNode;
    const async = !isFunction ? inAsync : node.async !== true ? null
      : { awaits: 0, ...(body.type === "BlockStatement" ? { body: body.start + 1 } : {}) };
    if (node.type === "AwaitExpression" && inAsync) {
      const argument = node.argument as AstNode;
      inAsync.awaits++;
      refs.awaits.push({ start: node.start, end: node.end, argumentStart: argument.start, argumentEnd: argument.end, fn: inAsync });
    }
    if (node.type === "CallExpression" && isNode(node.callee) && node.callee.type === "MemberExpression" && !node.callee.computed) {
      const outer = node.callee as AstNode;
      const inner = outer.object;
      if (isNode(inner) && inner.type === "MemberExpression" && !inner.computed && identifierName(inner.object) === "Engine" && !refs.declared.has("Engine")) {
        const namespace = identifierName(inner.property);
        const name = identifierName(outer.property);
        if (namespace && name) refs.calls.push({ key: `${namespace}.${name}`, line: node.loc.start.line, column: node.loc.start.column + 1, args: node.arguments as AstNode[] });
      }
    }
    if (node.type === "ForOfStatement" && node.await === true) refs.forAwaits.push({ line: node.loc.start.line, column: node.loc.start.column + 1 });
    if (node.type === "MemberExpression") {
      if (!node.computed) {
        const property = identifierName(node.property);
        if (property) refs.memberNames.add(property);
      } else if (isNode(node.object) && node.object.type === "ThisExpression" && !refs.thisDynamic) {
        refs.thisDynamic = { line: node.loc.start.line, column: node.loc.start.column + 1 };
      }
    }
    if (node.type === "MemberExpression" && !consumed.has(node)) {
      const object = identifierName(node.object);
      if (object === "Engine" && !refs.declared.has("Engine")) {
        consumed.add(node.object as AstNode);
        const namespace = node.computed ? null : identifierName(node.property);
        const outer = parent?.type === "MemberExpression" && key === "object" && !parent.computed ? identifierName(parent.property) : null;
        if (namespace && outer) {
          refs.engine.push({ key: `${namespace}.${outer}`, line: node.loc.start.line, column: node.loc.start.column + 1, inAsync: inAsync !== null });
        } else {
          dynamic("Engine", node);
        }
      } else if (object === "Math" && !refs.declared.has("Math")) {
        consumed.add(node.object as AstNode);
        const member = node.computed ? null : identifierName(node.property);
        if (member) refs.math.add(member);
        else dynamic("Math", node);
      }
    }
    if (node.type === "Identifier" && !consumed.has(node)) {
      const name = String(node.name);
      if ((name === "Engine" || name === "Math") && !refs.declared.has(name) && isReference(parent, key)) dynamic(name, node);
    }
    for (const [childKey, child] of Object.entries(node)) {
      if (childKey === "loc") continue;
      if (Array.isArray(child)) {
        for (const entry of child) if (isNode(entry)) visit(entry, node, childKey, async);
      } else if (isNode(child)) {
        visit(child, node, childKey, async);
      }
    }
  };
  visit(program, null, "", null);
  return refs;
}

/** Counts, in an `async` function, the `await`s its run has reached. */
const CODE_API_WAITS = "__hapticWaits";

/**
 * `await x` → `scope.resume(scope.save(), await scope.leave((x), waits++))`: the call is saved before `x`, let go just
 * before the wait, and restored first thing after it. At the first `await` a function's run reaches, the code that
 * called it goes on next, so `leave` keeps the call for it: `waits` is 0 then.
 */
function awaitEdits(awaits: CodeApiReferences["awaits"]): CodeSourceEdit[] {
  const counted = new Set<AsyncFunction>();
  const edits = awaits.flatMap(({ start, end, argumentStart, argumentEnd, fn }): CodeSourceEdit[] => {
    if (fn.body !== undefined) counted.add(fn);
    // An arrow's expression has nowhere to count: its only `await` is its first, and of several any may follow another.
    // `x` keeps parentheses of its own: `await (a, b)` waits for `b`.
    const waits = fn.body !== undefined ? `${CODE_API_WAITS}++` : fn.awaits === 1 ? "0" : "1";
    return [
      { at: start, text: `${CODE_API_SCOPE}.resume(${CODE_API_SCOPE}.save(), ` },
      { at: argumentStart, text: `${CODE_API_SCOPE}.leave((` },
      // The outer closer first: at one offset (`await x` ends where `x` does) a later closer goes left of it.
      { at: end, text: ")", close: true },
      { at: argumentEnd, text: `), ${waits})`, close: true },
    ];
  });
  return [...[...counted].map((fn) => ({ at: fn.body!, text: `let ${CODE_API_WAITS} = 0;` })), ...edits];
}

/** Whether a source may read an engine member: some `.name` is a member's, or it reads `this[…]`. */
function mayUseEngineMembers(source: string): boolean {
  if (/\bthis\s*\[/.test(source)) return true;
  const names = codeApiMemberNames();
  for (const match of source.matchAll(/\.\s*([A-Za-z_$][\w$]*)/g)) if (names.has(match[1]!)) return true;
  return false;
}

/**
 * Warnings about this class's engine members: `this[…]` includes them all. (A field named like one is the error
 * `code.member_hidden`, from `codeMemberDiagnostics`.)
 */
function memberWarnings(refs: CodeApiReferences, base: string): CodeSourceDiagnostic[] {
  const warnings: CodeSourceDiagnostic[] = [];
  if (refs.thisDynamic && codeApiMembersOf(base).length > 0) {
    warnings.push({
      code: "code.engine_member_value", severity: "warning",
      message: `Using this[…] includes every engine member of ${engineClassDisplayName(base)} in this class's compiled code.`,
      ...refs.thisDynamic,
    });
  }
  return warnings;
}

/** Syntax that is a value but never a function: what an Event parameter cannot be passed. */
const NOT_FUNCTION_SYNTAX: ReadonlySet<string> = new Set(["Literal", "TemplateLiteral", "ObjectExpression", "ArrayExpression", "ClassExpression"]);

/**
 * What a call passes for a parameter that takes an Event: a function, which runs later on the class's object. A class
 * with no object (a Function Library, a Debug Command) cannot pass one, and a literal that is no function (`"ping"`,
 * `5`, `{}`) is never one; `null` is left to the node, which reports it as an unwired Event.
 */
function eventArgumentProblems(refs: CodeApiReferences, byKey: ReadonlyMap<string, NodeApiFunction>, base: string): CodeSourceDiagnostic[] {
  const problems: CodeSourceDiagnostic[] = [];
  const objectless = !codeMemberBasesOf([base]).includes(base);
  for (const call of refs.calls) {
    const fn = byKey.get(call.key);
    const events = fn ? fn.params.flatMap((param, index) => isNodeApiEventType(param.type) ? [index] : []) : [];
    if (events.length === 0) continue;
    if (objectless) {
      problems.push({
        code: "code.engine_event_no_object",
        message: `Engine.${call.key} runs the function you pass on this class's object, and a ${engineClassDisplayName(base)} has none.`,
        line: call.line, column: call.column,
      });
      continue;
    }
    for (const index of events) {
      const arg = call.args[index];
      if (!arg || !NOT_FUNCTION_SYNTAX.has(arg.type) || (arg.type === "Literal" && arg.value === null)) continue;
      problems.push({
        code: "code.engine_event_function",
        message: `Engine.${call.key} takes a function as its event: pass a method (this.ping) or an arrow function (() => this.ping()).`,
        line: call.line, column: call.column,
      });
    }
  }
  return problems;
}

/** How the class compiles, besides its source: as the graphs of the same build compile. */
export interface CodeApiCompileOptions {
  /**
   * A release export: Development Only nodes' functions are their stripped form and loops carry no infinite-loop guard,
   * as in graphs.
   */
  stripDevelopmentOnly?: boolean;
  /** The project's Tag table, which the Tags functions compile in. */
  tagRegistry?: TagRegistry;
  /** The project's asset by guid, so a literal Asset Reference to no asset, or to one of another type, is reported. */
  assetOf?: (guid: string) => { type: string } | undefined;
  /** The project's Global Events with their current fields (the catalog graphs compile against). */
  globalEvents?: ReadonlyArray<{ guid: string; name: string; fields: readonly GlobalEventField[] }>;
}

const FIELD_TYPE_NAMES: Readonly<Record<string, string>> = {
  float: "Float", int: "Int", bool: "Bool", string: "String", name: "Name", text: "Text", tag: "Tag",
  vec2: "Vector2", vec3: "Vector3", vec4: "Vector4", rotator: "Rotator", quat: "Quaternion", color: "Color",
  transform: "Transform", object: "Object Reference", class: "Class", asset: "Asset", struct: "Structure", enum: "Enum",
};

/** What a field's value must be at runtime (checked shallowly), and its type in words. */
function fieldKind(field: GlobalEventField): { kind: string; type: string } {
  const single = FIELD_TYPE_NAMES[field.typeId] ?? field.typeId.charAt(0).toUpperCase() + field.typeId.slice(1);
  if (field.container === "array") return { kind: "array", type: `${single} Array` };
  if (field.container === "map") return { kind: "map", type: `${single} Map` };
  const kinds: Record<string, string> = {
    float: "number", int: "number", tag: "number", bool: "boolean",
    string: "string", name: "string", text: "string", class: "string", asset: "string", enum: "string",
    vec2: "vector", vec3: "vector", vec4: "vector", rotator: "vector", quat: "vector", color: "vector",
    transform: "object", struct: "object", object: "reference",
  };
  return { kind: kinds[field.typeId] ?? "any", type: single };
}

/** Hidden arguments inserted in a call of the stripped code. */
type LoadAssetEdit = { at: number; text: string };

/** `args` after the written arguments of `call`, whose list may end in a comma already. */
function hiddenArguments(call: CodeCall, args: readonly string[]): LoadAssetEdit {
  return { at: call.close, text: `${call.arguments.length > 0 && !call.trailingComma ? ", " : ""}${args.join(", ")}` };
}

/** A Global Event as its functions check calls against it. */
function globalEventTable(event: { guid: string; name: string; fields: readonly GlobalEventField[] }): GlobalEventTable {
  return { guid: event.guid, name: event.name, fields: event.fields.map((field) => ({ id: field.id, name: field.name, ...fieldKind(field) })) };
}

/**
 * The `Engine.GlobalEvents.call` and `bind` calls of a source: their problems, and their hidden arguments in the
 * stripped code: the event's table (its fields' ids, names and kinds) for a literal reference, every event's for one
 * built at runtime, and where the call is. With a literal reference and a literal object of fields, a missing or
 * unknown field name is an error here, before Play; field values' types are checked only when the call runs.
 */
function globalEventCalls(
  stripped: string,
  parse: CodeApiParse,
  where: (line: number) => string,
  catalog: CodeApiCompileOptions["globalEvents"],
): { diagnostics: CodeSourceDiagnostic[]; edits: LoadAssetEdit[] } {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const edits: LoadAssetEdit[] = [];
  const events = catalog ?? [];
  for (const callee of [GLOBAL_EVENT_CALL, GLOBAL_EVENT_BIND]) {
    for (const call of findCodeCalls(stripped, callee)) {
      const problem = (code: string, message: string, severity?: "warning") =>
        diagnostics.push({ code, message, line: call.line, column: call.column, ...(severity ? { severity } : {}) });
      const first = call.arguments[0];
      let table: string;
      if (first?.literal !== undefined) {
        const reference = parseAssetReference(first.literal);
        const event = reference ? events.find((entry) => entry.guid === reference.guid) : undefined;
        if (!event) {
          if (catalog) problem("code.global_event_missing", `${first.literal} is not a Global Event of this project.`);
          table = "null";
        } else {
          table = JSON.stringify(globalEventTable(event));
          const fields = callee === GLOBAL_EVENT_CALL ? call.arguments[1] : undefined;
          const keys = fields ? objectLiteralKeys(stripped.slice(fields.start, fields.end), parse) : null;
          if (keys) {
            const names = new Set(event.fields.map((field) => field.name));
            for (const key of keys) if (!names.has(key)) problem("code.global_event_fields", `Global ${event.name} has no field ${key}.`);
            for (const field of event.fields) {
              if (!keys.includes(field.name)) problem("code.global_event_fields", `Global ${event.name} expects ${field.name} (${fieldKind(field).type}).`);
            }
          } else if (callee === GLOBAL_EVENT_CALL && !fields && event.fields.length > 0) {
            problem("code.global_event_fields", `Global ${event.name} expects ${event.fields.map((field) => `${field.name} (${fieldKind(field).type})`).join(", ")}.`);
          }
        }
      } else {
        if (first) problem("code.global_event_dynamic", "This Global Event reference is not a literal, so the event may be missing from an exported game.", "warning");
        table = JSON.stringify(events.map(globalEventTable));
      }
      const location = JSON.stringify(where(call.line));
      // Both take two written arguments (a call's fields may be left out); the table and the location follow.
      const written = 2;
      const missing = Math.max(0, written - call.arguments.length);
      if (call.arguments.length <= written && call.arguments.length > 0) {
        edits.push(hiddenArguments(call, [...Array<string>(missing).fill("undefined"), table, location]));
      }
    }
  }
  return { diagnostics, edits };
}

/** The keys of an object literal (`{ a: 1, "b": 2 }`), or null when it is not one or has spread or computed keys. */
function objectLiteralKeys(text: string, parse: CodeApiParse): string[] | null {
  let program: AstNode;
  try {
    program = parse(`(${text})`) as AstNode;
  } catch {
    return null;
  }
  const statement = (program.body as AstNode[])[0];
  const expression = statement?.type === "ExpressionStatement" ? statement.expression as AstNode : undefined;
  if (expression?.type !== "ObjectExpression") return null;
  const keys: string[] = [];
  for (const property of expression.properties as AstNode[]) {
    if (property.type !== "Property" || property.computed) return null;
    const key = property.key as AstNode;
    if (key.type === "Identifier") keys.push(String(key.name));
    else if (key.type === "Literal") keys.push(String(key.value));
    else return null;
  }
  return keys;
}


/**
 * The `Engine.Input` calls of a source that take a hidden argument (where the call is), and the problems of those that
 * name an Input Action or Input Axis: a literal reference to no asset or to an asset of another type, and a reference
 * built at runtime, which an exported game may not hold. All are warnings: the function checks the input when it runs.
 */
function inputCalls(
  stripped: string,
  functions: readonly NodeApiFunction[],
  where: (line: number) => string,
  assetOf: CodeApiCompileOptions["assetOf"],
): { diagnostics: CodeSourceDiagnostic[]; edits: LoadAssetEdit[] } {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const edits: LoadAssetEdit[] = [];
  for (const fn of functions) {
    if (fn.namespace !== "Input" || !fn.handWritten || !fn.hiddenParams) continue;
    const callee = `Engine.Input.${fn.name}`;
    const expected = INPUT_REFERENCE_CALLS[callee];
    for (const call of findCodeCalls(stripped, callee)) {
      const warn = (code: string, message: string) => diagnostics.push({ code, severity: "warning", message, line: call.line, column: call.column });
      const first = call.arguments[0];
      if (expected && first?.literal !== undefined) {
        const reference = parseAssetReference(first.literal);
        const asset = reference ? assetOf?.(reference.guid) : undefined;
        if (assetOf && !asset) {
          warn("code.input_missing", `No asset has the reference ${first.literal}, so ${fn.name} fails when it runs.`);
        } else if (reference && asset && asset.type !== expected) {
          warn("code.input_kind", `Expected ${assetTypeLabel(expected)}, but ${assetReferenceLabel(reference)} is ${assetTypeLabel(asset.type)}: ${fn.name} fails when it runs.`);
        }
      } else if (expected && first) {
        warn("code.input_dynamic", "This input reference is not a literal, so the input may be missing from an exported game.");
      }
      // The written arguments left out are undefined; where the call is follows them.
      const written = fn.params.length;
      if (call.arguments.length > written) continue;
      edits.push(hiddenArguments(call, [...Array<string>(written - call.arguments.length).fill("undefined"), JSON.stringify(where(call.line))]));
    }
  }
  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
  return { diagnostics, edits };
}

/**
 * The `Engine.Assets.loadAsset` calls of a source: their problems, and the hidden arguments each gets in the
 * stripped code (the type argument written at the call, which type stripping removes, and where the call is). The
 * type argument is read from the authored source by `findCodeCalls` (strings and comments never match) and paired
 * with the stripped call on the same line, as Sucrase keeps lines.
 */
function loadAssetCalls(
  authored: string,
  stripped: string,
  where: (line: number) => string,
  assetOf: CodeApiCompileOptions["assetOf"],
): { diagnostics: CodeSourceDiagnostic[]; edits: LoadAssetEdit[] } {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const edits: LoadAssetEdit[] = [];
  const written = findCodeCalls(authored, LOAD_ASSET_CALL);
  const compiled = findCodeCalls(stripped, LOAD_ASSET_CALL);
  const nth = (calls: typeof written, call: (typeof written)[number]) =>
    calls.filter((other) => other.line === call.line && other.column <= call.column).length;
  for (const call of compiled) {
    const index = nth(compiled, call);
    const source = written.find((other) => other.line === call.line && nth(written, other) === index);
    const problem = (code: string, message: string, severity?: "warning") =>
      diagnostics.push({ code, message, line: call.line, column: source?.column ?? call.column, ...(severity ? { severity } : {}) });
    const explicit = call.arguments[1]?.literal;
    const type = source?.typeArgument ?? explicit;
    if (type !== undefined && !LOAD_ASSET_TYPES.has(type)) {
      problem("code.asset_type", `${type} is not an asset type: loadAsset takes ${[...LOAD_ASSET_TYPES].sort().join(", ")}.`);
      continue;
    }
    const first = call.arguments[0];
    if (first?.literal !== undefined) {
      const reference = parseAssetReference(first.literal);
      if (!reference) {
        problem("code.asset_reference", `${JSON.stringify(first.literal)} is not an Asset Reference: use Copy Asset Reference in the Content Browser.`);
        continue;
      }
      const asset = assetOf?.(reference.guid);
      if (assetOf && !asset) {
        problem("code.asset_missing", `No asset has the reference ${first.literal}, so loadAsset fails when it runs.`, "warning");
      } else if (asset && type && (isClassAssetType(asset.type) ? "Class" : asset.type) !== type) {
        problem("code.asset_type_mismatch", `Expected ${type}, but ${reference.path || reference.guid} is ${isClassAssetType(asset.type) ? "Class" : asset.type}.`);
      }
    } else if (first) {
      problem("code.asset_reference_dynamic", "This asset reference is not a literal, so the asset may be missing from an exported game.", "warning");
    }
    // The hidden arguments: the type argument (none written is unchecked) and where the call is.
    const location = JSON.stringify(where(call.line));
    if (call.arguments.length === 1) edits.push(hiddenArguments(call, [type !== undefined ? JSON.stringify(type) : "undefined", location]));
    else if (call.arguments.length === 2) edits.push(hiddenArguments(call, [location]));
  }
  return { diagnostics, edits };
}

/**
 * `result` with the node API functions its source uses, or with the problems that stop it: an
 * `Engine` name that is no engine function, a function that waits called outside an `async`
 * function (it would hold a context the call has already given back), and `for await`, whose
 * iterations resume without the call (its awaits are the loop's own, so they cannot be rewritten
 * on their lines). Using `Engine` or `Math` as a value is a warning: it carries every function.
 */
export function applyCodeApi(
  result: CodeCompileResult,
  analysis: Pick<CodeSourceAnalysis, "stripped"> & Partial<Pick<CodeSourceAnalysis, "fields">>,
  parse: CodeApiParse,
  options: CodeApiCompileOptions & { source?: string; engineBase?: string; editorTool?: boolean } = {},
): CodeCompileResult {
  const entry = result.entry;
  if (!entry) return result;
  // The infinite-loop guard, where graphs of the same build carry theirs: everywhere but a release export.
  const mayLoop = options.stripDevelopmentOnly !== true && /\b(?:for|while|do)\b/.test(analysis.stripped);
  const mayUseApi = /\b(?:Engine|Math)\b/.test(analysis.stripped) || mayUseEngineMembers(analysis.stripped);
  if (!mayLoop && !mayUseApi && !/\bawait\b/.test(analysis.stripped)) return result;
  const program = parse(analysis.stripped) as AstNode;
  const refs = findReferences(program);
  // Loops first: a loop's guard is outside a body's await.
  const guards: CodeSourceEdit[] = [...(mayLoop ? codeLoopGuardEdits(program, analysis.stripped, CODE_API_SCOPE) : []), ...awaitEdits(refs.awaits)];
  const withoutApi = (): CodeCompileResult => guards.length > 0 ? { ...result, entry: rewriteModule(entry, analysis.stripped, guards, null) } : result;
  if (!mayUseApi) return withoutApi();
  const api = codeNodeApi();
  const byKey = new Map<string, NodeApiFunction>(api.functions.map((fn) => [`${fn.namespace}.${fn.name}`, fn]));
  const diagnostics: CodeSourceDiagnostic[] = [];
  for (const ref of refs.engine) {
    const fn = byKey.get(ref.key);
    if (!fn) {
      diagnostics.push({ code: "code.engine_unknown", message: `Engine.${ref.key} is not an engine function. Use one that exists, or check its spelling.`, line: ref.line, column: ref.column });
    } else if (fn.async && !ref.inAsync) {
      diagnostics.push({
        code: "code.engine_await",
        message: `Engine.${ref.key} waits: call it with await inside an async method.`,
        line: ref.line,
        column: ref.column,
      });
    }
  }
  diagnostics.push(...eventArgumentProblems(refs, byKey, options.engineBase ?? "Object"));
  const className = entry.className?.trim() || entry.classId;
  const loads: { diagnostics: CodeSourceDiagnostic[]; edits: LoadAssetEdit[] } = refs.engine.some((ref) => `Engine.${ref.key}` === LOAD_ASSET_CALL)
    ? loadAssetCalls(options.source ?? analysis.stripped, analysis.stripped, (line) => `${className} line ${line}`, options.assetOf)
    : { diagnostics: [], edits: [] };
  const globals = refs.engine.some((ref) => `Engine.${ref.key}` === GLOBAL_EVENT_CALL || `Engine.${ref.key}` === GLOBAL_EVENT_BIND)
    ? globalEventCalls(analysis.stripped, parse, (line) => `${className} line ${line}`, options.globalEvents)
    : { diagnostics: [], edits: [] };
  loads.diagnostics.push(...globals.diagnostics);
  loads.edits.push(...globals.edits);
  const inputs = refs.engine.some((ref) => ref.key.startsWith("Input."))
    ? inputCalls(analysis.stripped, api.functions, (line) => `${className} line ${line}`, options.assetOf)
    : { diagnostics: [], edits: [] };
  loads.diagnostics.push(...inputs.diagnostics);
  loads.edits.push(...inputs.edits);
  diagnostics.push(...loads.diagnostics.filter((entry) => entry.severity !== "warning"));
  const math = codeNodeApiMath();
  const engineKeys = new Set(refs.engine.map((ref) => ref.key));
  const used = {
    engine: refs.dynamic.has("Engine") ? "all" as const : engineKeys,
    math: refs.dynamic.has("Math") ? "all" as const : new Set([...refs.math].filter((name) => math.has(name))),
  };
  // Engine members on `this`: every member named as any object's member (another class's object may be of another
  // base), and every member of this class's base when it reads `this[…]`.
  const base = options.engineBase ?? "Object";
  const members = codeApiMembers().all.filter((member) =>
    refs.memberNames.has(member.name) || (refs.thisDynamic !== undefined && member.bases.includes(base)));
  const usesApi = used.engine === "all" || used.engine.size > 0 || used.math === "all" || used.math.size > 0 || members.length > 0;
  if (usesApi) {
    for (const at of refs.forAwaits) {
      diagnostics.push({ code: "code.engine_for_await", message: "for await is not supported in Code that calls engine functions; await each value in a loop instead.", line: at.line, column: at.column });
    }
  }
  if (diagnostics.length > 0) return { entry: null, diagnostics: [...result.diagnostics, ...diagnostics] };
  // Reached only for a class that compiles: an editor tool's host has no game for them to act on.
  const needGame = options.editorTool ? refs.engine.filter((ref) => !codeFunctionWorksInEditorTool(byKey.get(ref.key)!, codeNodeRegistry())) : [];
  const warnings: CodeSourceDiagnostic[] = [...needGame.map((ref): CodeSourceDiagnostic => ({
    code: "code.engine_needs_game",
    severity: "warning",
    message: `Engine.${ref.key} needs a running game, which an editor tool does not have: it does nothing or fails here. Remove the call.`,
    line: ref.line,
    column: ref.column,
  })), ...loads.diagnostics.filter((entry) => entry.severity === "warning"), ...[...refs.dynamic].map(([name, at]): CodeSourceDiagnostic => ({
    code: "code.engine_value",
    severity: "warning",
    message: name === "Engine"
      ? "Using Engine as a value includes every engine function in this class's compiled code."
      : "Using Math as a value includes every engine Math function in this class's compiled code.",
    line: at.line,
    column: at.column,
  })), ...memberWarnings(refs, base)];
  const tags = api.functions.some((fn) => fn.projectTags && (used.engine === "all" || used.engine.has(`${fn.namespace}.${fn.name}`)))
    ? codeNodeApiTagSources(options.tagRegistry)
    : undefined;
  const module = nodeApiModule(api, used, JS_MATH_MEMBERS, {
    ...(options.stripDevelopmentOnly ? { stripDevelopmentOnly: true } : {}),
    ...(tags ? { projectTagSources: tags } : {}),
    ...(members.length > 0 ? { members: members.map(({ name, bases, type, fn, get, set, call }) => ({ name, bases, type, fn, get, set, call })) } : {}),
  });
  if (!module) return withoutApi();
  const edits: CodeSourceEdit[] = [...guards, ...loads.edits];
  const trustGatedNodes: TrustGatedNode[] = [...(entry.trustGatedNodes ?? []), ...module.trustGatedNodes];
  const rewritten = rewriteModule(entry, analysis.stripped, edits, module);
  return {
    ...result,
    diagnostics: [...result.diagnostics, ...warnings],
    entry: {
      ...rewritten,
      ...(trustGatedNodes.length > 0 ? { trustGatedNodes } : {}),
      // The engine members the module installs, which Code then reaches on any object of their bases too.
      ...(entry.code && members.length > 0 ? { code: { ...entry.code, engineMembers: members.map((member) => member.name) } } : {}),
    },
  };
}

/**
 * The module with `edits` (stripped-source offsets) in its authored lines, `__define` taking the scope, and the node
 * API's `module` above it (its declarations on `__define`'s line). Lines never move within the source: the module's
 * lines push every anchor down by the same count, and each changed line's column map is rewritten so a stack frame in
 * it still names the authored column.
 */
function rewriteModule(entry: ScriptBundleEntry, stripped: string, edits: readonly CodeSourceEdit[], module: NodeApiModule | null): ScriptBundleEntry {
  const lines = entry.source.split("\n");
  const define = /^export function __define\(([^)]*)\) \{$/.exec(lines[0] ?? "");
  if (!define) throw new Error("A Code module starts with its __define line.");
  lines[0] = `export function __define(${define[1]}, ${CODE_API_SCOPE}) {${module ? ` ${module.declare(CODE_API_SCOPE)}` : ""}`;
  // The authored lines follow `__define`'s, one module line per stripped line, columns kept.
  const strippedLines = stripped.split("\n");
  // Each stripped character's authored column, from its line's map (none: the same column); a newline takes its own.
  const columns = strippedLines.flatMap((text, index) => {
    const map = entry.anchors[index]?.bodyColumnMap ?? [];
    return [...Array.from({ length: text.length }, (_, column) => map[column] ?? column + 1), text.length + 1];
  });
  const mapped = insertMapped(stripped, edits, columns);
  const rewritten = mapped.text.split("\n");
  if (rewritten.length !== strippedLines.length) throw new Error("Rewriting the module moved a line.");
  const lineMaps: number[][] = [];
  let at = 0;
  for (const text of rewritten) {
    lineMaps.push(mapped.columns.slice(at, at + text.length));
    at += text.length + 1;
  }
  for (let index = 0; index < strippedLines.length; index++) {
    // `export default` is blanked in the module; the rest of the line is the stripped text.
    const moduleLine = lines[index + 1]!;
    lines[index + 1] = rewritten[index] === strippedLines[index] ? moduleLine : rewritten[index]!.replace(/export(\s+)default/, (match) => " ".repeat(match.length));
  }
  // A function's text spans several lines.
  const prefix = module ? module.lines.join("\n").split("\n") : [];
  const offset = prefix.length;
  return {
    ...entry,
    source: [...prefix, ...lines].join("\n"),
    anchors: entry.anchors.map((anchor, index) => ({
      ...anchor,
      line: anchor.line + offset,
      ...(rewritten[index] !== undefined && rewritten[index] !== strippedLines[index] ? { bodyColumnMap: lineMaps[index]! } : {}),
    })),
  };
}
