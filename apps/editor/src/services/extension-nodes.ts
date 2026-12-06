import {
  extensionPinTypeSpec, type ExtensionCall, type ExtensionDescriptor, type ExtensionNodeContribution, type ExtensionNodePin,
} from "@haptic/assets";
import {
  EXEC, extensionClassFunctionNodeTypeId, extensionNodeTypeId, pin, pinTypeForVariable, type NodeDefinition, type NodeRegistry, type PinType,
} from "@haptic/scripting";
import { generatedExtensionClasses } from "../lib/extension-generated-assets";

/** The graph pin type of an extension pin: own asset types and enums resolve against the extension. */
function pinTypeOf(extension: ExtensionDescriptor, extensionPin: ExtensionNodePin): PinType {
  return pinTypeForVariable(extensionPinTypeSpec(extensionPin.type, {
    extensionGuid: extension.extensionGuid, contributes: extension.settings.contributes,
  }));
}

/**
 * Module-scope helper every extension node calls through: a missing library
 * (failed to load, or disabled since the compile) or export fails with a clear
 * error instead of a TypeError. `extensions` is the compiled module's shim parameter.
 */
const CALL_HELPER = `function __extensionCall(library, name) {
  const fn = extensions[library]?.[name];
  if (typeof fn !== "function") throw new Error(\`Extension library \${library} has no function \${name}.\`);
  return fn;
}`;

type CallNode = Pick<NodeDefinition, "id" | "title" | "category"> & Partial<Pick<NodeDefinition, "description" | "hosts" | "internal">>;

/**
 * A node calling the export `call` of the extension's game library: inputs as
 * positional arguments (after Self when `self`), one output from the return
 * value, several from its keys, latent awaited.
 */
function callDefinition(extension: ExtensionDescriptor, node: ExtensionCall, shape: CallNode, self: boolean): NodeDefinition {
  const callee = `__extensionCall(${JSON.stringify(extension.settings.libraryName)}, ${JSON.stringify(node.call)})`;
  const callWith = (ctx: Parameters<NodeDefinition["codegen"]>[0]) =>
    `${callee}(${[...(self ? ["ctx.self"] : []), ...node.inputs.map((input) => ctx.input(input.id))].join(", ")})`;
  const dataPins = [
    ...node.inputs.map((input) => pin(input.id, input.name, "in", pinTypeOf(extension, input), "data", true, input.default)),
    ...node.outputs.map((output) => pin(output.id, output.name, "out", pinTypeOf(extension, output))),
  ];
  return {
    ...shape,
    ...(node.pure ? { pure: true } : {}),
    ...(node.latent ? { latent: true } : {}),
    // Every Extension node calls its Extension's game code, so each one needs a trusted project.
    trustGate: "extension",
    pins: () => node.pure ? dataPins : [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), ...dataPins],
    codegen: (ctx) => {
      ctx.hoist(CALL_HELPER);
      const call = callWith(ctx);
      if (node.pure) {
        if (node.outputs.length === 1) return { [node.outputs[0]!.id]: call };
        const result = ctx.shared?.(call) ?? call;
        return Object.fromEntries(node.outputs.map((output) => [output.id, `(${result})?.[${JSON.stringify(output.id)}]`]));
      }
      const value = node.latent ? `(yield ${call})` : call;
      if (node.outputs.length === 0) {
        ctx.emit(`${value};`);
      } else if (node.outputs.length === 1) {
        ctx.emit(`${ctx.output(node.outputs[0]!.id)} = ${value};`);
      } else {
        // Several outputs read the keys of the object the export returns.
        const bindings = node.outputs.map((output) => `${JSON.stringify(output.id)}: ${ctx.output(output.id)}`).join(", ");
        ctx.emit(`({ ${bindings} } = (${value}) ?? {});`);
      }
    },
  };
}

function nodeDefinition(extension: ExtensionDescriptor, node: ExtensionNodeContribution): NodeDefinition {
  return callDefinition(extension, node, {
    id: extensionNodeTypeId(extension.extensionGuid, node.id),
    title: node.title,
    category: node.category ?? extension.settings.displayName,
    ...(node.description ? { description: node.description } : {}),
    ...(node.hosts.length ? { hosts: node.hosts } : {}),
  }, false);
}

/**
 * The internal nodes inside the generated Classes' function graphs, one per
 * class function: never in Add Node; each calls its export with the object
 * (`ctx.self`) first. Graphs reach them through the Class's function members.
 */
function classFunctionDefinitions(extension: ExtensionDescriptor): NodeDefinition[] {
  return generatedExtensionClasses(extension).flatMap((declared) => declared.functions.map((fn) => callDefinition(extension, fn, {
    id: extensionClassFunctionNodeTypeId(extension.extensionGuid, declared.id, fn.id),
    title: fn.displayName,
    category: declared.displayName,
    internal: true,
  }, true)));
}

/** The Class graph nodes a gameplay extension declares in `contributes.nodes`, and its class functions' internal nodes. */
export function extensionNodeDefinitions(extension: ExtensionDescriptor): NodeDefinition[] {
  if (extension.invalid || extension.settings.editorOnly) return [];
  return [
    ...(extension.settings.contributes.nodes ?? []).map((node) => nodeDefinition(extension, node)),
    ...classFunctionDefinitions(extension),
  ];
}

const registeredIds = new WeakMap<NodeRegistry, string[]>();
let fingerprint = "[]";

/**
 * Replaces the extension nodes in `registry` with those of `extensions`
 * (enabled gameplay packages). A graph keeps nodes whose extension went away;
 * validation reports them until the extension returns or the node is removed.
 */
export function syncExtensionNodes(registry: NodeRegistry, extensions: readonly ExtensionDescriptor[]): void {
  for (const id of registeredIds.get(registry) ?? []) registry.unregister(id);
  const definitions = extensions.flatMap(extensionNodeDefinitions);
  for (const definition of definitions) registry.register(definition);
  registeredIds.set(registry, definitions.map((definition) => definition.id));
  fingerprint = JSON.stringify(extensions.filter((extension) => extensionNodeDefinitions(extension).length > 0).map((extension) => [
    // Pins name the extension's own asset types and enums; class functions are nodes too.
    extension.extensionGuid, extension.settings.libraryName, extension.settings.displayName, extension.settings.contributes.nodes,
    extension.settings.contributes.assetTypes, extension.settings.contributes.enums, extension.settings.contributes.classes,
  ]));
}

/** Identity of the registered extension nodes, for compile and Add Node caches. */
export function extensionNodesFingerprint(): string {
  return fingerprint;
}
