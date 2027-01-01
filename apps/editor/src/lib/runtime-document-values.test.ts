import { describe, expect, it, vi } from "vitest";
import { capturedDocumentValues, documentValuesForDocument, documentValuesForRuntime, missingEnumMembersInDocument, runtimeValueContextFromAssets, runtimeValueContextKey, storedRecordProblemsInDocument } from "./runtime-document-values";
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
  it("translates a Scene Layer's Actor Switcher entry values and a Scene's Timeline Enum keys and event values", () => {
    const layer = { actors: [{ id: "switch", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: ["Hero", { classId: "Hero", defaults: { name: "Scout" }, variables: { side: "m-blue" } }] } }] };
    // The game spawns an entry with its `defaults`: the engine's keys and the Class variables' values by theirs.
    expect(documentValuesForRuntime("SceneLayer", layer, context)).toEqual({ actors: [{ id: "switch", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: ["Hero", { classId: "Hero", defaults: { name: "Scout", $Side: "Navy" } }] } }] });
    const scene = {
      actors: [{ id: "a", classId: "Hero", properties: {}, variables: { side: "m-red" }, components: [] }],
      timelineClips: [{ id: "clip", objects: [{ id: "o", actorId: "a", tracks: [{ id: "t", target: { kind: "variable", property: "side" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "m-blue" }] }] }],
        eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "m-blue" } }] }] }],
    };
    const translated = documentValuesForRuntime("Scene", scene, context) as typeof scene;
    expect(translated.actors[0]!.variables).toEqual({ side: "Red" });
    expect(translated.timelineClips[0]!.objects[0]!.tracks[0]).toMatchObject({ target: { kind: "variable", property: "$Side" }, keys: [{ Value: "Navy" }] });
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

  it("translates an Animation Graph's Enum variable defaults, and an empty or dangling one to the Enum's first member", () => {
    const variable = (name: string, defaultValue: unknown) => ({ id: name, name, typeId: "enum", typeClassId: "team", defaultValue });
    const graph = { stateMachine: {}, variables: [variable("Side", "m-blue"), variable("Unset", ""), variable("Gone", "m-gone"), { id: "s", name: "Speed", typeId: "float", defaultValue: 2 }] };
    for (const type of ["AnimationGraph3D", "AnimationGraph2D"]) {
      expect((documentValuesForRuntime(type, graph, context) as typeof graph).variables.map((entry) => entry.defaultValue)).toEqual(["Navy", "Red", "Red", 2]);
    }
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

  it("stores an Actor Switcher entry the game holds (values by name in its defaults) with its Class variables' values by member id", () => {
    const captured = { actors: [{ id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: [{ classId: "Hero", defaults: { name: "Scout", $Side: "Navy" } }] } }] };
    expect(documentValuesForDocument("Scene", captured, context)).toEqual({ actors: [{ id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: [{ classId: "Hero", defaults: { name: "Scout" }, variables: { side: "m-blue" } }] } }] });
  });
});

describe("Timeline Clip assets", () => {
  /** A clip asset whose Hero proxy keys Side and whose event track passes a Team value. */
  const clip = {
    id: "clip", name: "Clip", length: 2, proxies: [{ id: "hero", name: "Hero", represents: "actor", classId: "Hero",
      tracks: [{ id: "t", target: { kind: "variable", property: "side" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "m-blue" }, { id: "k2", Time: 1, Value: "m-gone" }] }] }],
    eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "m-red" } }] }],
  };

  it("translates a proxy's Enum keys and its event-track values", () => {
    const translated = documentValuesForRuntime("TimelineClip3D", clip, context) as typeof clip;
    expect(translated.proxies[0]!.tracks[0]!.keys.map((key) => key.Value)).toEqual(["Navy", "Red"]);
    expect(translated.eventTracks[0]!.keys[0]!.values).toEqual({ To: "Red" });
  });

  it("reads the document without copying or changing it, since an open Scene is checked on every edit", () => {
    const before = JSON.stringify(clip);
    const copies = vi.spyOn(globalThis, "structuredClone");
    try {
      expect(missingEnumMembersInDocument(clip, context)).toHaveLength(1);
      expect(storedRecordProblemsInDocument(clip, context).structs).toEqual([]);
      expect(copies).not.toHaveBeenCalled();
    } finally {
      copies.mockRestore();
    }
    expect(JSON.stringify(clip)).toBe(before);
  });

  it("finds the key whose member is gone, with where it is", () => {
    expect(missingEnumMembersInDocument(clip, context)).toEqual([{ enumGuid: "team", value: "m-gone", location: { kind: "timelineKey", parts: ["Hero", "Side"] } }]);
  });
});

describe("capturedDocumentValues (Keep Simulation Changes)", () => {
  /** Two placed Heroes: Ann holds a deleted member's id, Bob holds Navy. */
  const stored = { actors: [
    { id: "ann", classId: "Hero", properties: {}, variables: { side: "m-gone" }, components: [] },
    { id: "bob", classId: "Hero", properties: {}, variables: { side: "m-blue" }, components: [] },
  ] };

  it("keeps a dangling id the simulation did not change, though the game read it as the first member", () => {
    // The game read Ann's value as Red (the first member) and left it; it set Bob's to Red.
    const captured = { actors: [
      { id: "ann", classId: "Hero", properties: {}, variables: { side: "Red" }, components: [] },
      { id: "bob", classId: "Hero", properties: {}, variables: { side: "Red" }, components: [] },
    ] };
    expect(capturedDocumentValues("Scene", captured, stored, context)).toEqual({ actors: [
      { id: "ann", classId: "Hero", properties: {}, variables: { side: "m-gone" }, components: [] },
      { id: "bob", classId: "Hero", properties: {}, variables: { side: "m-red" }, components: [] },
    ] });
  });

  it("keeps Timeline tracks and Actor Switcher entries as stored, by member id, a deleted variable's included", () => {
    const scene = {
      actors: [{ id: "hero", classId: "Hero", properties: {}, components: [] },
        { id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: { sceneLayerActors: [{ classId: "Hero", defaults: {}, variables: { side: "m-blue", gone: 2 } }] } }],
      timelineClips: [{ id: "clip", objects: [{ id: "o", actorId: "hero", tracks: [
        { id: "t", target: { kind: "variable", property: "side" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "m-blue" }] },
        { id: "gone", target: { kind: "variable", property: "gone" }, valueType: "float", keys: [] }] }], eventTracks: [] }],
    };
    // The game got names and no track or value for the deleted variable, and changed none of it.
    const captured = documentValuesForRuntime("Scene", scene, context);
    expect(capturedDocumentValues("Scene", captured, scene, context)).toEqual(scene);
  });

  it("keeps a deleted variable's Timeline track when what the game wrote needs no translation", () => {
    const scene = {
      actors: [{ id: "hero", classId: "Hero", properties: {}, components: [] }],
      timelineClips: [{ id: "clip", objects: [{ id: "o", actorId: "hero", tracks: [
        { id: "gone", target: { kind: "variable", property: "gone" }, valueType: "float", keys: [{ id: "k", Time: 0, Value: 3 }] }] }], eventTracks: [] }],
    };
    const captured = { ...scene, timelineClips: [{ id: "clip", objects: [{ id: "o", actorId: "hero", tracks: [] }], eventTracks: [] }] };
    expect(capturedDocumentValues("Scene", captured, scene, context)).toEqual(scene);
  });

  it("writes a value the simulation really changed, also where a dangling id was stored", () => {
    const captured = { actors: [
      { id: "ann", classId: "Hero", properties: {}, variables: { side: "Navy" }, components: [] },
      { id: "bob", classId: "Hero", properties: {}, variables: { side: "Navy" }, components: [] },
    ] };
    expect(capturedDocumentValues("Scene", captured, stored, context)).toEqual({ actors: [
      { id: "ann", classId: "Hero", properties: {}, variables: { side: "m-blue" }, components: [] },
      { id: "bob", classId: "Hero", properties: {}, variables: { side: "m-blue" }, components: [] },
    ] });
  });
});

describe("Structure values by field id", () => {
  /** Stats (`f-power` Power, `f-team` Team) and a Hero whose Stats variable holds one. */
  const typed = runtimeValueContextFromAssets([
    { guid: "team", type: "Enum", name: "Team", payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } },
    { guid: "stats", type: "Structure", name: "Stats", payload: { kind: "structure", fields: [
      { id: "f-power", name: "Power", typeId: "int" }, { id: "f-team", name: "Team", typeId: "enum", typeClassId: "team" },
    ] } },
    { guid: "hero-class", type: "Class", path: "assets/Hero.class.hasset", payload: { nodes: [], edges: [], members: [
      { id: "stats", kind: "variable", name: "Stats", typeId: "struct", typeClassId: "stats" },
    ] } },
  ], classGraphFromHeaderPayload);
  const placed = (stats: unknown) => ({ actors: [{ id: "a", classId: "Hero", properties: {}, variables: { stats }, components: [] }] });

  it("hands the game field names, leaving out a deleted field's key and using the default for a value a retyped field no longer takes", () => {
    expect(documentValuesForRuntime("Scene", placed({ "f-power": "high", "f-team": "m-blue", "f-gone": 1 }), typed))
      .toEqual(placed({ Power: 0, Team: "Navy" }));
  });

  it("Keep Simulation Changes stores what the game wrote by field id, keeps a record the game left as it was, and keeps a dangling key", () => {
    const stored = placed({ "f-power": 2, "f-team": "m-red", "f-gone": 1 });
    expect(capturedDocumentValues("Scene", placed({ Power: 2, Team: "Red" }), stored, typed)).toEqual(stored);
    // A changed record keeps the deleted field's key the game never saw.
    expect(capturedDocumentValues("Scene", placed({ Power: 5, Team: "Navy" }), stored, typed)).toEqual(placed({ "f-power": 5, "f-team": "m-blue", "f-gone": 1 }));
  });
});

describe("Data Tree Entry values", () => {
  const REF = { typeId: "struct", typeClassId: "engine:DataTreeEntry" };
  const items = (sword: string) => ({ kind: "dataTree", defaultDefinitionGuid: null, entries: [
    { id: "e-sword", parentId: null, name: sword, values: {} }, { id: "e-axe", parentId: null, name: "Axe", values: {} }] });
  const HERO = { guid: "hero-class", type: "Class", path: "assets/Hero.class.hasset", payload: { nodes: [], edges: [], members: [
      { id: "weapon", kind: "variable", name: "Weapon", ...REF }] } };
  /** A project with a Data Tree and a Class, and no Enum or Structure. */
  const project = runtimeValueContextFromAssets([
    { guid: "items", type: "DataTree", name: "Items", payload: items("Blade") },
    HERO,
    { guid: "board", type: "Blackboard", payload: { keys: [{ name: "Goal", type: { kind: "structRef", guid: REF.typeClassId } }] } },
  ], classGraphFromHeaderPayload);
  const stored = { Tree: "items", Entry: "Sword", EntryId: "e-sword" };
  const now = { Tree: "items", Entry: "Blade" };
  const scene = (weapon: unknown) => ({ actors: [{ id: "a", classId: "Hero", properties: {}, variables: { weapon }, components: [] }] });

  it("hands the game the entry's current path in every document it reads raw, in a project without Enums or Structures", () => {
    const read = (type: string, payload: unknown) => documentValuesForRuntime(type, payload, project);
    expect(read("Scene", scene(stored))).toEqual(scene(now));
    expect(read("SceneLayer", { actors: [{ id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: [{ classId: "Hero", variables: { weapon: stored } }] } }] })).toEqual({ actors: [{ id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: {
      sceneLayerActors: [{ classId: "Hero", defaults: { $Weapon: now } }] } }] });
    for (const [type, kind] of [["Structure", "structure"], ["DataDefinition", "dataDefinition"]] as const) {
      const fields = (defaultValue: unknown) => ({ kind, fields: [{ id: "f", name: "F", ...REF, defaultValue }] });
      expect(read(type, fields(stored))).toEqual(fields(now));
    }
    expect(read("DataTree", { kind: "dataTree", defaultDefinitionGuid: null, entries: [
      { id: "bow", parentId: null, name: "Bow", schema: [{ id: "f", name: "Ammo", ...REF }], values: { f: stored } }] }))
      .toEqual({ kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "bow", parentId: null, name: "Bow", values: { Ammo: now } }] });
    const key = (defaultValue: unknown) => ({ keys: [{ name: "Goal", type: { kind: "structRef", guid: REF.typeClassId }, defaultValue }] });
    expect(read("Blackboard", key(stored))).toEqual(key(now));
    const clip = (To: unknown) => ({ eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", ...REF, direction: "in" }], keys: [{ id: "k", time: 0, values: { To } }] }] });
    expect(read("TimelineClip3D", clip(stored))).toEqual(clip(now));
  });

  it("leaves Data Trees out of its cache key, and tells the translation's caller the path of each entry it handed the game", () => {
    const from = (payload: object) => runtimeValueContextFromAssets([{ guid: "items", type: "DataTree", name: "Items", payload }, HERO], classGraphFromHeaderPayload);
    expect(runtimeValueContextKey(from(items("Sword")))).toBe(runtimeValueContextKey(from(items("Blade"))));
    const handed = (payload: unknown, sword: string) => {
      const paths: string[] = [];
      documentValuesForRuntime("Scene", payload, from(items(sword)), (path) => paths.push(path));
      return paths;
    };
    expect(handed(scene(stored), "Blade")).toEqual(["Blade"]);
    expect(handed(scene(stored), "Saber")).toEqual(["Saber"]);
    expect(handed({ actors: [] }, "Blade")).toEqual([]);
  });

  it("Keep Simulation Changes keeps a value the game left alone, id included, and gives a changed one its own entry's id or none", () => {
    const kept = (captured: unknown, before: unknown) => capturedDocumentValues("Scene", scene(captured), scene(before), project);
    expect(kept(now, stored)).toEqual(scene(stored));
    expect(kept({ Tree: "items", Entry: "Axe" }, stored)).toEqual(scene({ Tree: "items", Entry: "Axe", EntryId: "e-axe" }));
    expect(kept({ Tree: "items", Entry: "Nowhere" }, stored)).toEqual(scene({ Tree: "items", Entry: "Nowhere" }));
    // The stored id's entry is gone: it must not come back beside the path the game chose.
    expect(kept({ Tree: "items", Entry: "Nowhere" }, { Tree: "items", Entry: "Old", EntryId: "gone" })).toEqual(scene({ Tree: "items", Entry: "Nowhere" }));
  });
});
