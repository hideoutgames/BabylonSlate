import { describe, expect, it } from "vitest";
import { createDefaultScene, type SerializedGraph } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import { logicGraphOrDefault } from "./logic-graph-or-default";

const parentOf = (id: string) => engineParentOf(id) ?? null;
const layerHost = { parentClass: "SceneLayer", parentOf, assetType: "SceneLayer" };
const doc = (kind: string, content: unknown) => ({ ref: { kind }, content });
const eventRows = (graph: SerializedGraph | null) =>
  graph?.nodes.map((node) => [node.id, node.type, node.data.autoDisabled]);

describe("logicGraphOrDefault", () => {
  it("gives a never-edited Scene Layer script the seeded events, auto-disabled, with the same ids every time", () => {
    const content = createDefaultScene();
    const first = logicGraphOrDefault(doc("scene-layer", content), layerHost);
    expect(eventRows(first)).toEqual([
      ["event-begin-play", "flow.event.beginPlay", true],
      ["event-tick", "flow.event.tick", true],
    ]);
    expect(first?.edges).toEqual([]);
    expect(eventRows(logicGraphOrDefault(doc("scene-layer", content), layerHost))).toEqual(eventRows(first));
  });

  it("returns a saved script as it is, even an empty one", () => {
    const script: SerializedGraph = { nodes: [], edges: [] };
    expect(logicGraphOrDefault(doc("scene-layer", { ...createDefaultScene(), script }), layerHost)).toBe(script);
  });

  it("seeds nothing for a Function Library, which has no Event Graph", () => {
    expect(logicGraphOrDefault(doc("scene", createDefaultScene()), {
      parentClass: "FunctionLibrary",
      parentOf,
    })).toEqual({ nodes: [], edges: [] });
  });

  it("is null without a document and for a kind that holds no logic graph", () => {
    expect(logicGraphOrDefault(undefined, layerHost)).toBeNull();
    expect(logicGraphOrDefault(doc("material", { nodes: "x" }), layerHost)).toBeNull();
  });
});
