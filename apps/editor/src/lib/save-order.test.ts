import { describe, expect, it } from "vitest";
import { createMeshComponent, documentId, type DocumentRef, type SerializedGraph } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import { documentsInSaveOrder } from "./save-order";

const PATHS = { graph: ".class.hasset", code: ".code.hasset", enum: ".enum.hasset", scene: ".scene.hasset", "behaviour-tree": ".bt.hasset" } as const;

function open(kind: keyof typeof PATHS, name: string, content: Partial<SerializedGraph> = {}): OpenDocument {
  const ref: DocumentRef = { kind, path: `assets/${name}${PATHS[kind]}`, label: name };
  return { id: documentId(ref), ref, content: { nodes: [], edges: [], ...content }, layout: null, dirty: true };
}
/** Saved Class headers, by name, with their parent. */
const headers = (parents: Record<string, string>) => Object.entries(parents).map(([name, parentClass]) =>
  ({ path: `assets/${name}.class.hasset`, header: { type: "Class", name, guid: name, parentClass } }));
const component = (classId: string) => ({ ...createMeshComponent(classId, "box"), classId });
const switcher = (...entries: unknown[]) => ({ actorDefaults: { properties: { sceneLayerActors: entries } } });
const names = (documents: OpenDocument[]) => documents.map((doc) => doc.ref.label);

describe("documentsInSaveOrder", () => {
  it("puts types first and Classes before what places them, each kind in the order its tabs have", () => {
    expect(names(documentsInSaveOrder([
      open("scene", "Main"), open("behaviour-tree", "Hunt"), open("graph", "Wolf"), open("graph", "Bear"), open("enum", "Team"),
    ], headers({ Wolf: "Actor", Bear: "Actor" })))).toEqual(["Team", "Wolf", "Bear", "Main", "Hunt"]);
  });

  it("puts a Class after its ancestors, past one that is not saved, and after a Code class it extends", () => {
    const parents = headers({ Knight: "Hero", Hero: "Elder", Elder: "Actor", Door: "Gate" });
    const gate = { path: "assets/Gate.code.hasset", header: { type: "Code", name: "Gate", guid: "Gate", parentClass: "Actor" } };
    expect(names(documentsInSaveOrder([open("graph", "Knight"), open("graph", "Door"), open("graph", "Elder"), open("code", "Gate")], [...parents, gate])))
      .toEqual(["Elder", "Knight", "Gate", "Door"]);
  });

  it("puts a Class after the Classes of its components and Switcher entries, and after their ancestors", () => {
    expect(names(documentsInSaveOrder([
      open("graph", "Hound", { components: [component("Nose")] }),
      open("graph", "Pages", switcher("Plain", { classId: "Shop", defaults: {} })),
      open("graph", "Sense"), open("graph", "Nose"), open("graph", "Shop"), open("graph", "Plain"),
    ], headers({ Hound: "Actor", Pages: "SceneLayerActorSwitcher", Nose: "Sense", Sense: "ActorComponent", Shop: "SceneLayerActor", Plain: "SceneLayerActor" }))))
      .toEqual(["Sense", "Nose", "Hound", "Plain", "Shop", "Pages"]);
  });

  it("writes Classes that hold each other once each", () => {
    expect(names(documentsInSaveOrder([
      open("graph", "Front", switcher({ classId: "Back" })), open("graph", "Back", switcher({ classId: "Front" })),
    ], headers({ Front: "SceneLayerActorSwitcher", Back: "SceneLayerActorSwitcher" })))).toEqual(["Back", "Front"]);
  });
});
