import { describe, expect, it } from "vitest";
import { documentValuesForDocument, documentValuesForRuntime, runtimeValueContextFromAssets } from "./runtime-document-values";
import { classGraphFromHeaderPayload } from "./logic-graph-document";

/** Team (Red `m-red`, Navy `m-blue`), Hero (Side, Team) and a Blackboard with a Team key. */
const context = runtimeValueContextFromAssets([
  { guid: "team", type: "Enum", name: "Team", payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } },
  { guid: "hero-class", type: "Class", path: "assets/Hero.class.hasset", payload: { nodes: [], edges: [], members: [
    { id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team" },
  ] } },
  { guid: "board", type: "Blackboard", payload: { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" }, defaultValue: "m-red" }] } },
], classGraphFromHeaderPayload);

describe("documentValuesForRuntime", () => {
  it("translates a Scene Layer's Actor Switcher spawn defaults and a Scene's Timeline Enum keys and event values", () => {
    const layer = { actors: [{ id: "switch", classId: "Switcher", properties: {}, components: [{ id: "c", classId: "SceneLayerActorSwitcherComponent",
      properties: { sceneLayerActors: [{ classId: "Hero", defaults: { Side: "m-blue" } }] } }] }] };
    expect(documentValuesForRuntime("SceneLayer", layer, context)).toMatchObject({ actors: [{ components: [{ properties: { sceneLayerActors: [{ defaults: { Side: "Navy" } }] } }] }] });
    const scene = {
      actors: [{ id: "a", classId: "Hero", properties: {}, variables: { side: "m-red" }, components: [] }],
      timelineClips: [{ id: "clip", objects: [{ id: "o", actorId: "a", tracks: [{ id: "t", target: { kind: "variable", property: "Side" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "m-blue" }] }] }],
        eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "m-blue" } }] }] }],
    };
    const translated = documentValuesForRuntime("Scene", scene, context) as typeof scene;
    expect(translated.actors[0]!.variables).toEqual({ side: "Red" });
    expect(translated.timelineClips[0]!.objects[0]!.tracks[0]!.keys[0]!.Value).toBe("Navy");
    expect(translated.timelineClips[0]!.eventTracks[0]!.keys[0]!.values).toEqual({ To: "Navy" });
    // The input is never changed.
    expect(scene.actors[0]!.variables).toEqual({ side: "m-red" });
  });

  it("translates Blackboard key defaults and Behaviour Tree Set Blackboard values by the key's type", () => {
    expect(documentValuesForRuntime("Blackboard", { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" }, defaultValue: "m-blue" }] }, context))
      .toEqual({ keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" }, defaultValue: "Navy" }] });
    const tree = { blackboardGuid: "board", nodes: [{ id: "set", classId: "bt.task.setBlackboard", properties: { key: "Goal", value: "m-blue" }, decorators: [
      { id: "cmp", classId: "bt.decorator.compareBlackboardValue", properties: { key: "Goal", value: "m-red" } }] }] };
    expect(documentValuesForRuntime("BehaviourTree", tree, context)).toEqual({ blackboardGuid: "board", nodes: [{ id: "set", classId: "bt.task.setBlackboard",
      properties: { key: "Goal", value: "Navy" }, decorators: [{ id: "cmp", classId: "bt.decorator.compareBlackboardValue", properties: { key: "Goal", value: "Red" } }] }] });
  });

  it("returns a document without stored Enum values, and an Enum asset, as they are", () => {
    const scene = { actors: [{ id: "a", classId: "Other", properties: {}, components: [] }] };
    expect(documentValuesForRuntime("Scene", scene, context)).toBe(scene);
    const team = { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] };
    expect(documentValuesForRuntime("Enum", team, context)).toBe(team);
  });
});

describe("documentValuesForDocument", () => {
  it("stores what the running game wrote (member names) as member ids, for Keep Simulation Changes", () => {
    const captured = { actors: [{ id: "a", classId: "Hero", properties: {}, variables: { side: "Navy" }, components: [] }] };
    expect(documentValuesForDocument("Scene", captured, context)).toEqual({ actors: [{ id: "a", classId: "Hero", properties: {}, variables: { side: "m-blue" }, components: [] }] });
  });
});
