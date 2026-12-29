import { describe, expect, it } from "vitest";
import { storedTypeValueDiagnostics } from "./type-value-diagnostics";
import { runtimeValueContextFromAssets } from "./runtime-document-values";
import { classGraphFromHeaderPayload } from "./logic-graph-document";

const context = runtimeValueContextFromAssets([
  { guid: "team", type: "Enum", name: "Team", payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] } },
  { guid: "stats", type: "Structure", name: "Stats", payload: { kind: "structure", fields: [{ id: "f-power", name: "Power", typeId: "int" }] } },
  { guid: "board", type: "Blackboard", payload: { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" } }] } },
], classGraphFromHeaderPayload);

/** Team, Kit (a Structure with a Team field), a Data Definition with one, Hero (Side, a Team) and a Blackboard with a Team key. */
const stores = runtimeValueContextFromAssets([
  { guid: "team", type: "Enum", name: "Team", payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } },
  { guid: "kit", type: "Structure", name: "Kit", payload: { kind: "structure", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team" }] } },
  { guid: "unit", type: "DataDefinition", name: "Unit", payload: { kind: "dataDefinition", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team" }] } },
  { guid: "hero", type: "Class", name: "Hero", path: "assets/Hero.class.hasset", payload: { variables: [{ id: "var-side", name: "Side", typeId: "enum", typeClassId: "team" }] } },
  { guid: "board", type: "Blackboard", payload: { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" } }] } },
], classGraphFromHeaderPayload);

describe("storedTypeValueDiagnostics in every store", () => {
  const document = (type: string, name: string, payload: unknown) => ({ type, path: `assets/${name}.hasset`, name, graphId: `doc:${name}`, payload });
  const messages = (...documents: ReturnType<typeof document>[]) => storedTypeValueDiagnostics(documents, stores)
    .map((entry) => [entry.code, entry.assetGuid, entry.message.slice(0, entry.message.indexOf(": Team"))]);

  it("names the owner and the place of each value naming a deleted member, store by store", () => {
    expect(messages(
      document("DataTree", "Units", { kind: "dataTree", defaultDefinitionGuid: "unit", entries: [{ id: "e1", name: "Scout", parentId: null, values: { "f-side": "m-gone" } }] }),
      document("DataTree", "Loose", { entries: [{ id: "r", name: "Row", values: { s: "m-gone" }, schema: [{ id: "s", name: "Speed", typeId: "enum", typeClassId: "team" }] }] }),
      document("DataDefinition", "Unit", { kind: "dataDefinition", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" }] }),
      document("Structure", "Kit", { kind: "structure", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" },
        { id: "f-inner", name: "Spare", typeId: "struct", typeClassId: "kit", defaultValue: { "f-side": "m-gone" } }] }),
      document("SaveGame", "Progress", { fields: [{ id: "s1", name: "Faction", type: "enum", enumId: "team", defaultValue: "m-gone" }] }),
      document("Blackboard", "Board", { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" }, defaultValue: "m-gone" }] }),
      document("BehaviourTree", "Brain", { blackboardGuid: "board", nodes: [{ id: "set", classId: "bt.task.setBlackboard", properties: { key: "Goal", value: "m-gone" } }] }),
      document("Scene", "Arena", {
        actors: [{ id: "a0", name: "Hero 1", classId: "Hero", properties: {}, components: [], variables: { "var-side": "m-gone" } }],
        timelineClips: [{ id: "c", name: "Intro", objects: [{ id: "o", actorId: "a0", tracks: [{ id: "t", target: { kind: "variable", property: "var-side" }, valueType: "enum",
          keys: [{ id: "k", Time: 0, Value: "m-gone" }] }] }],
        eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "m-gone" } }] }] }],
      }),
      document("SceneLayer", "HUD", { actors: [{ id: "s0", name: "Switcher", classId: "SceneLayerActorSwitcher", components: [], properties: {
        sceneLayerActors: [{ classId: "Hero", variables: { "var-side": "m-gone" } }] } }], timelineClips: [] }),
    )).toEqual([
      ["enum.missing_member", "assets/Units.hasset", "Units › Scout › Side"],
      ["enum.missing_member", "assets/Loose.hasset", "Loose › Row › Speed"],
      ["enum.missing_member", "assets/Unit.hasset", "Unit › Side"],
      ["enum.missing_member", "assets/Kit.hasset", "Kit › Side"],
      ["enum.missing_member", "assets/Kit.hasset", "Kit › Spare"],
      ["enum.missing_member", "assets/Progress.hasset", "Progress › Faction"],
      ["enum.missing_member", "assets/Board.hasset", "Board › Goal"],
      ["enum.missing_member", "assets/Brain.hasset", "Brain › Goal"],
      // A Scene's placed actors and Switcher entries are reported on the actor (`classVariableValueDiagnostics`).
      ["enum.missing_member", "assets/Arena.hasset", "Arena › Intro › Hero 1 › Side"],
      ["enum.missing_member", "assets/Arena.hasset", "Arena › Intro › On Turn › To"],
    ]);
  });

  it("reports no engine Enum value, which keeps its name, and no Map keyed by an Enum whose keys are members", () => {
    expect(messages(
      document("Blackboard", "Board", { keys: [
        { name: "Ease", type: { kind: "enumRef", guid: "engine:EasingFunction" }, defaultValue: "SineInOut" },
        { name: "Scores", type: { kind: "map", key: { kind: "enumRef", guid: "team" }, value: { kind: "int" } },
          defaultValue: [{ key: "m-red", value: 3 }, { key: "m-blue", value: 4 }] },
        { name: "Rivals", type: { kind: "map", key: { kind: "enumRef", guid: "team" }, value: { kind: "enumRef", guid: "team" } },
          defaultValue: [{ key: "m-red", value: "m-blue" }] },
      ] }),
    )).toEqual([]);
  });

  it("reports a Map key naming a deleted member", () => {
    expect(messages(document("Blackboard", "Board", { keys: [
      { name: "Scores", type: { kind: "map", key: { kind: "enumRef", guid: "team" }, value: { kind: "int" } }, defaultValue: [{ key: "m-gone", value: 3 }] },
    ] }))).toEqual([["enum.missing_member", "assets/Board.hasset", "Board › Scores"]]);
  });
});

describe("storedTypeValueDiagnostics", () => {
  it("warns once per deleted member a Blackboard, Behaviour Tree or Timeline Clip asset still holds, by display names", () => {
    const documents = [
      { type: "Blackboard", path: "assets/Board.hasset", name: "Board", graphId: "blackboard:assets/Board.hasset",
        payload: { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" }, defaultValue: "m-gone" }] } },
      { type: "BehaviourTree", path: "assets/Brain.hasset", name: "Brain", graphId: "behaviour-tree:assets/Brain.hasset",
        payload: { blackboardGuid: "board", nodes: [{ id: "set", classId: "bt.task.setBlackboard", properties: { key: "Goal", value: "m-red" } }] } },
      { type: "TimelineClip3D", path: "assets/Cut.hasset", name: "Cut", graphId: "timeline-clip:assets/Cut.hasset",
        payload: { proxies: [], eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team" }],
          keys: [{ id: "a", time: 0, values: { To: "m-gone" } }, { id: "b", time: 1, values: { To: "m-gone" } }] }] } },
      { type: "AnimationGraph2D", path: "assets/Loco.hasset", name: "Loco", graphId: "anim-graph-2d:assets/Loco.hasset",
        payload: { variables: [{ id: "v", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" }, { id: "w", name: "Other", typeId: "enum", typeClassId: "team", defaultValue: "m-red" }] } },
    ];
    expect(storedTypeValueDiagnostics(documents, context).map((entry) => [entry.severity, entry.code, entry.assetGuid, entry.message])).toEqual([
      ["warning", "enum.missing_member", "assets/Board.hasset", "Board › Goal: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
      ["warning", "enum.missing_member", "assets/Cut.hasset", "Cut › On Turn › To: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
      ["warning", "enum.missing_member", "assets/Loco.hasset", "Loco › Side: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
    ]);
  });

  it("warns about a Structure value with a deleted field's key and one a retyped field no longer takes, by display names", () => {
    const documents = [
      { type: "Blackboard", path: "assets/Loadout.hasset", name: "Loadout", graphId: "blackboard:assets/Loadout.hasset",
        payload: { keys: [{ name: "Best", type: { kind: "structRef", guid: "stats" }, defaultValue: { "f-power": 2, "f-gone": 1 } },
          { name: "Worst", type: { kind: "structRef", guid: "stats" }, defaultValue: { "f-power": "high" } }] } },
    ];
    expect(storedTypeValueDiagnostics(documents, context).map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
      ["warning", "struct.missing_field", "Loadout › Best holds a Stats value with a field Stats no longer has. The game ignores it; set the value again to clear it"],
      ["warning", "struct.value_type_mismatch", "Loadout › Worst holds a Stats value whose Power \"high\" no longer fits the field's type; the game uses the field's default"],
    ]);
  });
});

it("reports a stored Data Tree Entry whose entry is gone, by its place and its tree's name, and leaves a placed actor's to its actor", () => {
  const REF = { typeId: "struct", typeClassId: "engine:DataTreeEntry" };
  const project = runtimeValueContextFromAssets([
    { guid: "items", type: "DataTree", name: "Items", payload: { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "e", parentId: null, name: "Blade", values: {} }] } },
    { guid: "unit", type: "DataDefinition", name: "Unit", payload: { kind: "dataDefinition", fields: [{ id: "f-weapon", name: "Weapon", ...REF }] } },
    { guid: "hero", type: "Class", name: "Hero", path: "assets/Hero.class.hasset", payload: { variables: [{ id: "weapon", name: "Weapon", ...REF }] } },
  ], classGraphFromHeaderPayload);
  const gone = { Tree: "items", Entry: "Sword", EntryId: "gone" };
  const units = (weapon: unknown) => ({ kind: "dataTree", defaultDefinitionGuid: "unit", entries: [{ id: "e1", name: "Scout", parentId: null, values: { "f-weapon": weapon } }] });
  const document = (type: string, name: string, payload: unknown) => ({ type, path: `assets/${name}.hasset`, name, graphId: `doc:${name}`, payload });
  expect(storedTypeValueDiagnostics([
    document("DataTree", "Units", units(gone)),
    document("DataTree", "Renamed", units({ ...gone, EntryId: "e" })),
    document("Structure", "Kit", { kind: "structure", fields: [{ id: "f", name: "Main", ...REF, defaultValue: gone }] }),
    document("SaveGame", "Progress", { fields: [{ id: "s", name: "Favourite", type: "struct", structId: REF.typeClassId, defaultValue: gone }] }),
    document("Scene", "Arena", { actors: [{ id: "a", name: "Hero 1", classId: "Hero", properties: {}, components: [], variables: { weapon: gone } }] }),
  ], project).map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
    ["warning", "data.missing_entry", "Units › Scout › Weapon: 'Items' has no entry at 'Sword'. Choose an existing entry."],
    ["warning", "data.missing_entry", "Kit › Main: 'Items' has no entry at 'Sword'. Choose an existing entry."],
    ["warning", "data.missing_entry", "Progress › Favourite: 'Items' has no entry at 'Sword'. Choose an existing entry."],
  ]);
});

it("reads a document as often in a project with Data Trees as in one without", () => {
  const items = { guid: "items", type: "DataTree", name: "Items", payload: { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "e", parentId: null, name: "Blade", values: {} }] } };
  const stats = { guid: "stats", type: "Structure", name: "Stats", payload: { kind: "structure", fields: [{ id: "f", name: "Power", typeId: "int" }] } };
  const reads = (...assets: Array<typeof items | typeof stats>) => {
    let count = 0;
    const payload = { get actors() { count += 1; return []; } };
    storedTypeValueDiagnostics([{ type: "Scene", path: "a", name: "Arena", graphId: "g", payload }], runtimeValueContextFromAssets(assets, classGraphFromHeaderPayload));
    return count;
  };
  expect(reads(stats, items)).toBe(reads(stats));
});
