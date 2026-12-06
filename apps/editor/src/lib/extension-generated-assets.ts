import {
  extensionGeneratedGuid, jsIdent,
  type ExtensionLibraryClass, type GraphClassMember, type GraphClassMemberPin, type SerializedGraph,
} from "@haptic/core";
import {
  encodeAssetDocument, extensionGeneratedPathPrefix, extensionPinTypeSpec,
  type ExtensionClassContribution, type ExtensionClassFunction, type ExtensionDescriptor, type ExtensionNodePin,
} from "@haptic/assets";
import { extensionClassFunctionNodeTypeId } from "@haptic/scripting";
import { assetHeaderDependencyMetadata } from "./asset-header-dependencies";
import { isEngineClassId, newAssetFileName } from "./class-asset-lookup";
import { headerMetaForSave } from "../services/project-document-meta";

/** The parent of every generated Class: Create Object makes them, and project Classes extend them. */
const GENERATED_CLASS_PARENT = "Object";

type GraphNode = SerializedGraph["nodes"][number];
type GraphEdge = SerializedGraph["edges"][number];

function gNode(id: string, type: string, x: number, data: Record<string, unknown> = {}): GraphNode {
  return { id, type, position: { x, y: 120 }, data: { ...data, __nodeType: type } };
}

/** A wire between handles: pin names on Input and Output, pin ids on the extension node. */
function gWire(source: string, sourceHandle: string, target: string, targetHandle: string): GraphEdge {
  return { id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle };
}

const EXEC_IN: GraphClassMemberPin = { name: "exec", typeId: "exec", direction: "in" };
const EXEC_OUT: GraphClassMemberPin = { name: "then", typeId: "exec", direction: "out" };

type Extension = Pick<ExtensionDescriptor, "extensionGuid"> & { settings: Pick<ExtensionDescriptor["settings"], "contributes"> };

function memberPin(extension: Extension, pin: ExtensionNodePin, direction: "in" | "out"): GraphClassMemberPin {
  const spec = extensionPinTypeSpec(pin.type, { extensionGuid: extension.extensionGuid, contributes: extension.settings.contributes });
  return { name: pin.name, direction, ...spec };
}

function memberId(classId: string, kind: "property" | "event" | "function", id: string): string {
  return `ext-${classId}-${kind}-${id}`;
}

/**
 * The members of a generated Class. A property is a variable named by its
 * display name (an Expose On Spawn input when required), an event a Bind-only
 * dispatcher, a function a member whose graph calls the game library.
 */
function classMembers(extension: Extension, declared: ExtensionClassContribution): GraphClassMember[] {
  const spec = (type: ExtensionClassContribution["properties"][number]["type"]) =>
    extensionPinTypeSpec(type, { extensionGuid: extension.extensionGuid, contributes: extension.settings.contributes });
  return [
    ...declared.properties.map((property): GraphClassMember => ({
      id: memberId(declared.id, "property", property.id),
      kind: "variable",
      name: property.displayName,
      ...spec(property.type),
      ...(property.default !== undefined ? { defaultValue: property.default } : {}),
      ...(property.required ? { exposeOnSpawn: true, required: true } : {}),
    })),
    ...declared.events.map((event): GraphClassMember => ({
      id: memberId(declared.id, "event", event.id),
      kind: "dispatcher",
      name: event.displayName,
      external: true,
      pins: event.pins.map((pin) => memberPin(extension, pin, "in")),
    })),
    ...declared.functions.map((fn): GraphClassMember => ({
      id: memberId(declared.id, "function", fn.id),
      kind: "function",
      name: fn.displayName,
      ...(fn.pure ? { pure: true } : {}),
      ...(fn.latent ? { async: true } : {}),
      ...(fn.category ? { category: fn.category } : {}),
      // Exec rows even when pure (its Calls still have none): a graph without them roots its Input on a stand-in
      // exec pin when the function has no inputs, and its Output would never run.
      pins: [
        EXEC_IN, EXEC_OUT,
        ...fn.inputs.map((pin) => memberPin(extension, pin, "in")),
        ...fn.outputs.map((pin) => memberPin(extension, pin, "out")),
      ],
    })),
  ];
}

/** A function's graph: Input and Output around the one internal node that calls the game library with Self first. */
function functionGraph(extension: Extension, classId: string, fn: ExtensionClassFunction, member: GraphClassMember) {
  const input = gNode(`${member.id}-input`, "flow.function.input", 80, { title: "Input", __protected: true, pins: member.pins });
  const output = gNode(`${member.id}-output`, "flow.function.output", 760, { title: "Output", __protected: true, pins: member.pins });
  const call = gNode(`${member.id}-call`, extensionClassFunctionNodeTypeId(extension.extensionGuid, classId, fn.id), 420);
  return {
    nodes: [input, call, output],
    edges: [
      ...(fn.pure
        ? [gWire(input.id, EXEC_IN.name, output.id, EXEC_OUT.name)]
        : [gWire(input.id, EXEC_IN.name, call.id, "execIn"), gWire(call.id, "execOut", output.id, EXEC_OUT.name)]),
      ...fn.inputs.map((pin) => gWire(input.id, pin.name, call.id, pin.id)),
      ...fn.outputs.map((pin) => gWire(call.id, pin.id, output.id, pin.name)),
    ],
  };
}

/** The generated Class document of one manifest class. */
export function extensionClassGraph(extension: Extension, declared: ExtensionClassContribution): SerializedGraph {
  const members = classMembers(extension, declared);
  const functionGraphs: NonNullable<SerializedGraph["functionGraphs"]> = {};
  for (const fn of declared.functions) {
    const member = members.find((entry) => entry.id === memberId(declared.id, "function", fn.id))!;
    functionGraphs[member.id] = functionGraph(extension, declared.id, fn, member);
  }
  return { nodes: [], edges: [], members, functionGraphs };
}

/**
 * A manifest class as game code addresses it, derived from the generated
 * Class's own members, so the two cannot drift: a property's variable is its
 * member's name, the key scripts read and write it under, and an event's
 * dispatcher is `jsIdent` of its member's name, the key Bind and the runtime
 * use (the compiler's dispatcher key).
 */
export function extensionLibraryClass(extension: Extension, declared: ExtensionClassContribution): ExtensionLibraryClass {
  const members = new Map(classMembers(extension, declared).map((member) => [member.id, member]));
  return {
    id: declared.id,
    displayName: declared.displayName,
    properties: declared.properties.map((property) => ({
      id: property.id,
      variable: members.get(memberId(declared.id, "property", property.id))!.name,
      displayName: property.displayName,
      required: property.required,
    })),
    events: declared.events.map((event) => ({
      id: event.id,
      dispatcher: jsIdent(members.get(memberId(declared.id, "event", event.id))!.name),
      pins: event.pins.map((pin) => pin.id),
    })),
  };
}

/**
 * The classes of an extension that become generated Class assets: all but
 * those using an engine class name, which a refresh diagnostic reports.
 */
export function generatedExtensionClasses(extension: Extension): ExtensionClassContribution[] {
  return (extension.settings.contributes.classes ?? []).filter((declared) => !isEngineClassId(declared.id));
}

/** `ExtensionGameLibrary.classes`: what game code addresses, for every generated Class. */
export function extensionLibraryClasses(extension: Extension): ExtensionLibraryClass[] {
  return generatedExtensionClasses(extension).map((declared) => extensionLibraryClass(extension, declared));
}

/**
 * The Class and Enum assets an extension's `contributes.classes` and
 * `contributes.enums` declare, encoded as a save writes them, at paths under
 * `extensionGeneratedPathPrefix`. `versionFor` is the current schema version
 * of an asset type.
 */
export async function generateExtensionAssets(
  extension: Extension,
  versionFor: (type: string) => number,
): Promise<{ path: string; bytes: Uint8Array }[]> {
  const prefix = extensionGeneratedPathPrefix(extension.extensionGuid);
  const files: { path: string; bytes: Uint8Array }[] = [];
  for (const declared of extension.settings.contributes.enums ?? []) {
    const guid = extensionGeneratedGuid(extension.extensionGuid, "enum", declared.id);
    const payload = { kind: "enum", guid, name: declared.displayName, members: declared.members.map((member, value) => ({ name: member.name, value })) };
    files.push({
      path: `${prefix}/${newAssetFileName("Enum", declared.id)}`,
      bytes: await encodeAssetDocument({ type: "Enum", name: declared.displayName, guid, version: versionFor("Enum"), payload }, {
        parentClass: null,
        headerMeta: headerMetaForSave("Enum", payload),
        dependencyMetadata: assetHeaderDependencyMetadata("Enum", payload),
      }),
    });
  }
  for (const declared of generatedExtensionClasses(extension)) {
    const guid = extensionGeneratedGuid(extension.extensionGuid, "class", declared.id);
    const graph = extensionClassGraph(extension, declared);
    const payload = graph as unknown as Record<string, unknown>;
    files.push({
      path: `${prefix}/${newAssetFileName("Class", declared.id)}`,
      bytes: await encodeAssetDocument({ type: "Class", name: declared.displayName, guid, version: versionFor("Class"), payload }, {
        parentClass: GENERATED_CLASS_PARENT,
        headerMeta: headerMetaForSave("Class", graph),
        dependencyMetadata: assetHeaderDependencyMetadata("Class", payload, [], GENERATED_CLASS_PARENT),
      }),
    });
  }
  return files;
}
