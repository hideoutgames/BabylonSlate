import { describe, expect, it } from "vitest";
import { compileGraph, EVENT_BY_TYPE_ID, eventNameForEntry } from "./compile";
import type { GraphNode } from "./ir";
import { NodeRegistry, pin } from "./node-registry";
import { EXEC } from "./types";

function entry(typeId: string): GraphNode {
  return {
    id: "n",
    typeId,
    position: { x: 0, y: 0 },
    pins: [],
    properties: {},
  };
}

describe("editor utility events", () => {
  it("maps EditorUtilityObject lifecycle nodes to ScriptHost events", () => {
    expect(EVENT_BY_TYPE_ID["flow.event.editorStartup"]).toBe("onEditorStartup");
    expect(EVENT_BY_TYPE_ID["flow.event.sceneOpen"]).toBe("onSceneOpen");
    expect(EVENT_BY_TYPE_ID["flow.event.sceneSaved"]).toBe("onSceneSaved");
    expect(EVENT_BY_TYPE_ID["flow.event.editorShutdown"]).toBe(
      "onEditorShutdown",
    );
    expect(eventNameForEntry(entry("flow.event.editorStartup"))).toBe(
      "onEditorStartup",
    );
    expect(EVENT_BY_TYPE_ID["flow.event.editorBeginPlay"]).toBe(
      "onEditorBeginPlay",
    );
    expect(eventNameForEntry(entry("flow.event.editorBeginPlay"))).toBe(
      "onEditorBeginPlay",
    );
    expect(EVENT_BY_TYPE_ID["flow.event.mouseEnter"]).toBeUndefined();
    expect(EVENT_BY_TYPE_ID["flow.event.mouseExit"]).toBeUndefined();
    expect(EVENT_BY_TYPE_ID["flow.event.mousePress"]).toBeUndefined();
    expect(EVENT_BY_TYPE_ID["flow.event.mouseRelease"]).toBeUndefined();
    expect(EVENT_BY_TYPE_ID["flow.event.widgetClick"]).toBeUndefined();
    expect(eventNameForEntry(entry("flow.event.widgetClick"))).toBeUndefined();
    expect(EVENT_BY_TYPE_ID["flow.event.destroyed"]).toBe("onDestroyed");
    expect(eventNameForEntry(entry("flow.event.destroyed"))).toBe("onDestroyed");
  });

  it("maps On Text Changed to onTextChanged", () => {
    expect(EVENT_BY_TYPE_ID["flow.event.textChanged"]).toBe("onTextChanged");
    expect(eventNameForEntry(entry("flow.event.textChanged"))).toBe(
      "onTextChanged",
    );
  });

  it("maps On Audio Finished to onAudioFinished", () => {
    expect(EVENT_BY_TYPE_ID["flow.event.audioFinished"]).toBe("onAudioFinished");
    expect(eventNameForEntry(entry("flow.event.audioFinished"))).toBe(
      "onAudioFinished",
    );
  });

  it("stamps componentId on compiled entry points", () => {
    const registry = new NodeRegistry();
    registry.register({
      id: "flow.event.onClick",
      title: "Event On Click",
      category: "flow",
      pure: true,
      pins: () => [pin("execOut", "then", "out", EXEC)],
      codegen: () => {},
    });
    const pins = registry.get("flow.event.onClick")!.pins({});
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [
          {
            id: "a",
            typeId: "flow.event.onClick",
            position: { x: 0, y: 0 },
            pins,
            properties: { componentId: "btn-1" },
          },
          {
            id: "b",
            typeId: "flow.event.onClick",
            position: { x: 0, y: 80 },
            pins,
            properties: { componentId: "btn-2" },
          },
        ],
        edges: [],
      },
      { assetGuid: "a", registry },
    );
    expect(compiled.entryPoints).toEqual([
      expect.objectContaining({
        event: "onClick",
        componentId: "btn-1",
      }),
      expect.objectContaining({
        event: "onClick",
        componentId: "btn-2",
      }),
    ]);
  });

  it("exports and dispatches a custom event named with a reserved word under a declarable name", () => {
    const registry = new NodeRegistry();
    registry.register({
      id: "flow.event.custom",
      title: "Event Custom",
      category: "flow",
      pure: true,
      pins: () => [pin("execOut", "then", "out", EXEC)],
      codegen: () => {},
    });
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [
          { id: "a", typeId: "flow.event.custom", position: { x: 0, y: 0 }, pins: registry.get("flow.event.custom")!.pins({}), properties: { name: "default" } },
        ],
        edges: [],
      },
      { assetGuid: "a", registry },
    );
    expect(compiled.entryPoints).toEqual([expect.objectContaining({ name: "default_", event: "default_" })]);
    const exports = new Function(`${compiled.source.replace(/export function /g, "function ")}\nreturn { default_ };`)();
    expect(typeof exports.default_).toBe("function");
  });

  it("compiles Call Custom Event and Call Parent Event where they are wired, never as entries", () => {
    const registry = new NodeRegistry();
    const callPins = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
    registry.registerAll([
      { id: "flow.event.beginPlay", title: "Begin Play", category: "flow", pure: true, pins: () => [pin("execOut", "then", "out", EXEC)], codegen: () => {} },
      { id: "flow.event.call", title: "Call", category: "flow", pins: callPins, codegen: (ctx) => ctx.emit("ctx.call();") },
      { id: "flow.event.callParent", title: "Call Parent", category: "flow", pins: callPins, codegen: (ctx) => ctx.emit("ctx.callParent();") },
    ]);
    const node = (id: string, typeId: string): GraphNode => ({ id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins({}), properties: {} });
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [node("begin", "flow.event.beginPlay"), node("call", "flow.event.call"), node("parent", "flow.event.callParent")],
        edges: [{ id: "e", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "call", targetPinId: "execIn" }],
      },
      { assetGuid: "a", registry },
    );
    expect(compiled.entryPoints.map((point) => point.name)).toEqual(["onBeginPlay"]);
    expect(compiled.source).toContain("ctx.call();");
    expect(compiled.source).not.toContain("ctx.callParent();");
  });

  it("maps Actor collision event nodes to ScriptHost events", () => {
    expect(EVENT_BY_TYPE_ID["flow.event.hit"]).toBe("onHit");
    expect(EVENT_BY_TYPE_ID["flow.event.beginOverlap"]).toBe("onBeginOverlap");
    expect(EVENT_BY_TYPE_ID["flow.event.endOverlap"]).toBe("onEndOverlap");
    expect(eventNameForEntry(entry("flow.event.hit"))).toBe("onHit");
    expect(eventNameForEntry(entry("flow.event.beginOverlap"))).toBe(
      "onBeginOverlap",
    );
    expect(eventNameForEntry(entry("flow.event.endOverlap"))).toBe(
      "onEndOverlap",
    );
  });

  it("maps Game Instance lifecycle and scene events to ScriptHost exports", () => {
    expect(EVENT_BY_TYPE_ID["flow.event.init"]).toBe("onInit");
    expect(EVENT_BY_TYPE_ID["flow.event.end"]).toBe("onEnd");
    expect(EVENT_BY_TYPE_ID["flow.event.firstSceneLoaded"]).toBe(
      "onFirstSceneLoaded",
    );
    expect(EVENT_BY_TYPE_ID["flow.event.sceneStartLoading"]).toBe(
      "onSceneStartLoading",
    );
    expect(EVENT_BY_TYPE_ID["flow.event.sceneFinishLoading"]).toBe(
      "onSceneFinishLoading",
    );
    expect(EVENT_BY_TYPE_ID["flow.event.sceneExit"]).toBe("onSceneExit");
    expect(eventNameForEntry(entry("flow.event.init"))).toBe("onInit");
    expect(eventNameForEntry(entry("flow.event.sceneFinishLoading"))).toBe(
      "onSceneFinishLoading",
    );
  });

  it("maps Animation Object lifecycle nodes to ScriptHost events", () => {
    expect(EVENT_BY_TYPE_ID["anim.event.initialize"]).toBe(
      "onInitializeAnimation",
    );
    expect(EVENT_BY_TYPE_ID["anim.event.update"]).toBe("onUpdateAnimation");
    expect(eventNameForEntry(entry("anim.event.initialize"))).toBe(
      "onInitializeAnimation",
    );
  });
});
