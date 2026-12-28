import { describe, expect, it } from "vitest";
import { ClassRegistry } from "@haptic/object-model";
import { ScriptHost } from "@haptic/runtime";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import type { SerializedGraph } from "@haptic/core";
import { compileGraphDocuments } from "../services/script-compiler";
import { scriptPaletteNodes, validateSerializedGraph } from "../services/graph-validation";
import { scriptGraphTakesNode } from "../services/script-palette";
import { isInjectedScriptNode } from "./class-event-catalog";
import { nodeWorksInEditorTool } from "./editor-tool-nodes";
import { createEditorUtilityDelays, createEditorUtilityObjects } from "./editor-utility-scripts";

const registry = createDefaultNodeRegistry();
const family = (id: string) => id.slice(0, id.indexOf("."));
/** Compile roots and function entries: no Add Node list offers them, and no one pastes them. */
const nodes = registry.list().filter((def) => !def.internal && !def.id.startsWith("flow.function."));
const HOSTS = ["EditorUtilityObject", "EditorFunctionLibrary"];

/** Every catalog family, by whether its nodes work in an editor tool. A new family belongs in one of these. */
const WORKS = [
  "array", "assetRegistry", "boolean", "casting", "color", "curve", "data", "editorData", "enum", "functions", "literal", "map", "math",
  "quat", "random", "range", "rotator", "select", "string", "struct", "variables", "vector", "wildcard",
];
const NEEDS_GAME = [
  "anim", "assets", "audio", "bt", "camera", "component", "curveObject", "decals", "gameInstance", "globalEvent", "globalParameters", "input",
  "interface", "light", "material", "navigation", "particles", "physics", "render-target", "richText", "saveGame", "scalability", "scene",
  "scene-layer", "sceneStreaming", "sprite", "subsystem", "tilemap", "timeline", "timelineClip", "timelineProxy", "transform", "tween", "water",
];
/** Families with both: the ids that need a game. */
const SPLIT: Record<string, string[] | ((id: string) => boolean)> = {
  actor: (id) => id !== "actor.getSelf" && id !== "actor.isValid",
  colorPalettes: (id) => id !== "colorPalettes.equals" && id !== "colorPalettes.notEquals",
  debug: (id) => id.startsWith("debug.draw") || id === "debug.executeConsoleCommand" || id === "debug.reportCommand",
  flow: (id) => id.startsWith("flow.event.") && ![
    "custom", "call", "callParent", "editorBeginPlay", "editorStartup", "sceneOpen", "sceneSaved", "editorShutdown",
  ].includes(id.slice("flow.event.".length)),
  object: ["object.create", "object.collectGarbage"],
  project: ["project.getThirdPartyNotices"],
  render: ["render.recaptureReflectionProbes"],
  system: ["system.getViewportSize", "system.setGamePaused", "system.isGamePaused", "system.quitGame"],
  tags: ["tags.getActorTags", "tags.actorHasTag", "tags.addActorTag", "tags.removeActorTag", "tags.getAllActorsWithTag"],
  time: ["time.getDeltaSeconds", "time.getCurrentFrameCount", "time.getTimeDilation", "time.setTimeDilation", "time.getGameTimeSeconds",
    "time.getRealTimeSeconds", "time.getFramesPerSecond"],
  timers: (id) => id !== "timers.delay",
};
function needsGame(id: string): boolean {
  const split = SPLIT[family(id)];
  if (split) return typeof split === "function" ? split(id) : split.includes(id);
  return NEEDS_GAME.includes(family(id));
}

describe("nodes in an editor tool's graph", () => {
  it("has a decision for every catalog family", () => {
    const families = [...new Set(nodes.map((def) => family(def.id)))].sort();
    expect(families).toEqual([...WORKS, ...NEEDS_GAME, ...Object.keys(SPLIT)].sort());
    expect(nodes.filter((def) => nodeWorksInEditorTool(def) === needsGame(def.id)).map((def) => def.id)).toEqual([]);
  });

  it.each(HOSTS)("Add Node lists and a paste takes every node that works there, and none that needs a game (%s)", (parentClass) => {
    const listed = new Set(scriptPaletteNodes(registry, { parentClass }).map((node) => node.id));
    // The rest have a row per member, asset or class. The editor's own events are for an Editor Utility Object.
    const catalog = nodes.filter((def) => !isInjectedScriptNode(def.id));
    const editorEvent = (id: string) => /^flow\.event\.(editor|scene(Open|Saved)$)/.test(id);
    const wanted = catalog.filter((def) => !needsGame(def.id) && !(parentClass === "EditorFunctionLibrary" && editorEvent(def.id))).map((def) => def.id);
    // An Enum's or a Structure's nodes come with it.
    expect(wanted.filter((id) => !listed.has(id) && !/^flow\.entry$/.test(id))).toEqual([]);
    expect(catalog.filter((def) => needsGame(def.id) && listed.has(def.id)).map((def) => def.id)).toEqual([]);
    const taken = nodes.filter((def) => scriptGraphTakesNode(def.id, {}, { parentClass })).map((def) => def.id);
    expect(taken.filter(needsGame)).toEqual([]);
    expect(wanted.filter((id) => !taken.includes(id))).toEqual([]);
  });

  const placed = (typeId: string, data: Record<string, unknown> = {}, host = "Tool") => validateSerializedGraph(
    { nodes: [{ id: "node", type: typeId, position: { x: 0, y: 0 }, data }], edges: [] },
    { assetGuid: host, graphId: "main", classId: host, parentOf: (id) => ({ Tool: "EditorUtilityObject", Hero: "Actor" })[id] },
  ).filter((entry) => entry.nodeId === "node");

  it("reports each placed node that needs a game, and no other", () => {
    const codes = ["gameInstance.editor_host", "subsystem.editor_host", "event.wrong_lineage"];
    const reported = (id: string, host?: string) => placed(id, {}, host).some((entry) => codes.includes(entry.code));
    expect(nodes.filter((def) => reported(def.id) !== needsGame(def.id)).map((def) => def.id)).toEqual([]);
    expect(placed("input.setInputMode").find((entry) => entry.code === "gameInstance.editor_host")).toMatchObject({
      severity: "error", message: "Set Input Mode is not available in editor utility graphs, which run without a game. Delete the node.",
    });
    expect(placed("gameInstance.get")[0]?.message).toBe("Get Game Instance is not available in editor utility graphs, which run without a game. Delete the node.");
    // A game's graph keeps them all.
    expect(["input.setInputMode", "transform.getLocation", "timers.delayOneTick", "tween.float"].filter((id) => reported(id, "Hero"))).toEqual([]);
  });

  it("takes a project Class's members and not an engine class's", () => {
    const call = (classId: string) => ({ classId, functionName: "Arc", name: "Arc", variableName: "Arc" });
    for (const typeId of ["functions.call", "variables.get", "variables.set"]) {
      const def = registry.get(typeId)!;
      expect([nodeWorksInEditorTool(def, call("2DPainterComponent")), nodeWorksInEditorTool(def, call("Helper"))]).toEqual([false, true]);
      expect(placed(typeId, call("2DPainterComponent")).some((entry) => entry.code === "gameInstance.editor_host")).toBe(true);
      expect(placed(typeId, call("Helper")).some((entry) => entry.code === "gameInstance.editor_host")).toBe(false);
    }
  });

  it("runs what it keeps on the services an editor tool's host has", async () => {
    const printed: string[] = [];
    const errors: unknown[] = [];
    const classes = new ClassRegistry();
    const delays = createEditorUtilityDelays();
    // `EditorUtilityRuntime` adds the project's data, assets, settings and device to these.
    const host = new ScriptHost({
      classRegistry: classes, log: (_severity, category, message) => { printed.push(`[${category}] ${message}`); }, print: (message) => { printed.push(message); },
      destroyActor: () => {}, executeConsoleCommand: () => ({ success: false, output: "" }), delay: delays.delay, reportError: (error) => { errors.push(error); },
    });
    const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
    const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
      ({ id: `${source}.${sourceHandle}`, source, sourceHandle, target, targetHandle });
    const graph: SerializedGraph = {
      nodes: [
        node("start", "flow.event.editorStartup"), node("both", "flow.sequence"), node("once", "flow.doOnce"), node("first", "debug.printString", { "default:inString": "now" }),
        node("wait", "timers.delay", { "default:duration": 0.01 }), node("then", "debug.printString", { "default:inString": "after the Delay" }),
      ],
      edges: [
        edge("start", "execOut", "both", "execIn"), edge("both", "then0", "once", "execIn"), edge("once", "then", "first", "execIn"),
        edge("both", "then1", "wait", "execIn"), edge("wait", "execOut", "then", "execIn"),
      ],
    };
    const scripts = compileGraphDocuments([{ path: "assets/Tool.class.hasset", content: graph, parentClassId: "EditorUtilityObject" }]);
    for (const script of scripts) await host.load(script);
    const [tool] = [...createEditorUtilityObjects(classes, scripts, ["Tool"]).values()];
    host.invokeEvent("Tool", "onEditorStartup", tool!);
    expect(printed).toEqual(["now"]);
    await expect.poll(() => printed).toEqual(["now", "after the Delay"]);
    delays.stop();
    expect(errors).toEqual([]);
  });
});
