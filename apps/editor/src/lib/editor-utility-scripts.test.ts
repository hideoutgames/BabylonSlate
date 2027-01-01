import { describe, expect, it, vi } from "vitest";
import { ClassRegistry } from "@haptic/object-model";
import { ScriptHost } from "@haptic/runtime";
import { compileGraphDocuments } from "../services/script-compiler";
import {
  createEditorUtilityObjects,
  EDITOR_UTILITY_EVENTS,
  editorUtilityBootEvents,
  editorUtilityScriptsKey,
  fireEditorUtilityEvent,
  selectEditorUtilityGraphs,
  createEditorUtilityDelays,
  shutdownEditorUtilityHost,
} from "./editor-utility-scripts";
import { featureTestEditorProbeGraph } from "./feature-test/scripting";
import { mergePluginEditorUtilityObjects } from "./plugin-ui";

const emptyGraph = { nodes: [], edges: [] };

describe("selectEditorUtilityGraphs", () => {
  const parentOf = (id: string) =>
    id === "LevelTools" || id === "EditorUtilityObject" || id === "Actor"
      ? "Object"
      : id === "Tools"
        ? "EditorUtilityObject"
        : null;

  it("keeps only registered EditorUtilityObject class graphs", () => {
    const selected = selectEditorUtilityGraphs(
      [
        {
          path: "assets/Hero.class.hasset",
          content: emptyGraph,
        },
        {
          path: "assets/Tools.class.hasset",
          content: emptyGraph,
        },
        {
          path: "assets/OtherTools.class.hasset",
          content: emptyGraph,
        },
      ],
      {
        headers: {
          "assets/Hero.class.hasset": {
            type: "Class",
            parentClass: "Actor",
          },
          "assets/Tools.class.hasset": {
            type: "Class",
            parentClass: "EditorUtilityObject",
          },
          "assets/OtherTools.class.hasset": {
            type: "Class",
            parentClass: "EditorUtilityObject",
          },
        },
        parentOf,
        classIds: new Set(["Tools"]),
      },
    );
    expect(selected.map((graph) => graph.path)).toEqual([
      "assets/Tools.class.hasset",
    ]);
  });

  it("ignores a registered id that is not an EditorUtilityObject", () => {
    const selected = selectEditorUtilityGraphs(
      [
        {
          path: "assets/Hero.class.hasset",
          content: emptyGraph,
        },
      ],
      {
        headers: {
          "assets/Hero.class.hasset": {
            type: "Class",
            parentClass: "Actor",
          },
        },
        parentOf,
        classIds: new Set(["Hero"]),
      },
    );
    expect(selected).toEqual([]);
  });

  it("matches a class whose display name is not an identifier by its registered path class id", () => {
    // Registry headers carry the display name; the class picker stores the path id.
    const headers = {
      "assets/Level Tools.class.hasset": { type: "Class", parentClass: "EditorUtilityObject", name: "Level Tools" },
    };
    const selected = selectEditorUtilityGraphs(
      [{ path: "assets/Level Tools.class.hasset", content: emptyGraph }],
      { headers, parentOf, classIds: new Set(["Level_Tools"]) },
    );
    expect(selected.map((graph) => graph.path)).toEqual(["assets/Level Tools.class.hasset"]);
  });

  it("keeps plugin-registered EUO graphs when merged with project ids", () => {
    const registered = mergePluginEditorUtilityObjects(["Tools"], [
      { editorUtilityObjects: ["PackTools"] },
    ]);
    const selected = selectEditorUtilityGraphs(
      [
        {
          path: "assets/Tools.class.hasset",
          content: emptyGraph,
        },
        {
          path: "plugins/pack/assets/PackTools.class.hasset",
          content: emptyGraph,
        },
      ],
      {
        headers: {
          "assets/Tools.class.hasset": {
            type: "Class",
            parentClass: "EditorUtilityObject",
          },
          "plugins/pack/assets/PackTools.class.hasset": {
            type: "Class",
            parentClass: "EditorUtilityObject",
          },
        },
        parentOf,
        classIds: new Set(registered),
      },
    );
    expect(selected.map((graph) => graph.path)).toEqual([
      "assets/Tools.class.hasset",
      "plugins/pack/assets/PackTools.class.hasset",
    ]);
  });
});

describe("editor utility ScriptHost events", () => {
  it("dispatches On Editor Startup for loaded utility classes", async () => {
    const logs: string[] = [];
    const host = new ScriptHost({
      log: (_severity, _category, message) => {
        logs.push(message);
      },
      print: () => {},
      destroyActor: () => {},
      executeConsoleCommand: () => ({ success: true, output: "" }),
      delay: async () => {},
      reportError: (error) => {
        throw error;
      },
    });
    const scripts = compileGraphDocuments([
      {
        path: "assets/Tools.class.hasset",
        content: {
          nodes: [
            {
              id: "start",
              type: "flow.event.editorStartup",
              position: { x: 0, y: 0 },
              data: {},
            },
            {
              id: "log",
              type: "debug.log",
              position: { x: 200, y: 0 },
              data: { "default:message": "editor-up", category: "Editor" },
            },
          ],
          edges: [
            {
              id: "e1",
              source: "start",
              target: "log",
              sourceHandle: "execOut",
              targetHandle: "execIn",
            },
          ],
        },
      },
    ]);
    expect(scripts[0]?.entryPoints.some((entry) => entry.event === "onEditorStartup")).toBe(
      true,
    );
    await host.load(scripts[0]!);
    const objects = createEditorUtilityObjects(new ClassRegistry(), scripts, ["Tools"]);
    fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.startup);
    expect(logs).toEqual(["editor-up"]);
  });

  it("keeps an Editor Utility Object's variables, from their defaults, across its events", async () => {
    // The Feature Test's probe: On Scene Saved sets SaveCount to SaveCount + 1 and logs the Set's output.
    const logs: string[] = [];
    const classes = new ClassRegistry();
    const host = new ScriptHost({
      classRegistry: classes,
      log: (_severity, _category, message) => logs.push(message),
      print: (message) => logs.push(message),
      destroyActor: () => {},
      executeConsoleCommand: () => ({ success: true, output: "" }),
      delay: async () => {},
      reportError: (error) => {
        throw error;
      },
    });
    const [script] = compileGraphDocuments([{
      path: "assets/Editor/FT_EditorProbe.class.hasset",
      content: featureTestEditorProbeGraph(),
      parentClassId: "EditorUtilityObject",
    }]);
    await host.load(script!);
    const objects = createEditorUtilityObjects(classes, [script!], [script!.classId]);
    fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.sceneSaved);
    fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.sceneSaved);

    expect(logs).toEqual([
      "FeatureTest scene saved 1 times this session",
      "FeatureTest scene saved 2 times this session",
    ]);
  });

  it("boots Editor On Begin Play then On Editor Startup then optional On Scene Open", () => {
    expect(editorUtilityBootEvents(false)).toEqual([
      EDITOR_UTILITY_EVENTS.beginPlay,
      EDITOR_UTILITY_EVENTS.startup,
    ]);
    expect(editorUtilityBootEvents(true)).toEqual([
      EDITOR_UTILITY_EVENTS.beginPlay,
      EDITOR_UTILITY_EVENTS.startup,
      EDITOR_UTILITY_EVENTS.sceneOpen,
    ]);
  });

  it("fires On Editor Shutdown when disposing a started host", () => {
    const invokeEvent = vi.fn();
    const objects = createEditorUtilityObjects(new ClassRegistry(), [{ classId: "Tools" }], ["Tools"]);
    shutdownEditorUtilityHost({ invokeEvent }, objects, true);
    expect(invokeEvent).toHaveBeenCalledWith("Tools", "onEditorShutdown", objects.get("Tools"));
    invokeEvent.mockClear();
    shutdownEditorUtilityHost({ invokeEvent }, objects, false);
    expect(invokeEvent).not.toHaveBeenCalled();
  });
});

it("compares compiled tools by what they run, not by where their code was authored or what its nodes are titled", () => {
  const entry = { name: "onEditorStartup", event: "onEditorStartup", isAsync: false, nodeId: "startup", graphId: "event-graph", title: "Event Editor Startup" };
  const tool = {
    assetGuid: "tools", classId: "Tools", className: "Tools", parentClassId: "EditorUtilityObject", source: "log(1)",
    anchors: [{ nodeId: "startup", line: 1 }], entryPoints: [entry], variables: [{ id: "v", name: "title", type: "string", defaultValue: "A" }],
  } as unknown as Parameters<typeof editorUtilityScriptsKey>[0][number];
  const key = (change: object = {}) => editorUtilityScriptsKey([{ ...tool, ...change } as typeof tool]);
  // The first edit after an engine update can retitle a stored node.
  expect(key({ anchors: [], className: "My Tools", entryPoints: [{ ...entry, title: "Event On Editor Startup" }] })).toBe(key());
  for (const change of [
    { source: "log(2)" }, { parentClassId: "BaseTools" }, { entryPoints: [{ ...entry, isAsync: true }] }, { entryPoints: [] },
    { variables: [{ id: "v", name: "title", type: "string", defaultValue: "B" }] },
  ]) expect(key(change)).not.toBe(key());
  expect(editorUtilityScriptsKey([])).not.toBe(key());
});

it("drops the waiting Delays of one tool that ends and leaves another's", async () => {
  vi.useFakeTimers();
  try {
    const delays = createEditorUtilityDelays();
    const [ended, kept] = [{}, {}];
    const passed: string[] = [];
    void delays.delay(1, ended).then(() => passed.push("ended"));
    void delays.delay(1, kept).then(() => passed.push("kept"));
    delays.stop(ended);
    void delays.delay(1, ended).then(() => passed.push("ended later"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(passed).toEqual(["kept"]);
  } finally { vi.useRealTimers(); }
});
