import { describe, expect, it } from "vitest";
import {
  createExtensionSettings, decodeAssetDocument, normalizeExtensionContributions, type ExtensionDescriptor,
} from "@haptic/assets";
import { readHassetHeader } from "@haptic/assets/hasset";
import { classVariableKey, extensionGeneratedGuid, loadExtensionGameLibraries, type ExtensionGameLibrary, type SerializedGraph } from "@haptic/core";
import { loadCompiledModule } from "@haptic/runtime";
import { compileGraphDocument, functionGraphExportName } from "../services/script-compiler";
import { materializeLogicGraph, defaultNodeRegistry } from "../services/graph-hydration";
import { validateSerializedGraph } from "../services/graph-validation";
import { syncExtensionNodes } from "../services/extension-nodes";
import { classMemberSymbolsFromGraphs } from "../services/graph-class-symbols";
import { dispatcherNodeData } from "./class-member-nodes";
import { extensionLibraryClasses, generateExtensionAssets } from "./extension-generated-assets";

const GUID = "talk-guid";
const MOOD = extensionGeneratedGuid(GUID, "enum", "mood");
const TALKER = extensionGeneratedGuid(GUID, "class", "Talker");

const contributes = normalizeExtensionContributions({
  assetTypes: [{ id: "line", title: "Line", editorOnly: false, sections: [{ id: "main", title: "Main", fields: [{ id: "text", label: "Text", type: "text" }] }] }],
  enums: [{ id: "mood", displayName: "Mood", members: [{ name: "Calm" }, { name: "Angry" }] }],
  classes: [{
    id: "Talker", displayName: "Talker",
    properties: [
      { id: "script", displayName: "Script", type: "asset", assetType: "line", required: true },
      { id: "mood", displayName: "Current Mood", type: "enum", enum: "mood", default: "Angry" },
    ],
    events: [{ id: "onSaid", displayName: "On Said", pins: [
      { id: "text", name: "Text", type: "string" }, { id: "moods", name: "Moods", type: "array", of: { type: "enum", enum: "mood" } },
    ] }],
    functions: [
      { id: "say", displayName: "Say", call: "say",
        inputs: [{ id: "text", name: "Text", type: "string" }, { id: "loud", name: "Loud", type: "bool", default: true }],
        outputs: [{ id: "said", name: "Said", type: "bool" }] },
      { id: "measure", displayName: "Measure", call: "measure", inputs: [{ id: "text", name: "Text", type: "string" }],
        outputs: [{ id: "length", name: "Length", type: "int" }, { id: "words", name: "Words", type: "int" }] },
      { id: "getMood", displayName: "Get Mood", category: "Mood", call: "getMood", pure: true,
        outputs: [{ id: "mood", name: "Mood", type: "enum", enum: "mood" }] },
      { id: "listen", displayName: "Listen", call: "listen", latent: true, outputs: [{ id: "heard", name: "Heard", type: "string" }] },
      { id: "reset", displayName: "Reset", call: "reset" },
    ],
  }],
});

const extension: ExtensionDescriptor = {
  extensionGuid: GUID, folderName: "talk", folderPath: "extensions/talk", settingsPath: "extensions/talk/extension.json",
  contentPath: "extensions/talk/assets", source: "project", readOnly: false,
  settings: { ...createExtensionSettings("Talk", GUID), editorOnly: false, libraryName: "talk", contributes },
};

const ENUMS = { [MOOD]: { name: "Mood", members: [{ name: "Calm", value: 0 }, { name: "Angry", value: 1 }] } };

async function generated() {
  const files = await generateExtensionAssets(extension, (type) => (type === "Class" ? 7 : 3));
  const [enumFile, classFile] = files;
  return {
    files,
    enumHeader: readHassetHeader(enumFile!.bytes),
    enumDocument: await decodeAssetDocument(enumFile!.bytes),
    classHeader: readHassetHeader(classFile!.bytes),
    graph: (await decodeAssetDocument(classFile!.bytes)).payload as unknown as SerializedGraph,
  };
}

/** Runs one compiled function export as the runtime does: a latent one is a generator awaiting each yield. */
async function invoke(module: Record<string, unknown>, name: string, ctx: Record<string, unknown>): Promise<unknown> {
  const result = (module[name] as (context: unknown) => unknown)(ctx);
  if (!result || typeof (result as Generator).next !== "function") return result;
  const generator = result as Generator<unknown, unknown, unknown>;
  let step = generator.next();
  while (!step.done) step = generator.next(await step.value);
  return step.value;
}

describe("Generated extension assets", () => {
  it("write each enum as an Enum asset and each class as a Class asset of Object, at stable guids in the generated folder", async () => {
    const { files, enumHeader, enumDocument, classHeader } = await generated();
    expect(files.map((file) => file.path)).toEqual([
      "extension-generated/talk-guid/mood.hasset",
      "extension-generated/talk-guid/Talker.class.hasset",
    ]);
    expect([enumHeader.type, enumHeader.name, enumHeader.guid, enumHeader.version]).toEqual(["Enum", "Mood", MOOD, 3]);
    expect(enumDocument.payload).toEqual({ kind: "enum", guid: MOOD, name: "Mood", members: [{ name: "Calm", value: 0 }, { name: "Angry", value: 1 }] });
    expect([classHeader.type, classHeader.name, classHeader.guid, classHeader.version, classHeader.parentClass]).toEqual(["Class", "Talker", TALKER, 7, "Object"]);
  });

  it("declare the members closed Classes read from the header: a required Expose on Spawn variable, Bind-only dispatchers and waiting functions", async () => {
    const { classHeader } = await generated();
    const meta = classHeader.payload as Record<string, unknown>;
    expect(meta.variables).toEqual([
      { id: "ext-Talker-property-script", name: "Script", typeId: "asset", typeClassId: "extension.talk-guid.line", exposeOnSpawn: true, required: true },
      { id: "ext-Talker-property-mood", name: "Current Mood", typeId: "enum", typeClassId: MOOD, defaultValue: "Angry" },
    ]);
    expect(meta.dispatchers).toEqual([{ id: "ext-Talker-event-onSaid", name: "On Said", external: true, pins: [
      { name: "Text", typeId: "string", direction: "in" },
      { name: "Moods", typeId: "enum", typeClassId: MOOD, container: "array", direction: "in" },
    ] }]);
    const functions = meta.functions as Array<{ name: string; pure?: true; async?: true; category?: string }>;
    expect(functions.map(({ name, pure, async, category }) => ({ name, pure, async, category }))).toEqual([
      { name: "Say", pure: undefined, async: undefined, category: undefined },
      { name: "Measure", pure: undefined, async: undefined, category: undefined },
      { name: "Get Mood", pure: true, async: undefined, category: "Mood" },
      { name: "Listen", pure: undefined, async: true, category: undefined },
      { name: "Reset", pure: undefined, async: undefined, category: undefined },
    ]);
  });

  it("compile with the Class compiler, every wire kept and no diagnostics, each function calling its export with Self first and returning each output", async () => {
    const { graph } = await generated();
    syncExtensionNodes(defaultNodeRegistry(), [extension]);
    try {
      for (const [memberId, slice] of Object.entries(graph.functionGraphs!)) {
        // A wire whose handle names no pin is dropped silently, so every one must survive.
        expect(materializeLogicGraph(slice, memberId, "function", { enums: ENUMS }).edges, memberId).toHaveLength(slice.edges.length);
      }
      expect(validateSerializedGraph(graph, {
        assetGuid: TALKER, graphId: "event-graph", classId: "Talker", enums: ENUMS, parentOf: (id) => (id === "Talker" ? "Object" : null),
        members: classMemberSymbolsFromGraphs({ Talker: graph }, { parentOf: (id) => (id === "Talker" ? "Object" : null) }),
      })).toEqual([]);
      const compiled = compileGraphDocument(graph, {
        path: "extension-generated/talk-guid/Talker.class.hasset", parentClassId: "Object", enums: ENUMS, stripDevelopmentOnly: true,
      })!;
      expect(compiled.trustGatedNodes?.map((node) => [node.nodeId, node.kind]).sort()).toEqual(
        ["getMood", "listen", "measure", "reset", "say"].map((id) => [`ext-Talker-function-${id}-call`, "extension"]));
      for (const [call, args] of [["say", "ctx.self, "], ["measure", "ctx.self, "], ["getMood", "ctx.self)"], ["listen", "ctx.self)"], ["reset", "ctx.self)"]]) {
        expect(compiled.source).toContain(`__extensionCall("talk", "${call}")(${args}`);
      }

      const library: ExtensionGameLibrary = {
        extensionGuid: GUID, libraryName: "talk", label: "Talk", settings: {}, assets: [], classes: extensionLibraryClasses(extension),
        bundle: { entry: "game.js", modules: [{ path: "game.js", imports: {}, code: [
          "exports.say = (self, text, loud) => { self.log.push(`say ${text} ${loud}`); return text.length > 0; };",
          "exports.measure = (self, text) => ({ length: text.length, words: text.split(' ').length });",
          "exports.getMood = (self) => self.mood;",
          "exports.listen = async (self) => `heard ${self.name}`;",
          "exports.reset = (self) => { self.log.push('reset'); };",
        ].join("\n") }] },
      };
      const module = await loadCompiledModule(compiled, "Talker", loadExtensionGameLibraries([library])) as Record<string, unknown>;
      const self = { name: "Ada", mood: "Calm", log: [] as string[] };
      const run = (name: string, args: Record<string, unknown> = {}) =>
        invoke(module, functionGraphExportName({ id: "", name }), { self, args, formatValue: String });

      expect(await run("Say", { Text: "Hello", Loud: false })).toEqual({ Said: true });
      expect(await run("Measure", { Text: "Hello there world" })).toEqual({ Length: 17, Words: 3 });
      expect(await run("Get Mood")).toEqual({ Mood: "Calm" });
      expect(await run("Listen")).toEqual({ Heard: "heard Ada" });
      expect(await run("Reset")).toEqual({});
      expect(self.log).toEqual(["say Hello false", "reset"]);
    } finally {
      syncExtensionNodes(defaultNodeRegistry(), []);
    }
  });

  it("name what game code addresses after the generated members, as scripts read the variable and Bind the dispatcher", async () => {
    expect(extensionLibraryClasses(extension)).toEqual([{
      id: "Talker", displayName: "Talker",
      properties: [
        { id: "script", variable: "Script", displayName: "Script", required: true },
        { id: "mood", variable: "Current Mood", displayName: "Current Mood", required: false },
      ],
      events: [{ id: "onSaid", dispatcher: "On_Said", pins: ["text", "moods"] }],
    }]);
    // A project Class extending Talker: Get Current Mood and Bind Event to On Said compile to the same keys.
    const { graph } = await generated();
    const onSaid = graph.members!.find((member) => member.kind === "dispatcher")!;
    const child: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: { __nodeType: "flow.event.beginPlay" } },
        { id: "bind", type: "flow.dispatcher.bind", position: { x: 0, y: 0 }, data: dispatcherNodeData(onSaid, "bind", { classId: "Talker", implicitSelf: true }) },
        { id: "mood", type: "variables.get", position: { x: 0, y: 0 }, data: {
          __nodeType: "variables.get", variableName: "Current Mood", variableId: "ext-Talker-property-mood", scope: "member", implicitSelf: true,
          classId: "Talker", typeId: "enum", typeClassId: MOOD,
        } },
        { id: "print", type: "debug.log", position: { x: 0, y: 0 }, data: { __nodeType: "debug.log" } },
      ],
      edges: [
        { id: "e1", source: "begin", sourceHandle: "execOut", target: "bind", targetHandle: "execIn" },
        { id: "e2", source: "bind", sourceHandle: "execOut", target: "print", targetHandle: "execIn" },
        { id: "e3", source: "mood", sourceHandle: "value", target: "print", targetHandle: "message" },
      ],
    };
    const source = compileGraphDocument(child, {
      path: "assets/Chatter.class.hasset", parentClassId: "Talker", enums: ENUMS, stripDevelopmentOnly: true,
      parentOf: (id) => (id === "Chatter" ? "Talker" : id === "Talker" ? "Object" : null), otherClassGraphs: { Talker: graph },
    })!.source;
    const [library] = extensionLibraryClasses(extension);
    expect(source).toContain(`ctx.$getVariable(${JSON.stringify(classVariableKey(library!.properties[1]!.variable))})`);
    expect(source).toContain(JSON.stringify(library!.events[0]!.dispatcher));
  });
});
