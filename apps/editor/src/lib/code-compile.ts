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
import type { ScriptBundleDispatcher, ScriptBundleEntry } from "@haptic/bridge";
import { nextCopyName } from "@haptic/assets";
import {
  classHeaderMeta,
  formatMemberName,
  normalizeCodeAsset,
  type ClassHeaderMeta,
  type ClassHeaderPin,
  type ConsoleCommandMetadata,
} from "@haptic/core";
import { codeBaseBeginsOnLoad, codeBaseIsReferencedObject, codeBaseMembersFor, codeBaseTicksOnPause, engineClassAncestry, type CodeBaseMember, type CodeBaseMemberParam, type CodeBaseMemberResult } from "@haptic/object-model";
import { codeBaseTicks, engineMembersByName } from "./code-members";
import { jsIdent } from "@haptic/scripting";
import { isReservedConsoleCommandName } from "@haptic/debugger";
import { CODE_DEBUG_COMMAND_STATIC, hasCodeSourceErrors, type CodeDebugCommand, type CodeDispatcher, type CodeField, type CodeMethod, type CodeMethodParam, type CodeSourceAnalysis, type CodeSourceDiagnostic } from "./code-source";
import { codeMemberDiagnostics } from "./code-validation";
import { camelCaseName } from "@haptic/scripting";
import { codeInterfaceExportName, codeInterfaceFunctions, type CodeInterfaceAsset, type CodeInterfaceFunction } from "./code-interfaces";
import { codeDefaultValue, codeFieldValueType, codePinValueType, type CodeTypeNames } from "./code-types";

/** The export that defines a Code asset's class (`CODE_DEFINE_EXPORT` in the runtime). */
export const CODE_DEFINE_EXPORT = "__define";
/** The output a graph's Call of a Code method reads its result from. */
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
  /** Its Code ancestors' sealed methods (`@sealed`), each with the class that seals it, nearest first. */
  sealedAncestorMethods?: ReadonlyMap<string, string>;
  /** The engine members its base gives `this` (`codeApiMembersOf`), which a method of the same name overrides. */
  inheritedMembers?: ReadonlySet<string>;
  /** The Document id diagnostics and anchors name (`code:<path>`). */
  graphId: string;
  /** The Script Interfaces its `implements` names (`codeInterfaceDiagnostics`), and those its Code ancestors name. */
  interfaces?: readonly CodeInterfaceAsset[];
  inheritedInterfaces?: readonly CodeInterfaceAsset[];
  /** The project's class, Enum and Structure names field annotations may use (`codeFieldValueType`). */
  types?: CodeTypeNames;
  /** Its root engine base (`Actor`, `FunctionLibrary`, …): only a class whose objects others hold has Event Dispatchers. */
  engineBase?: string;
  /** The Event Dispatchers of its Code ancestors, by the names graphs show (`Died`), which it cannot declare again. */
  ancestorDispatchers?: readonly string[];
}

/**
 * A dispatcher's inputs as a graph Class's dispatcher member stores them: each value's id, name and type, in order. The
 * id comes from its label in the source, as a method parameter's does, or from its place among those without one, so a
 * graph's wires and typed values never hang on the name shown.
 */
export function codeDispatcherPins(dispatcher: Pick<CodeDispatcher, "name" | "values">, types?: CodeTypeNames): ClassHeaderPin[] {
  const used: string[] = [];
  let unlabelled = 0;
  return dispatcher.values.map((value) => {
    // An unlabelled value is named as graphs name a new input: NewInput, NewInput_1, …
    const name = value.label ? formatMemberName(value.label) : nextCopyName("NewInput", used);
    used.push(name);
    const { typeId, typeClassId, container } = codePinValueType(value.annotation, types);
    return {
      id: `code:${dispatcher.name}:${value.label || unlabelled++}`, name, typeId,
      ...(typeClassId ? { typeClassId } : {}), ...(container ? { container } : {}), direction: "in" as const,
    };
  });
}

/** A dispatcher as the bundle lists it, as `classMetadataFromGraph` lists a graph Class's. */
function bundleDispatcher(dispatcher: CodeDispatcher, types?: CodeTypeNames): ScriptBundleDispatcher {
  return {
    name: dispatcher.dispatcherName,
    pins: codeDispatcherPins(dispatcher, types).map(({ name, typeId, typeClassId, container }) => ({
      name, typeId: typeId ?? "wildcard", ...(typeClassId ? { typeClassId } : {}), ...(container === "array" || container === "map" ? { container } : {}),
    })),
  };
}

/** "A Debug Command", "An Editor Utility Object". */
function withArticle(name: string): string {
  return `${/^[AEIOU]/.test(name) ? "An" : "A"} ${name}`;
}

/**
 * The Event Dispatchers a class may not declare: on a base whose objects no other code holds (a Function Library, a
 * Debug Command, a Behaviour Tree node), and under a name a Code parent's dispatcher has (a field of any kind), as a graph
 * Class may not redeclare its parent's dispatcher.
 */
function dispatcherDiagnostics(analysis: CodeSourceAnalysis, input: CodeCompileInput): CodeSourceDiagnostic[] {
  const diagnostics: CodeSourceDiagnostic[] = [];
  // An Editor Utility Object runs on the editor's own object of its class, which no other code holds.
  if (input.engineBase && (!codeBaseIsReferencedObject(input.engineBase) || engineClassAncestry(input.engineBase).includes("EditorUtilityObject"))) {
    for (const dispatcher of analysis.dispatchers) {
      diagnostics.push({
        code: "code.dispatcher_no_object",
        message: `${withArticle(input.baseName)} is no object other code holds, so it cannot have Event Dispatchers.`,
        line: dispatcher.line, column: dispatcher.column, length: dispatcher.name.length,
      });
    }
  }
  const inherited = new Set(input.ancestorDispatchers ?? []);
  for (const field of [...analysis.dispatchers, ...analysis.fields]) {
    const shown = formatMemberName(field.name);
    if (!inherited.has(shown)) continue;
    diagnostics.push({
      code: "code.dispatcher_redeclared",
      message: `${input.parentName} already has the Event Dispatcher ${shown}; a child class cannot declare it again.`,
      line: field.line, column: field.column, length: field.name.length,
    });
  }
  return diagnostics;
}

/**
 * What a graph reads from a Code method's result: an engine member's, or an interface function's outputs (one is the
 * value; several are the result's fields by camelCase name).
 */
export type CodeCallResult = CodeBaseMemberResult | { kind: "outputs"; outputs: Array<{ field: string; output: string }> };

/** The result an interface function's implementation hands its caller: its outputs, or nothing. */
function interfaceResult(fn: CodeInterfaceFunction): CodeCallResult | undefined {
  if (fn.outputs.length === 0) return undefined;
  if (fn.outputs.length === 1) return { kind: "output", output: fn.outputs[0]!.name };
  return { kind: "outputs", outputs: fn.outputs.map((pin) => ({ field: camelCaseName(pin.name), output: pin.name })) };
}

export interface CodeCompileResult {
  /** Null when the source has errors. */
  entry: ScriptBundleEntry | null;
  diagnostics: CodeSourceDiagnostic[];
}

/** The export name a graph's Call reaches a Code method by: its Title Case name as an identifier. */
export function codeFunctionExportName(method: string): string {
  return jsIdent(formatMemberName(method));
}

/**
 * Whether a method's result is a value a graph reads (a return annotation that is not void, or a `return <value>`).
 * An `async` method's is the value its Promise settles to (`Promise<number>` reads as a number): a graph's Call waits
 * for it.
 */
export function codeMethodReturns(method: Pick<CodeMethod, "returnAnnotation" | "returnsValue">): boolean {
  const annotation = method.returnAnnotation.replace(/\s+/g, "");
  if (annotation) return !/^(?:void|undefined|never|Promise<(?:void|undefined|never)>)$/.test(annotation);
  return method.returnsValue;
}

/**
 * The authored column of each column of a compiled line (`map[column - 1]`, 1-based), empty when none moved. The strip
 * only removes text (a type, `!`, `as T`), so each compiled character is matched to the next equal character as
 * written.
 */
export function codeColumnMap(compiled: string, authored: string): number[] {
  if (compiled === authored) return [];
  const map: number[] = [];
  let at = 0;
  for (let index = 0; index < compiled.length; index++) {
    while (at < authored.length && authored[at] !== compiled[index]) at++;
    map.push(at < authored.length ? at + 1 : index + 1);
    at++;
  }
  return map;
}

/** `this.tickEnabled` or `this.tickInterval` set in a class whose base never ticks, or `this.tickOnPause` or `this.beginPlayOnLoad` in one without it: it does nothing. */
function tickSettingDiagnostics(analysis: Pick<CodeSourceAnalysis, "stripped">, members: readonly CodeBaseMember[], base: string): CodeSourceDiagnostic[] {
  const ticks = codeBaseTicks(members), onPause = codeBaseTicksOnPause(base), onLoad = codeBaseBeginsOnLoad(base);
  if (ticks && onPause && onLoad) return [];
  return analysis.stripped.split("\n").flatMap((text, index): CodeSourceDiagnostic[] =>
    [...text.matchAll(/\bthis\s*\.\s*(tickEnabled|tickInterval|tickOnPause|beginPlayOnLoad)\s*=(?!=)/g)].filter((match) => match[1] === "tickOnPause" ? !onPause : match[1] === "beginPlayOnLoad" ? !onLoad : !ticks).map((match) => ({
      code: "code.tick_setting",
      severity: "warning",
      message: match[1] === "tickOnPause" ? "tickOnPause does nothing here: only actors and the Game Instance have Tick on Pause."
        : match[1] === "beginPlayOnLoad" ? "beginPlayOnLoad does nothing here: only actors that a save can hold have Begin Play on Load." : `${match[1]} does nothing here: this class's base does not tick.`,
      line: index + 1,
      column: match.index! + text.slice(match.index!).indexOf(match[1]!) + 1,
      length: match[1]!.length,
    })));
}

/** The JavaScript an engine member's parameter reads its value from. */
function memberArgument(param: CodeBaseMemberParam): string {
  if (param.source.kind === "deltaSeconds") return "ctx.deltaSeconds";
  if (param.source.kind === "component") return "ctx.eventComponent";
  return `ctx.args[${JSON.stringify(param.source.key)}]`;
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

/** The console argument type a Debug Command parameter's annotation maps to, with an enum's values; null when none fits. */
export function codeCommandParamType(annotation: string): Pick<ConsoleCommandMetadata["parameters"][number], "type" | "enumValues"> | null {
  const type = annotation.replace(/\s+/g, "");
  if (type === "string") return { type: "string" };
  if (type === "number") return { type: "float" };
  if (type === "boolean") return { type: "bool" };
  // A union of string literals is an enum: the console accepts exactly those words.
  const values = annotation.split("|").map((part) => /^\s*(?:"([^"\\]*)"|'([^'\\]*)')\s*$/.exec(part)).map((match) => match ? match[1] ?? match[2]! : null);
  if (values.length > 0 && values.every((value): value is string => value !== null && value !== "")) return { type: "enum", enumValues: values };
  return null;
}

/** Whether a base's classes are Debug Commands: the engine runs their `run` as a console command. */
export function codeBaseRunsCommands(members: readonly Pick<CodeBaseMember, "eventType">[]): boolean {
  return members.some((member) => member.eventType === "flow.event.commandRun");
}

/**
 * The console command a Debug Command class registers, as a graph Class's Event On Command Run does: only a class
 * that defines `run` itself registers one (a child that inherits its parent's `run` registers none, as a graph child
 * without its own event). Its name, description and category are its `static debugCommand`'s (an empty name is the
 * class id lower-cased, an empty category `game`); its arguments are `run`'s parameters, by name (`string`, `number`,
 * `boolean` or a union of string literals; one with a default or `?` is optional). Undefined for a class without `run`.
 */
export function codeConsoleCommand(
  classId: string,
  analysis: { methods: ReadonlyArray<Pick<CodeMethod, "name" | "params">>; debugCommand?: CodeDebugCommand | null },
): ConsoleCommandMetadata | undefined {
  const run = analysis.methods.find((method) => method.name === CODE_COMMAND_RUN);
  if (!run) return undefined;
  const declared = analysis.debugCommand;
  return {
    name: declared?.name?.trim() || classId.toLowerCase(),
    description: declared?.description ?? "",
    category: declared?.category?.trim() || "game",
    parameters: run.params.flatMap((param) => {
      const kind = codeCommandParamType(param.annotation);
      if (!kind) return [];
      return [{
        name: param.name,
        ...kind,
        ...(param.optional ? { optional: true } : {}),
        ...(param.defaultValue !== undefined ? { defaultValue: param.defaultValue } : {}),
      }];
    }),
  };
}

/** The method a Debug Command's console command runs. */
const CODE_COMMAND_RUN = "run";

/**
 * A Debug Command's problems: `run` parameters the console cannot pass (`code.debug_command_param`), a command named
 * like an engine command (`code.debug_command_name`, as the graph's reserved Command Name), and a `debugCommand` that
 * registers nothing (warnings: on a class that is no Debug Command, or one without its own `run`).
 */
function debugCommandDiagnostics(analysis: CodeSourceAnalysis, members: readonly CodeBaseMember[], classId: string): CodeSourceDiagnostic[] {
  const declared = analysis.debugCommand;
  const at = declared ? { line: declared.line, column: declared.column, length: CODE_DEBUG_COMMAND_STATIC.length } : null;
  if (!codeBaseRunsCommands(members)) {
    return at ? [{ code: "code.debug_command", severity: "warning", message: `${CODE_DEBUG_COMMAND_STATIC} does nothing here: only a Debug Command registers a console command.`, ...at }] : [];
  }
  const run = analysis.methods.find((method) => method.name === CODE_COMMAND_RUN);
  if (!run) {
    return at ? [{ code: "code.debug_command", severity: "warning", message: `${CODE_DEBUG_COMMAND_STATIC} does nothing here: this class has no run of its own, so it registers no command.`, ...at }] : [];
  }
  const diagnostics: CodeSourceDiagnostic[] = [];
  for (const param of run.params) {
    if (codeCommandParamType(param.annotation)) continue;
    diagnostics.push({
      code: "code.debug_command_param",
      message: `${param.name} ${param.annotation ? `is ${param.annotation}` : "has no type"}; a command argument is a string, number, boolean or a union of string literals.`,
      line: run.line,
      column: run.column,
      length: run.name.length,
    });
  }
  const name = codeConsoleCommand(classId, analysis)!.name;
  if (isReservedConsoleCommandName(name)) {
    diagnostics.push({
      code: "code.debug_command_name",
      message: `The command name ${name} is reserved by the engine; give ${CODE_DEBUG_COMMAND_STATIC} another name.`,
      ...(at ?? { line: run.line, column: run.column, length: run.name.length }),
    });
  }
  return diagnostics;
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
    ...tickSettingDiagnostics(analysis, input.members, input.engineBase ?? "Object"),
    ...debugCommandDiagnostics(analysis, input.members, input.classId),
    ...dispatcherDiagnostics(analysis, input),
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
  const callConstant = (result?: CodeCallResult, latent = false): string => {
    const name = `__codeCall${calls.length}`;
    calls.push(`const ${name} = Object.freeze(${JSON.stringify({ classId: input.classId, ...(result ? { result } : {}), ...(latent ? { latent: true } : {}) })});`);
    return name;
  };
  const asyncMethods = new Set(analysis.methods.filter((method) => method.isAsync).map((method) => method.name));
  const memberNames = new Set(input.members.map((member) => member.name));
  // A method that implements an interface function is that function to graphs: its name, its pins (by the interface's
  // input and output names), as a graph implementation is; Call Interface and a graph's Call run the same export.
  const declaredInterfaces = input.interfaces ?? [];
  const implementing = codeInterfaceFunctions([...declaredInterfaces, ...input.inheritedInterfaces ?? []]);
  // Functions are called by their export's name, events by their own: an event exported as a function is gives way.
  const interfaceExports = new Set([...implementing.values()].map(codeInterfaceExportName));
  const eventExport = (event: string): string => interfaceExports.has(event) ? eventExport(`${event}_`) : event;
  for (const member of input.members) {
    const defined = own.has(member.name) || inherited.has(member.name);
    if (member.eventType === "flow.event.tick") {
      if (!defined) continue;
      // The instance's `tickEnabled` and `tickInterval` decide each step (`CodeClassTable.tick`).
      const exportName = eventExport("onTick");
      exportsText.push(`export function ${exportName}(ctx) { return ctx.codeTick(ctx); }`);
      entryPoints.push({ name: exportName, event: "onTick", isAsync: asyncMethods.has("tick"), title: "Tick" });
      continue;
    }
    if (!defined) continue;
    const args = member.eventType === "flow.event.commandRun"
      ? commandArguments(methodFor(member.name, analysis, input.ancestors)?.params ?? [])
      : member.params.map(memberArgument);
    const exportName = member.eventType ? eventExport(member.entry) : member.entry;
    exportsText.push(`export function ${exportName}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(member.name)}, [${args.join(", ")}], ${callConstant(member.result)}); }`);
    entryPoints.push({
      name: exportName,
      ...(member.eventType ? { event: member.entry } : {}),
      isAsync: asyncMethods.has(member.name),
      title: member.title,
      // A component event's method runs for whichever component of the object sends it.
      ...(member.componentEvent ? { anyComponent: true } : {}),
      ...(member.unboundToo ? { unboundToo: true } : {}),
    });
  }
  const interfaceExport = (fn: CodeInterfaceFunction, isAsync: boolean) => {
    const exportName = codeInterfaceExportName(fn);
    const args = fn.inputs.map((pin) => `ctx.args[${JSON.stringify(pin.name)}]`).join(", ");
    exportsText.push(`export function ${exportName}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(fn.methodName)}, [${args}], ${callConstant(interfaceResult(fn), isAsync)}); }`);
    entryPoints.push({ name: exportName, isAsync, title: fn.method.name, inputs: fn.inputs.map((pin) => pin.name), outputs: fn.outputs.map((pin) => pin.name) });
  };
  for (const method of analysis.methods) {
    if (memberNames.has(method.name)) continue;
    const fn = implementing.get(method.name);
    if (fn) {
      interfaceExport(fn, method.isAsync);
      continue;
    }
    const exportName = codeFunctionExportName(method.name);
    const args = method.params.map((param) => `ctx.args[${JSON.stringify(formatMemberName(param.name))}]`).join(", ");
    // A graph's Call waits for an `async` method (`CodeCall.latent`): it goes on once the Promise settles.
    const call = callConstant(codeMethodReturns(method) ? { kind: "output", output: CODE_RETURN_VALUE } : undefined, method.isAsync);
    exportsText.push(`export function ${exportName}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(method.name)}, [${args}], ${call}); }`);
    // Its pins, as a graph function's: Code calling it through its library (`MathLib.double(2)`) passes them in order.
    entryPoints.push({
      name: exportName, isAsync: method.isAsync, title: formatMemberName(method.name),
      inputs: method.params.map((param) => formatMemberName(param.name)), outputs: codeMethodReturns(method) ? [CODE_RETURN_VALUE] : [],
    });
  }
  // An interface this class names whose function a Code parent's method implements: this class's export runs it.
  // A function the class leaves out (one its interface does not require) has no export: a call returns its defaults.
  const implementedHere = (fn: CodeInterfaceFunction) => own.has(fn.methodName) || methodFor(fn.methodName, analysis, input.ancestors) !== undefined;
  for (const fn of codeInterfaceFunctions(declaredInterfaces).values()) {
    if (own.has(fn.methodName) || !implementedHere(fn)) continue;
    interfaceExport(fn, methodFor(fn.methodName, analysis, input.ancestors)?.isAsync === true);
  }
  const implementedInterfaces = declaredInterfaces.map((iface) => iface.guid);
  // The runtime keys an implementation's handler by the interface function's current name (graphs store its id).
  const interfaceImplementations = declaredInterfaces.flatMap((iface) => [...codeInterfaceFunctions([iface]).values()].filter(implementedHere).map((fn) => ({
    interfaceGuid: iface.guid,
    method: fn.method.name,
    exportName: codeInterfaceExportName(fn),
  })));
  const source = [
    `export function ${CODE_DEFINE_EXPORT}(${analysis.extendsName}) {`,
    ...lines,
    `return ${analysis.className};`,
    "}",
    ...calls,
    ...exportsText,
    "",
  ].join("\n");
  // Each line maps a stack frame's column to the authored one: the module's line is the stripped line.
  const authored = payload.source.split("\n");
  // Blanked as the module's line is, so the class keeps its columns there too.
  authored[exportLine] = (authored[exportLine] ?? "").replace(/export(\s+)default/, (match) => " ".repeat(match.length));
  const anchors = lines.map((text, index) => ({
    line: index + 1 + CODE_MODULE_LINE_OFFSET,
    column: 0,
    assetGuid: input.path,
    graphId: input.graphId,
    nodeId: CODE_SOURCE_NODE_ID,
    bodyLine: index + 1,
    bodyColumnMap: codeColumnMap(text, authored[index] ?? text),
  }));
  // A field's initialiser is its default; a placed object or component overrides it for itself.
  // Typed as a graph Class's variable of the same type (`classMetadataFromGraph`); a Map's default is its entries.
  const variables = analysis.fields.map((field) => {
    const { typeId, ...type } = codeFieldValueType(field, input.types);
    return {
      // The header's member id (`code:<field>`), which placed and component values name it by.
      id: `code:${field.name}`,
      name: field.variable,
      type: typeId,
      ...type,
      ...(!field.computed ? { defaultValue: codeDefaultValue(field.literal) } : {}),
    };
  });
  const command = codeBaseRunsCommands(input.members) ? codeConsoleCommand(input.classId, analysis) : undefined;
  // Its Event Dispatchers, as a graph Class's are listed (`classMetadataFromGraph`), and the fields that are them.
  const dispatchers = analysis.dispatchers.map((dispatcher) => bundleDispatcher(dispatcher, input.types));
  const entry: ScriptBundleEntry = {
    assetGuid: input.path,
    classId: input.classId,
    className: input.className,
    source,
    anchors,
    entryPoints,
    parentClassId: input.parentClassId,
    // As a graph Class implementing the same interfaces carries them (`classMetadataFromGraph`).
    ...(implementedInterfaces.length > 0 ? { implementedInterfaces } : {}),
    ...(interfaceImplementations.length > 0 ? { interfaceImplementations } : {}),
    ...(variables.length > 0 ? { variables } : {}),
    ...(dispatchers.length > 0 ? { dispatchers } : {}),
    code: {
      fields: analysis.fields.map((field) => ({ field: field.name, variable: field.variable })),
      // The methods a graph's Call reaches (one export each), which other Code reaches on the class's objects too.
      methods: analysis.methods.filter((method) => !memberNames.has(method.name)).map((method) => method.name),
      ...(analysis.dispatchers.length > 0 ? { dispatchers: analysis.dispatchers.map((dispatcher) => ({ field: dispatcher.name, name: dispatcher.dispatcherName })) } : {}),
    },
    // The console command a graph Debug Command's entry carries (`consoleCommandMetadataFromGraph`), from the same data.
    ...(command ? { command } : {}),
    ...(payload.source.trim()
      ? { trustGatedNodes: [{ nodeId: CODE_SOURCE_NODE_ID, kind: "code" as const, title: "Code" }] }
      : {}),
  };
  return { entry, diagnostics };
}

/** A saved Code asset's header payload: its class members, its fields' values and its root engine base. */
export type CodeHeaderMeta = ClassHeaderMeta & {
  /** The engine base at the root of its parents (`Actor`, `ActorComponent`, …). */
  rootClass: string;
  /** Its public methods that are not engine members, as `super` completion and validation in a child read them. */
  codeMethods: Array<Pick<CodeMethod, "name" | "params" | "returnAnnotation" | "sealed">>;
  /** Its public fields by their source names, with their annotations as written, as `this.` completion in a child lists them. */
  codeFields: Array<Pick<CodeField, "name" | "annotation">>;
};

/**
 * The class members a saved Code asset's header lists, in a Class header's shape (`classHeaderMeta`),
 * so a graph Class extending it reads its functions and variables as it reads a closed Class's:
 * one function per public method (inputs per parameter, a Return Value when it returns one, `async` when a Call
 * waits for it) and
 * one variable per field with an initialiser. A Code Component reads the defaults and root base.
 */
export function codeHeaderMeta(
  analysis: Pick<CodeSourceAnalysis, "methods" | "fields"> & Partial<Pick<CodeSourceAnalysis, "dispatchers">>,
  payload?: unknown,
  rootClass = "Object",
  types?: CodeTypeNames,
  interfaces: { declared?: readonly CodeInterfaceAsset[]; inherited?: readonly CodeInterfaceAsset[] } = {},
): CodeHeaderMeta {
  void payload;
  // An engine member is an override (an entry point the engine calls) or, on another base, an error: never a function.
  // A component event's name (`click`) is a member only of the bases that receive it; elsewhere it is a function.
  const engineMembers = engineMembersByName();
  const ownMembers = new Set(codeBaseMembersFor(rootClass).members.map((member) => member.name));
  const methods = analysis.methods.filter((method) => !engineMembers.has(method.name) && !ownMembers.has(method.name) && !method.isGenerator);
  const implementing = codeInterfaceFunctions([...interfaces.declared ?? [], ...interfaces.inherited ?? []]);
  return {
    ...classHeaderMeta({
      members: [
        // The interfaces its `implements` names, as a graph Class's Interfaces list them.
        ...(interfaces.declared ?? []).map((iface) => ({ id: `code:interface:${iface.guid}`, kind: "interface", name: iface.name, assetGuid: iface.guid })),
        ...analysis.fields.map((field) => ({
          id: `code:${field.name}`,
          kind: "variable",
          name: field.variable,
          ...codeFieldValueType(field, types),
          ...(field.computed ? {} : { defaultValue: codeDefaultValue(field.literal) }),
        })),
        // Its Event Dispatchers, as a graph Class's dispatcher members: graphs Call, Bind and Assign them on its objects.
        ...(analysis.dispatchers ?? []).map((dispatcher) => ({
          id: `code:${dispatcher.name}`,
          kind: "dispatcher",
          name: dispatcher.dispatcherName,
          pins: codeDispatcherPins(dispatcher, types),
        })),
        ...methods.map((method) => {
          const fn = implementing.get(method.name);
          // An interface function's implementation has its name and pins, as a graph implementation's are locked to them.
          if (fn) {
            return {
              id: `code:${method.name}`,
              kind: "function",
              name: fn.method.name,
              async: method.isAsync,
              // A delegate pin's signature is the same type specs a class member's pins hold.
              pins: fn.method.pins.map(({ signature, ...pin }): ClassHeaderPin => ({ ...pin, ...(signature ? { signature: signature as ClassHeaderPin["signature"] } : {}) })),
              implementsInterface: { assetGuid: fn.iface.guid, methodId: fn.method.id },
            };
          }
          return {
            id: `code:${method.name}`,
            kind: "function",
            name: formatMemberName(method.name),
            // Every public method is overridable, by a Code child and by a graph child (which calls up with Call Parent),
            // except one its doc comment seals (`@sealed`) or TypeScript's `private` keeps to the class.
            ...(method.sealed || method.declaredPrivate ? { overridable: false, ...(method.sealed ? { sealed: true as const } : {}) } : { overridable: true }),
            // A Call of an `async` method waits for it, as for a latent function.
            async: method.isAsync,
            pins: [
              // A parameter's id comes from its source name: renaming it in Code is a delete plus an add for graphs.
              ...method.params.map((param) => ({
                id: `code:${method.name}:${param.name}`,
                name: formatMemberName(param.name),
                ...codePinValueType(param.annotation, types),
                direction: "in" as const,
              })),
              ...(codeMethodReturns(method)
                ? [{ name: CODE_RETURN_VALUE, ...codePinValueType(method.returnAnnotation, types), direction: "out" as const }]
                : []),
            ],
          };
        }),
      ],
    }),
    rootClass,
    codeMethods: methods.map((method) => ({ name: method.name, params: method.params, returnAnnotation: method.returnAnnotation, ...(method.sealed ? { sealed: true as const } : {}) })),
    codeFields: analysis.fields.map((field) => ({ name: field.name, annotation: field.annotation })),
  };
}
