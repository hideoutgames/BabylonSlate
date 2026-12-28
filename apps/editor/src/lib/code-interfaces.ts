/**
 * Script Interfaces in Code. A class writes `implements <Interface>` (the Interface asset's name as an identifier) and
 * implements each of its functions with the public method named after it in camelCase (`Take Damage` →
 * `takeDamage`): parameters in the function's input order, the result its one output's value, an object of its outputs
 * by camelCase name, or nothing. The compile resolves the names against the project's Interface assets (their saved
 * headers carry the functions), and the class's bundle then carries `implementedInterfaces` and
 * `interfaceImplementations` as a graph Class implementing the same interface does, so graphs' Call Interface reaches it.
 * An interface's name is also a value in Code (`codeInterfaceValueSource`), which `Engine.Interfaces` takes.
 */
import type { InterfaceMethod, InterfaceMethodPin } from "@haptic/scripting";
import { camelCaseName, jsIdent, pinTypeForVariable, typeDefaultLiteral, type DefaultSchemas } from "@haptic/scripting";
import type { ClassAssetRef } from "./class-asset-lookup";
import type { CodeMethod, CodeSourceAnalysis, CodeSourceDiagnostic } from "./code-source";

/** A project Interface asset as Code reaches it. */
export interface CodeInterfaceAsset {
  guid: string;
  /** Its name in the Content Browser. */
  name: string;
  path: string;
  methods: readonly InterfaceMethod[];
}

/** One interface function a Code class implements, and the method that does it. */
export interface CodeInterfaceFunction {
  iface: CodeInterfaceAsset;
  method: InterfaceMethod;
  /** The implementing method's name: the function's name in camelCase. */
  methodName: string;
  inputs: readonly InterfaceMethodPin[];
  outputs: readonly InterfaceMethodPin[];
}

/** An Interface asset's name as Code writes it: `Interactable`; a name with spaces has underscores (`Can_Open`). */
export function codeInterfaceIdentifier(name: string): string {
  return name.replace(/[^A-Za-z0-9_$]+/g, "_");
}

/** The Interface assets among `assets` (the project's and its enabled plugins'), from their saved headers. */
export function codeInterfaceCatalog(assets: ReadonlyArray<ClassAssetRef>): CodeInterfaceAsset[] {
  return assets.flatMap((asset) => {
    if (asset.header.type !== "ScriptInterface" || !asset.header.guid) return [];
    const methods = asset.header.payload?.methods;
    return [{
      guid: asset.header.guid,
      name: asset.header.name,
      path: asset.path ?? asset.header.name,
      // A function saved without an id takes its name (`asScriptInterfaceAsset` reads it the same way).
      methods: Array.isArray(methods)
        ? (methods as Array<InterfaceMethod & { id?: string }>).map((method) => ({ ...method, id: method.id || method.name }))
        : [],
    }];
  });
}

/** The interface `implements <name>` names, or why there is none. */
export function resolveCodeInterface(name: string, catalog: readonly CodeInterfaceAsset[]): { iface: CodeInterfaceAsset } | { error: string } {
  const matches = catalog.filter((entry) => codeInterfaceIdentifier(entry.name) === name);
  if (matches.length === 1) return { iface: matches[0]! };
  if (matches.length > 1) {
    return { error: `${name} is ambiguous: ${matches.map((entry) => entry.path).sort().join(" and ")} are both named so. Rename one of them.` };
  }
  return { error: `Unknown interface ${name}.` };
}

/** Each function of `interfaces` by the name of the method that implements it; the first interface's wins a name two share. */
export function codeInterfaceFunctions(interfaces: readonly CodeInterfaceAsset[]): Map<string, CodeInterfaceFunction> {
  const functions = new Map<string, CodeInterfaceFunction>();
  for (const iface of interfaces) {
    for (const method of iface.methods) {
      const methodName = camelCaseName(method.name);
      if (!methodName || functions.has(methodName)) continue;
      const data = method.pins.filter((pin) => pin.typeId !== "exec");
      functions.set(methodName, {
        iface, method, methodName,
        inputs: data.filter((pin) => pin.direction !== "out"),
        outputs: data.filter((pin) => pin.direction === "out"),
      });
    }
  }
  return functions;
}

/** The export a graph's Call Interface runs for an interface function: its name as an identifier, as a graph implementation's. */
export function codeInterfaceExportName(fn: Pick<CodeInterfaceFunction, "method">): string {
  return jsIdent(fn.method.name);
}

/** The 1-based line and column of `offset` in `source`. */
function lineColumnOf(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, offset));
  return { line: before.split("\n").length, column: offset - (before.lastIndexOf("\n") + 1) + 1 };
}

/**
 * The problems of a class's interfaces: a name that is no interface (or two), a function whose method would be an
 * engine member of the class's base (`beginPlay`, `beginOverlap`: the method is only the engine's entry point, so Call
 * Interface would run nothing), a function no method implements (its own or a Code parent's), and an implementing method
 * that takes more required parameters than the function passes.
 */
export function codeInterfaceDiagnostics(
  analysis: Pick<CodeSourceAnalysis, "implementsNames" | "methods" | "className">,
  source: string,
  catalog: readonly CodeInterfaceAsset[],
  inheritedMethods: ReadonlyArray<Pick<CodeMethod, "name">> | readonly string[],
  engine: { members: ReadonlyArray<{ name: string; title: string }>; baseName: string } = { members: [], baseName: "" },
): { interfaces: CodeInterfaceAsset[]; diagnostics: CodeSourceDiagnostic[] } {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const interfaces: CodeInterfaceAsset[] = [];
  const inherited = new Set(inheritedMethods.map((method) => typeof method === "string" ? method : method.name));
  for (const written of analysis.implementsNames) {
    const at = { ...lineColumnOf(source, written.range.start), length: written.name.length };
    const resolved = resolveCodeInterface(written.name, catalog);
    if ("error" in resolved) {
      diagnostics.push({ code: "code.interface", message: resolved.error, ...at });
      continue;
    }
    if (interfaces.includes(resolved.iface)) continue;
    interfaces.push(resolved.iface);
    for (const fn of codeInterfaceFunctions([resolved.iface]).values()) {
      const member = engine.members.find((entry) => entry.name === fn.methodName);
      if (member) {
        diagnostics.push({
          code: "code.interface_engine_member",
          message: `${analysis.className || "This class"} implements ${written.name}, but its ${fn.method.name} function would be ${fn.methodName}, which is ${engine.baseName}'s ${member.title}; rename the function in ${written.name}.`,
          ...at,
        });
        continue;
      }
      const own = analysis.methods.find((method) => method.name === fn.methodName);
      if (!own && !inherited.has(fn.methodName)) {
        // A function the interface does not require may be left out: a warning, and a call returns its outputs' defaults.
        const required = fn.method.requireImplementation !== false;
        diagnostics.push({
          code: "code.interface_method",
          ...(required ? {} : { severity: "warning" as const }),
          message: required
            ? `${analysis.className || "This class"} implements ${written.name} but has no ${fn.methodName} method for its ${fn.method.name} function.`
            : `${analysis.className || "This class"} implements ${written.name} without a ${fn.methodName} method for its ${fn.method.name} function; a call of it returns its outputs' defaults.`,
          ...at,
        });
        continue;
      }
      const required = own?.params.filter((param) => !param.optional).length ?? 0;
      if (own && required > fn.inputs.length) {
        diagnostics.push({
          code: "code.interface_params",
          severity: "warning",
          message: `${own.name} takes ${required} required parameters, but ${written.name}'s ${fn.method.name} passes ${fn.inputs.length}: the others are undefined.`,
          line: own.line,
          column: own.column,
          length: own.name.length,
        });
      }
    }
  }
  return { interfaces, diagnostics };
}

/**
 * The value an interface's name is in Code: what `Engine.Interfaces` reads to call it, as JavaScript. Its `guid` is the
 * asset's; each function, by its camelCase name, has its name, its inputs' names in order and its outputs (each with
 * its camelCase field and the value it has when nothing answers, as Call Interface's outputs read it: its type's default, with
 * `schemas` an Enum's first member and a new value of a Structure).
 */
export function codeInterfaceValueSource(iface: CodeInterfaceAsset, schemas?: DefaultSchemas): string {
  const methods = [...codeInterfaceFunctions([iface]).values()].map((fn) => {
    const outputs = fn.outputs.map((pin) =>
      `{ field: ${JSON.stringify(camelCaseName(pin.name))}, output: ${JSON.stringify(pin.name)}, fallback: () => (${typeDefaultLiteral(pinTypeForVariable(pin), schemas)}) }`);
    return `${JSON.stringify(fn.methodName)}: Object.freeze({ name: ${JSON.stringify(fn.method.name)}, inputs: ${JSON.stringify(fn.inputs.map((pin) => pin.name))}, outputs: [${outputs.join(", ")}] })`;
  });
  return `Object.freeze({ guid: ${JSON.stringify(iface.guid)}, name: ${JSON.stringify(iface.name)}, methods: Object.freeze({ ${methods.join(", ")} }) })`;
}
