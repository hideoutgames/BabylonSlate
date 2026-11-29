/**
 * A Code asset compiled into the script entry a graph Class compiles to (`ScriptBundleEntry`), so
 * `ScriptHost`, Play, export and the class registry run it with no parallel pipeline. Pure: the
 * caller analyses the source first (`analyzeCodeSource`).
 *
 * The module is the stripped source inside `export function __define(<Parent>) { … return <Class>; }`
 * (every authored line one line down, so anchors map module line N + 1 to source line N), then one
 * line per entry point: the lifecycle methods the class or a Code ancestor defines, and one export
 * per public method, which a graph's Call Function reaches by the method's Title Case name. Each
 * entry point is one call on the context (`ctx.codeInvoke`, `ctx.codeTick`); the instance, `super`
 * and the fields are the runtime's (`CodeClassTable`).
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import {
  classHeaderMeta,
  humanizePropertyLabel,
  normalizeCodeAsset,
  type ClassHeaderMeta,
  type ConsoleCommandMetadata,
} from "@haptic/core";
import type { CodeBaseMember, CodeBaseMemberParam, CodeBaseMemberResult } from "@haptic/object-model";
import { codeBaseTicks, engineMembersByName } from "./code-members";
import { jsIdent } from "@haptic/scripting";
import { hasCodeSourceErrors, type CodeField, type CodeMethod, type CodeMethodParam, type CodeSourceAnalysis, type CodeSourceDiagnostic } from "./code-source";
import { codeMemberDiagnostics } from "./code-validation";

/** The export that defines a Code asset's class (`CODE_DEFINE_EXPORT` in the runtime). */
export const CODE_DEFINE_EXPORT = "__define";
/** The output a graph's Call of a Code method reads its result from (`CODE_RETURN_VALUE` in the runtime). */
export const CODE_RETURN_VALUE = "Return Value";
/** Lines the module adds above the authored source. */
export const CODE_MODULE_LINE_OFFSET = 1;
/** The node id a Code asset's anchors and diagnostics carry: the whole source. */
export const CODE_SOURCE_NODE_ID = "source";

/** A Code ancestor's analysis, as the child's compile reads it: which engine members it defines. */
export interface CodeAncestor {
  classId: string;
  analysis: Pick<CodeSourceAnalysis, "methods">;
}

export interface CodeCompileInput {
  analysis: CodeSourceAnalysis;
  /** The asset's path (the compile's `assetGuid`, mapped to the guid by Play), and its class. */
  path: string;
  classId: string;
  /** The asset's name, as the Content Browser lists it. */
  className: string;
  parentClassId: string;
  payload: unknown;
  /** The engine members of its root engine base (`codeBaseMembersFor`). */
  members: readonly CodeBaseMember[];
  /** Its root engine base and Parent as messages name them (`Game Instance`, `Door`). */
  baseName: string;
  parentName: string;
  /** Whether its root engine base is an Actor. */
  isActor: boolean;
  /** Code ancestors, nearest first. */
  ancestors: readonly CodeAncestor[];
  /**
   * The public methods of its Code ancestors, which `super` may call; from `ancestors`, else their saved headers
   * (an editor tab compiles its asset alone).
   */
  ancestorMethods: readonly string[];
  /** The engine members its base gives `this` (`codeApiMembersOf`), which a method of the same name overrides. */
  inheritedMembers?: ReadonlySet<string>;
  /** The Document id diagnostics and anchors name (`code:<path>`). */
  graphId: string;
}

export interface CodeCompileResult {
  /** Null when the source has errors. */
  entry: ScriptBundleEntry | null;
  diagnostics: CodeSourceDiagnostic[];
}

/** A Code variable's engine type from its annotation, else its literal initialiser; Wildcard otherwise. */
export function codeFieldType(field: Pick<CodeField, "annotation" | "literal">): string {
  const annotation = field.annotation.replace(/\s+/g, "");
  const byAnnotation: Record<string, string> = {
    number: "float", boolean: "bool", string: "string",
    Vector2: "vec2", Vector3: "vec3", Vector4: "vec4", Rotator: "rotator", Color: "color", Transform: "transform",
  };
  if (byAnnotation[annotation]) return byAnnotation[annotation]!;
  if (annotation) return "wildcard";
  const value = field.literal;
  if (typeof value === "number") return "float";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "string") return "string";
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value).sort().join(",");
    const numeric = Object.values(value).every((entry) => typeof entry === "number");
    if (numeric && keys === "x,y") return "vec2";
    if (numeric && keys === "x,y,z") return "vec3";
    if (numeric && keys === "w,x,y,z") return "vec4";
    if (numeric && keys === "pitch,roll,yaw") return "rotator";
  }
  return "wildcard";
}

/** A Code method's pin type from an annotation; Wildcard for none or anything else. */
export function codeAnnotationType(annotation: string): string {
  return codeFieldType({ annotation: annotation.replace(/^Promise<(.*)>$/, "$1") || "", literal: undefined });
}

/** The export name a graph's Call reaches a Code method by: its Title Case name as an identifier. */
export function codeFunctionExportName(method: string): string {
  return jsIdent(humanizePropertyLabel(method));
}

/**
 * Whether a method's result is a value a graph reads (a return annotation that is not void, or a
 * `return <value>`). Never for an `async` method: a graph's Call does not wait for it, so its
 * result (a Promise) has no pin.
 */
export function codeMethodReturns(method: Pick<CodeMethod, "returnAnnotation" | "returnsValue" | "isAsync">): boolean {
  if (method.isAsync) return false;
  const annotation = method.returnAnnotation.replace(/\s+/g, "");
  if (annotation) return !/^(?:void|undefined|never|Promise<(?:void|undefined)>)$/.test(annotation);
  return method.returnsValue;
}

/** An `async` method that returns a value: graphs start it and go on, so they never read the value. */
function asyncReturnDiagnostics(analysis: CodeSourceAnalysis, members: readonly CodeBaseMember[]): CodeSourceDiagnostic[] {
  return analysis.methods.flatMap((method): CodeSourceDiagnostic[] => {
    if (!method.isAsync || members.some((member) => member.name === method.name)) return [];
    const annotation = method.returnAnnotation.replace(/\s+/g, "");
    const returns = annotation ? !/^(?:void|undefined|never|Promise<(?:void|undefined)>)$/.test(annotation) : method.returnsValue;
    if (!returns) return [];
    return [{
      code: "code.async_return",
      severity: "warning",
      message: `${method.name} is async, so a graph that calls it does not wait and has no Return Value; its result is only for code.`,
      line: method.line,
      column: method.column,
    }];
  });
}

/** `this.tickEnabled` or `this.tickInterval` set in a class whose base never ticks: it does nothing. */
function tickSettingDiagnostics(analysis: Pick<CodeSourceAnalysis, "stripped">, members: readonly CodeBaseMember[]): CodeSourceDiagnostic[] {
  if (codeBaseTicks(members)) return [];
  return analysis.stripped.split("\n").flatMap((text, index): CodeSourceDiagnostic[] =>
    [...text.matchAll(/\bthis\s*\.\s*(tickEnabled|tickInterval)\s*=(?!=)/g)].map((match) => ({
      code: "code.tick_setting",
      severity: "warning",
      message: `${match[1]} does nothing here: this class's base does not tick.`,
      line: index + 1,
      column: match.index! + text.slice(match.index!).indexOf(match[1]!) + 1,
      length: match[1]!.length,
    })));
}

/** The JavaScript an engine member's parameter reads its value from. */
function memberArgument(param: CodeBaseMemberParam): string {
  return param.source.kind === "deltaSeconds" ? "ctx.deltaSeconds" : `ctx.args[${JSON.stringify(param.source.key)}]`;
}

/** The parameters a Debug Command reads: its run method's own, each a command argument by name. */
function commandArguments(params: readonly CodeMethodParam[]): string[] {
  return params.map((param) => `ctx.args[${JSON.stringify(param.name)}]`);
}

/** The engine's member set for a source: whether it overrides each member, and the method that does. */
function methodFor(name: string, analysis: CodeSourceAnalysis, ancestors: readonly CodeAncestor[]): CodeMethod | undefined {
  return analysis.methods.find((method) => method.name === name)
    ?? ancestors.flatMap((ancestor) => ancestor.analysis.methods).find((method) => method.name === name);
}

/** The console command a Debug Command class registers: named after its class, with its run method's parameters. */
export function codeConsoleCommand(classId: string, run: Pick<CodeMethod, "params"> | undefined): ConsoleCommandMetadata {
  const kind = (annotation: string): ConsoleCommandMetadata["parameters"][number]["type"] => {
    const type = annotation.replace(/\s+/g, "");
    return type === "string" ? "string" : type === "boolean" ? "bool" : "float";
  };
  return {
    name: classId.toLowerCase(),
    description: "",
    category: "game",
    parameters: (run?.params ?? []).map((param) => ({ name: param.name, type: kind(param.annotation), ...(param.optional ? { optional: true } : {}) })),
  };
}

/**
 * The Code asset's script entry, or null with the diagnostics that stop it. The diagnostics are the
 * source's own plus those that need the Parent: engine members its base does not have, `super` calls of members
 * its parents do not have and overrides that take more parameters than the engine passes (`codeMemberDiagnostics`).
 */
export function compileCodeAsset(input: CodeCompileInput): CodeCompileResult {
  const { analysis } = input;
  const payload = normalizeCodeAsset(input.payload);
  const diagnostics = [
    ...analysis.diagnostics,
    ...codeMemberDiagnostics(analysis, input),
    ...asyncReturnDiagnostics(analysis, input.members),
    ...tickSettingDiagnostics(analysis, input.members),
  ];
  // Warnings travel with the entry; only an error stops it.
  if (hasCodeSourceErrors(diagnostics)) return { entry: null, diagnostics };
  const lines = analysis.stripped.split("\n");
  // `export default` becomes blanks of its width, so every column of the class stays where it was.
  const exportLine = analysis.exportLine - 1;
  lines[exportLine] = lines[exportLine]!.replace(/export(\s+)default/, (match) => " ".repeat(match.length));
  const own = new Set(analysis.methods.map((method) => method.name));
  const inherited = new Set(input.ancestors.flatMap((ancestor) => ancestor.analysis.methods.map((method) => method.name)));
  const entryPoints: ScriptBundleEntry["entryPoints"] = [{ name: CODE_DEFINE_EXPORT, isAsync: false }];
  const exportsText: string[] = [];
  // One frozen call description per entry point, made when the module loads, so a call allocates none.
  const calls: string[] = [];
  const callConstant = (result?: CodeBaseMemberResult): string => {
    const name = `__codeCall${calls.length}`;
    calls.push(`const ${name} = Object.freeze(${JSON.stringify({ classId: input.classId, ...(result ? { result } : {}) })});`);
    return name;
  };
  const asyncMethods = new Set(analysis.methods.filter((method) => method.isAsync).map((method) => method.name));
  const memberNames = new Set(input.members.map((member) => member.name));
  for (const member of input.members) {
    const defined = own.has(member.name) || inherited.has(member.name);
    if (member.eventType === "flow.event.tick") {
      if (!defined) continue;
      // The instance's `tickEnabled` and `tickInterval` decide each step (`CodeClassTable.tick`).
      exportsText.push(`export function onTick(ctx) { return ctx.codeTick(ctx); }`);
      entryPoints.push({ name: "onTick", event: "onTick", isAsync: asyncMethods.has("tick"), title: "Tick" });
      continue;
    }
    if (!defined) continue;
    const args = member.eventType === "flow.event.commandRun"
      ? commandArguments(methodFor(member.name, analysis, input.ancestors)?.params ?? [])
      : member.params.map(memberArgument);
    exportsText.push(`export function ${member.entry}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(member.name)}, [${args.join(", ")}], ${callConstant(member.result)}); }`);
    entryPoints.push({
      name: member.entry,
      ...(member.eventType ? { event: member.entry } : {}),
      isAsync: asyncMethods.has(member.name),
      title: member.title,
    });
  }
  for (const method of analysis.methods) {
    if (memberNames.has(method.name)) continue;
    const exportName = codeFunctionExportName(method.name);
    const args = method.params.map((param) => `ctx.args[${JSON.stringify(humanizePropertyLabel(param.name))}]`).join(", ");
    const call = callConstant(codeMethodReturns(method) ? { kind: "output", output: CODE_RETURN_VALUE } : undefined);
    exportsText.push(`export function ${exportName}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(method.name)}, [${args}], ${call}); }`);
    entryPoints.push({ name: exportName, isAsync: method.isAsync, title: humanizePropertyLabel(method.name) });
  }
  const source = [
    `export function ${CODE_DEFINE_EXPORT}(${analysis.extendsName}) {`,
    ...lines,
    `return ${analysis.className};`,
    "}",
    ...calls,
    ...exportsText,
    "",
  ].join("\n");
  const anchors = analysis.stripped.split("\n").map((_, index) => ({
    line: index + 1 + CODE_MODULE_LINE_OFFSET,
    column: 0,
    assetGuid: input.path,
    graphId: input.graphId,
    nodeId: CODE_SOURCE_NODE_ID,
    bodyLine: index + 1,
  }));
  // A field's initialiser is its default; a placed object or component overrides it for itself.
  const variables = analysis.fields.map((field) => ({
    name: field.variable,
    type: codeFieldType(field),
    ...(!field.computed ? { defaultValue: structuredClone(field.literal) } : {}),
  }));
  const entry: ScriptBundleEntry = {
    assetGuid: input.path,
    classId: input.classId,
    className: input.className,
    source,
    anchors,
    entryPoints,
    parentClassId: input.parentClassId,
    ...(variables.length > 0 ? { variables } : {}),
    code: { fields: analysis.fields.map((field) => ({ field: field.name, variable: field.variable })) },
    ...(payload.source.trim()
      ? { trustGatedNodes: [{ nodeId: CODE_SOURCE_NODE_ID, kind: "code" as const, title: "Code" }] }
      : {}),
  };
  return { entry, diagnostics };
}

/** A saved Code asset's header payload: its class members, its fields' values and its root engine base. */
export type CodeHeaderMeta = ClassHeaderMeta & {
  /** Each field's value as the class starts with it (the asset's default, else a literal initialiser), by variable name. */
  variableDefaults: Record<string, unknown>;
  /** The engine base at the root of its parents (`Actor`, `ActorComponent`, …). */
  rootClass: string;
  /** Its public methods that are not engine members, as `super` completion and validation in a child read them. */
  codeMethods: Array<Pick<CodeMethod, "name" | "params" | "returnAnnotation">>;
};

/**
 * The class members a saved Code asset's header lists, in a Class header's shape (`classHeaderMeta`),
 * so a graph Class extending it reads its functions and variables as it reads a closed Class's:
 * one function per public method (inputs per parameter, a Return Value when it returns one) and
 * one variable per field with an initialiser. A Code Component reads the defaults and root base.
 */
export function codeHeaderMeta(
  analysis: Pick<CodeSourceAnalysis, "methods" | "fields">,
  payload?: unknown,
  rootClass = "Object",
): CodeHeaderMeta {
  void payload;
  // An engine member is an override (an entry point the engine calls) or, on another base, an error: never a function.
  const engineMembers = engineMembersByName();
  const methods = analysis.methods.filter((method) => !engineMembers.has(method.name) && !method.isGenerator);
  const variableDefaults: Record<string, unknown> = {};
  for (const field of analysis.fields) {
    if (!field.computed) variableDefaults[field.variable] = field.literal;
  }
  return {
    ...classHeaderMeta({
      members: [
        ...analysis.fields.map((field) => ({
          id: `code:${field.name}`,
          kind: "variable",
          name: field.variable,
          typeId: codeFieldType(field),
        })),
        ...methods.map((method) => ({
          id: `code:${method.name}`,
          kind: "function",
          name: humanizePropertyLabel(method.name),
          pins: [
            ...method.params.map((param) => ({
              name: humanizePropertyLabel(param.name),
              typeId: codeAnnotationType(param.annotation),
              direction: "in" as const,
            })),
            ...(codeMethodReturns(method)
              ? [{ name: CODE_RETURN_VALUE, typeId: codeAnnotationType(method.returnAnnotation), direction: "out" as const }]
              : []),
          ],
        })),
      ],
    }),
    variableDefaults,
    rootClass,
    codeMethods: methods.map((method) => ({ name: method.name, params: method.params, returnAnnotation: method.returnAnnotation })),
  };
}
