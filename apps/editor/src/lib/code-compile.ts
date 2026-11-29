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
  CODE_LIFECYCLE_METHODS,
  codeLifecycleMethod,
  humanizePropertyLabel,
  normalizeCodeAsset,
  type CodeAssetPayload,
  type CodeLifecycleMethod,
} from "@haptic/core";
import { jsIdent } from "@haptic/scripting";
import type { CodeField, CodeMethod, CodeSourceAnalysis, CodeSourceDiagnostic } from "./code-source";

/** The export that defines a Code asset's class (`CODE_DEFINE_EXPORT` in the runtime). */
export const CODE_DEFINE_EXPORT = "__define";
/** The output a graph's Call of a Code method reads its result from (`CODE_RETURN_VALUE` in the runtime). */
export const CODE_RETURN_VALUE = "Return Value";
/** Lines the module adds above the authored source. */
export const CODE_MODULE_LINE_OFFSET = 1;
/** The node id a Code asset's anchors and diagnostics carry: the whole source. */
export const CODE_SOURCE_NODE_ID = "source";

/** A Code ancestor's analysis, as the child's compile reads it: which lifecycle methods it defines. */
export interface CodeAncestor {
  classId: string;
  analysis: Pick<CodeSourceAnalysis, "methods">;
  payload: Pick<CodeAssetPayload, "tickEnabled">;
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
  /** The class's lifecycle: the lifecycle methods a graph Class of its root engine base offers. */
  lifecycle: readonly CodeLifecycleMethod[];
  /** Whether its root engine base is an Actor, whose Tick settings are Actor Defaults. */
  isActor: boolean;
  /** Code ancestors, nearest first. */
  ancestors: readonly CodeAncestor[];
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

/** Whether a method's result is a value a graph reads (a return annotation that is not void, or a `return <value>`). */
export function codeMethodReturns(method: Pick<CodeMethod, "returnAnnotation" | "returnsValue">): boolean {
  const annotation = method.returnAnnotation.replace(/\s+/g, "");
  if (annotation) return !/^(?:void|undefined|never|Promise<(?:void|undefined)>)$/.test(annotation);
  return method.returnsValue;
}

function lifecycleDiagnostics(analysis: CodeSourceAnalysis, lifecycle: readonly CodeLifecycleMethod[]): CodeSourceDiagnostic[] {
  const offered = lifecycle.map((row) => row.method);
  return analysis.methods.flatMap((method): CodeSourceDiagnostic[] => {
    const row = codeLifecycleMethod(method.name);
    if (!row || offered.includes(row.method)) return [];
    return [{
      code: "code.lifecycle_parent",
      message: `${method.name} never runs for this Parent: its lifecycle is ${offered.join(", ") || "none"}.`,
      line: method.line,
      column: method.column,
    }];
  });
}

/**
 * The Code asset's script entry, or null with the diagnostics that stop it. The diagnostics are the
 * source's own plus those that need the Parent: lifecycle methods of another lifecycle.
 */
export function compileCodeAsset(input: CodeCompileInput): CodeCompileResult {
  const { analysis } = input;
  const payload = normalizeCodeAsset(input.payload);
  const diagnostics = [...analysis.diagnostics, ...lifecycleDiagnostics(analysis, input.lifecycle)];
  if (diagnostics.length > 0) return { entry: null, diagnostics };
  const lines = analysis.stripped.split("\n");
  // `export default` becomes blanks of its width, so every column of the class stays where it was.
  const exportLine = analysis.exportLine - 1;
  lines[exportLine] = lines[exportLine]!.replace(/export(\s+)default/, (match) => " ".repeat(match.length));
  const own = new Set(analysis.methods.map((method) => method.name));
  const inherited = new Set(input.ancestors.flatMap((ancestor) => ancestor.analysis.methods.map((method) => method.name)));
  const entryPoints: ScriptBundleEntry["entryPoints"] = [{ name: CODE_DEFINE_EXPORT, isAsync: false }];
  const exportsText: string[] = [];
  const asyncMethods = new Set(analysis.methods.filter((method) => method.isAsync).map((method) => method.name));
  for (const row of CODE_LIFECYCLE_METHODS) {
    if (!input.lifecycle.includes(row)) continue;
    const defined = own.has(row.method) || inherited.has(row.method);
    if (row.method === "tick") {
      if (!payload.tickEnabled && !input.isActor) {
        // A Code ancestor that ticks would otherwise run for this class; this class's Tick is off.
        if (inherited.has("tick")) {
          exportsText.push(`export function onTick(ctx) {}`);
          entryPoints.push({ name: "onTick", event: "onTick", isAsync: false, title: "Tick" });
        }
        continue;
      }
      if (!defined) continue;
      // An Actor's Tick Interval is its Actor Defaults' (the host passes the summed delta).
      const interval = input.isActor ? 0 : payload.tickInterval;
      exportsText.push(`export function onTick(ctx) { return ctx.codeTick(ctx, ${JSON.stringify(interval)}); }`);
      entryPoints.push({ name: "onTick", event: "onTick", isAsync: asyncMethods.has("tick"), title: "Tick" });
      continue;
    }
    if (!defined) continue;
    exportsText.push(`export function ${row.event}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(row.method)}, null); }`);
    entryPoints.push({ name: row.event, event: row.event, isAsync: asyncMethods.has(row.method), title: humanizePropertyLabel(row.method) });
  }
  for (const method of analysis.methods) {
    if (codeLifecycleMethod(method.name)) continue;
    const exportName = codeFunctionExportName(method.name);
    const args = method.params.map((param) => `ctx.args[${JSON.stringify(humanizePropertyLabel(param.name))}]`).join(", ");
    const returnKey = codeMethodReturns(method) ? `, ${JSON.stringify(CODE_RETURN_VALUE)}` : "";
    exportsText.push(`export function ${exportName}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(method.name)}, [${args}]${returnKey}); }`);
    entryPoints.push({ name: exportName, isAsync: method.isAsync, title: humanizePropertyLabel(method.name) });
  }
  const source = [
    `export function ${CODE_DEFINE_EXPORT}(${analysis.extendsName}) {`,
    ...lines,
    `return ${analysis.className};`,
    "}",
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
  const variables = analysis.fields.map((field) => {
    const authored = Object.hasOwn(payload.defaults, field.name);
    const value = authored ? payload.defaults[field.name] : field.literal;
    return {
      name: field.variable,
      type: codeFieldType(field),
      ...(authored || !field.computed ? { defaultValue: structuredClone(value) } : {}),
    };
  });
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
    ...(input.isActor ? { actorDefaults: { eventTick: payload.tickEnabled ? "enabled" : "disabled", tickInterval: payload.tickInterval } } : {}),
    ...(payload.source.trim()
      ? { trustGatedNodes: [{ nodeId: CODE_SOURCE_NODE_ID, kind: "code" as const, title: "Code" }] }
      : {}),
  };
  return { entry, diagnostics: [] };
}
