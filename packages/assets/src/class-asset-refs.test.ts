import { describe, expect, it } from "vitest";
import { replaceClassAssetReferences } from "./class-asset-refs";

const hero = { guid: "hero-guid", classId: "Hero" };
const replacement = { guid: "npc-guid", classId: "NPC" };

describe("Class reference replacement", () => {
  it("replaces every instance and typed or GUID reference without changing display text", () => {
    const value = {
      actors: [{ id: "one", name: "Hero", classId: "Hero", components: [] },
        { id: "two", classId: "Hero", components: [] }],
      nodes: [{ data: { class: "Hero", typeClassId: "Hero", assetGuid: "hero-guid", text: "Hero" } }],
      parentClass: "Hero", dependencies: ["hero-guid", "keep"],
    };
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement }]).value).toEqual({
      actors: [{ id: "one", name: "Hero", classId: "NPC", components: [] },
        { id: "two", classId: "NPC", components: [] }],
      nodes: [{ data: { class: "NPC", typeClassId: "NPC", assetGuid: "npc-guid", text: "Hero" } }],
      parentClass: "NPC", dependencies: ["npc-guid", "keep"],
    });
    expect(value.actors[0]!.classId).toBe("Hero");
  });

  it("follows a Layer Component's Class", () => {
    const value = { components: [{ id: "sign", classId: "LayerComponent", properties: { layerActorClassId: "Hero", layerAssetGuid: "" } }] };
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement }]).value.components[0]!.properties.layerActorClassId).toBe("NPC");
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement: null }]).value.components[0]!.properties.layerActorClassId).toBeNull();
  });

  it("clears None while preserving valid actor and component identities", () => {
    const value = {
      actors: [{ id: "actor", classId: "Hero", components: [
        { id: "component", classId: "Hero", properties: { amount: 1 } },
      ] }],
      parentClass: "Hero", gameInstanceClass: "Hero", editorUtilityObjects: ["Hero", "Keep"],
      nodes: [{ data: { classId: "Hero", class: "Hero", guid: "hero-guid" } }],
      dependencies: ["keep", "hero-guid"],
    };
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement: null }]).value).toEqual({
      actors: [{ id: "actor", classId: "Actor", components: [
        { id: "component", classId: "ActorComponent", properties: { amount: 1 } },
      ] }],
      parentClass: "Object", gameInstanceClass: null, editorUtilityObjects: ["Keep"],
      nodes: [{ data: { classId: null, class: null, guid: null } }],
      dependencies: ["keep"],
    });
  });

  it("does not rewrite class-looking text or mutate an unrelated payload", () => {
    const value = { name: "Hero", source: "new Hero()", note: "prefix-hero-guid", classId: "Keep" };
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement }])).toEqual({ value, changed: false });
    expect(replaceClassAssetReferences(value, [{ ...hero, replacement }]).value).toBe(value);
  });

  it("updates serialized Spawn Actor defaults and Class variable defaults", () => {
    const graph = { nodes: [{ properties: { "default:classId": "Hero", "default:text": "Hero" },
      pins: [{ type: { kind: "classRef", classId: "Hero" } }] }],
      variables: [{ typeId: "class", defaultValue: "Hero" }, { typeId: "string", defaultValue: "Hero" }] };
    const result = replaceClassAssetReferences(graph, [{ ...hero, replacement }]).value;
    expect(result.nodes[0]!.properties).toEqual({ "default:classId": "NPC", "default:text": "Hero" });
    expect(result.variables.map((entry) => entry.defaultValue)).toEqual(["NPC", "Hero"]);
    const cleared = replaceClassAssetReferences(graph, [{ ...hero, replacement: null }]).value;
    expect(cleared.nodes[0]!.pins[0]!.type.classId).toBe("Object");
    expect(cleared.nodes[0]!.properties["default:classId"]).toBeNull();
  });

  it("follows the values other declarations type as a Class, and leaves the same word in a text", () => {
    const boss = { id: "f-boss", name: "Boss", typeId: "class" };
    const types = {
      parentClass: "Spawner",
      classVariables: (classId: string) => classId !== "Spawner" ? [] : [
        { id: "m-enemy", name: "Enemy", typeId: "class" }, { id: "m-wave", name: "Wave", typeId: "class", container: "array" },
        { id: "m-loot", name: "Loot", typeId: "int", container: "map", keyTypeId: "class" },
        { id: "m-info", name: "Info", typeId: "struct", typeClassId: "wave" }, { id: "m-note", name: "Note", typeId: "string" },
      ],
      definitionFields: (guid: string) => guid === "wave" || guid === "save-fields" ? [boss] : undefined,
      graphPins: (type: string) => type === "select.class" ? [{ id: "index", type: { kind: "bool" } }, { id: "true", type: { kind: "classRef" } }] : undefined,
      blackboardKeys: (guid: string) => guid === "board" ? [{ name: "Prey", type: { kind: "classRef" } }, { name: "Cry", type: { kind: "string" } }] : undefined,
    };
    const document = (id: string) => {
      const variables = { "m-enemy": id, "m-wave": [id, "Keep"], "m-loot": [...(id ? [{ key: id, value: 3 }] : []), { key: "Keep", value: 4 }], "m-info": { "f-boss": id }, "m-note": "Hero" };
      return {
        actors: [{ id: "a", classId: "Spawner", components: [], variables, properties: { sceneLayerActors: [id, { classId: "Spawner", defaults: {}, variables }] } }],
        classDefaults: { "m-enemy": id, "m-note": "Hero" },
        members: [{ kind: "variable", name: "Info", typeId: "struct", typeClassId: "wave", defaultValue: { "f-boss": id } }],
        blackboardGuid: "board",
        nodes: [{ id: "n", type: "select.class", data: { "default:true": id, "default:index": "Hero" } },
          { id: "cry", classId: "bt.task.setBlackboard", properties: { key: "Cry", value: "Hero" }, decorators: [
            { id: "prey", classId: "bt.decorator.compareBlackboardValue", properties: { key: "Prey", op: "eq", value: id } },
          ] }],
        keys: [{ name: "boss", type: { kind: "classRef", classId: "Actor" }, defaultValue: id }],
        saves: { dataDefinitionId: "save-fields", defaults: { "f-boss": id || null }, fields: [
          { id: "s", name: "Boss", type: "class", defaultValue: id || null }, { id: "t", name: "Title", type: "string", defaultValue: "Hero" },
        ] },
        eventTracks: [{ inputs: [{ id: "i", name: "Boss", typeId: "class" }, { id: "j", name: "Title", typeId: "string" }], keys: [{ Time: 0, values: { Boss: id, Title: "Hero" } }] }],
        list: { itemClassId: id || null, componentClassId: id || null },
      };
    };
    const source = document("Hero");
    expect(replaceClassAssetReferences(source, [{ ...hero, replacement }], types).value).toEqual(document("NPC"));
    expect(replaceClassAssetReferences(source, [{ ...hero, replacement: null }], types).value).toEqual(document(""));
    expect(replaceClassAssetReferences(source, [{ guid: "other", classId: "Other", replacement }], types).value).toBe(source);
  });

  it("keeps one entry in a Map keyed by a Class that is replaced by another of its keys", () => {
    const loot = (...defaultValue: Array<{ key: string; value: number }>) => ({ typeId: "int", container: "map", keyTypeId: "class", defaultValue });
    expect(replaceClassAssetReferences(loot({ key: "Hero", value: 1 }, { key: "NPC", value: 2 }), [{ ...hero, replacement }]).value)
      .toEqual(loot({ key: "NPC", value: 2 }));
  });

  it("follows a Class named as `class:<id>` in curve values, Appear Modes and Enum nodes, whose settings keep one that is deleted", () => {
    const document = (id: string) => ({
      components: [{ classId: "2DRichTextComponent", properties: { appearModes: ["fade", `class:${id}`], appearTransition: `class:${id}`, text: "class:Hero" } }],
      tracks: [{ keys: [{ Time: 0, Value: 1, Interpolation: `class:${id}` }] }],
      members: [{ typeId: "enum", typeClassId: "engine:EasingCurve", defaultValue: `class:${id}` }, { typeId: "string", defaultValue: "class:Hero" }],
      nodes: [
        { id: "make", type: "enum.make", data: { enumGuid: "engine:EasingCurve", "default:value": `class:${id}`, members: [{ name: "linear", value: 0 }, { name: `class:${id}`, value: 31 }] } },
        { id: "select", type: "enum.select", data: { enumGuid: "engine:EasingCurve", [`default:option:class%3A${id}`]: 2 } },
      ],
      edges: [
        { source: "switch", sourceHandle: `case:class:${id}`, target: "select", targetHandle: `option:class%3A${id}` },
        { source: "text", sourceHandle: "case:class%3AHero", target: "make", targetHandle: "execIn" },
      ],
    });
    const source = document("Hero");
    expect(replaceClassAssetReferences(source, [{ ...hero, replacement }]).value).toEqual(document("NPC"));
    expect(replaceClassAssetReferences(source, [{ ...hero, replacement: null }]).value).toBe(source);
  });

  it("rewrites Class arrays, map keys and values, and custom pin defaults without touching text entries", () => {
    const value = { members: [
      { container: "array", typeId: "class", defaultValue: ["Hero", "Keep"] },
      { container: "map", keyTypeId: "class", typeId: "string", defaultValue: [{ key: "Hero", value: "Hero" }] },
      { container: "map", keyTypeId: "string", typeId: "class", defaultValue: [{ key: "Hero", value: "Hero" }] },
    ], nodes: [{ pins: [{ id: "custom", type: { kind: "classRef", classId: "Actor" } }], properties: { "default:custom": "Hero" } }] };
    const result = replaceClassAssetReferences(value, [{ ...hero, replacement }]).value;
    expect(result.members.map((member) => member.defaultValue)).toEqual([
      ["NPC", "Keep"], [{ key: "NPC", value: "Hero" }], [{ key: "Hero", value: "NPC" }],
    ]);
    expect(result.nodes[0]!.properties["default:custom"]).toBe("NPC");
  });
});
