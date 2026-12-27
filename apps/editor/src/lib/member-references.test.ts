import { describe, expect, it } from "vitest";
import { enumSwitchCasePinId, selectOptionPinId } from "@haptic/scripting-nodes";
import {
  countMemberReferences,
  rewriteTypeMemberValues,
  type MemberReferenceDocument,
  type MemberReferenceSlot,
  type MemberReferenceTarget,
} from "./member-references";

type Node = { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> };
const node = (id: string, type: string, data: Record<string, unknown>): Node => ({ id, type, position: { x: 0, y: 0 }, data });

/** Hero (the owner): Health, Jump (with a local Tmp), Heal, On Died and On Hit. */
const hero: MemberReferenceDocument = {
  assetGuid: "hero",
  assetName: "Hero",
  isThisAsset: true,
  selfClassId: "Hero",
  content: {
    members: [
      { id: "var-health", kind: "variable", name: "Health" },
      { id: "var-mana", kind: "variable", name: "Mana" },
      { id: "fn-jump", kind: "function", name: "Jump" },
      { id: "fn-heal", kind: "function", name: "Heal" },
      { id: "var-tmp", kind: "variable", name: "Tmp", functionId: "fn-jump" },
      { id: "disp-died", kind: "dispatcher", name: "On Died" },
      { id: "evt-hit", kind: "event", name: "On Hit" },
    ],
    nodes: [
      node("get-health", "variables.get", { variableId: "var-health", variableName: "Health", classId: "Hero" }),
      node("get-mana", "variables.get", { variableId: "var-mana", variableName: "Mana" }),
      node("call-jump", "functions.call", { memberId: "fn-jump", functionName: "Jump" }),
      node("call-jumper", "functions.call", { memberId: "fn-jumper", functionName: "Jumper" }),
      node("call-died", "flow.dispatcher.call", { memberId: "disp-died", name: "On Died", implicitSelf: true }),
      node("bind-other", "flow.dispatcher.bind", { memberId: "disp-died-twice", name: "On Died Twice", implicitSelf: true }),
      node("evt-hit", "flow.event.custom", { name: "On Hit" }),
      node("call-hit", "flow.event.call", { memberId: "evt-hit", name: "On Hit" }),
    ],
    edges: [],
    functionGraphs: {
      "fn-jump": {
        nodes: [
          node("recurse", "functions.call", { memberId: "fn-jump", functionName: "Jump" }),
          node("get-tmp", "variables.get", { variableId: "var-tmp", scope: "local", functionId: "fn-jump" }),
          node("jump-health", "variables.get", { variableId: "var-health" }),
        ],
        edges: [],
      },
      "fn-heal": {
        nodes: [node("set-health", "variables.set", { variableId: "var-health" })],
        edges: [],
      },
    },
  },
};

/** Another Class that reaches Hero's members through a Hero reference. */
const enemy: MemberReferenceDocument = {
  assetGuid: "enemy",
  assetName: "Enemy",
  isThisAsset: false,
  selfClassId: "Enemy",
  content: {
    members: [{ id: "enemy-health", kind: "variable", name: "Health" }],
    nodes: [
      node("hero-health", "variables.get", { variableId: "var-health", classId: "Hero", implicitSelf: false }),
      node("hero-jump", "functions.call", { memberId: "fn-jump", functionName: "Jump", classId: "Hero" }),
      node("own-jump", "functions.call", { memberId: "enemy-jump", functionName: "Jump" }),
      node("copy-health", "variables.get", { variableId: "var-health" }),
    ],
    edges: [],
  },
};

/** A subclass of Hero using inherited members on Self. */
const boss: MemberReferenceDocument = {
  assetGuid: "boss",
  assetName: "Boss",
  isThisAsset: false,
  selfClassId: "Boss",
  content: {
    members: [],
    nodes: [
      node("boss-jump", "functions.call", { memberId: "fn-jump", functionName: "Jump" }),
      node("boss-parent-hit", "flow.event.callParent", { eventType: "flow.event.custom", eventId: "evt-hit", eventName: "On Hit" }),
      node("boss-died", "flow.dispatcher.bind", { memberId: "disp-died", name: "On Died", implicitSelf: true }),
    ],
    edges: [],
  },
};

/** A subclass that declares its own Jump, which answers its Calls. */
const ninja: MemberReferenceDocument = {
  assetGuid: "ninja",
  assetName: "Ninja",
  isThisAsset: false,
  selfClassId: "Ninja",
  content: {
    members: [{ id: "ninja-jump", kind: "function", name: "Jump" }],
    nodes: [node("ninja-call", "functions.call", { memberId: "ninja-jump", functionName: "Jump" })],
    edges: [],
  },
};

const parents: Record<string, string> = { Boss: "Hero", Ninja: "Hero", Hero: "Actor", Enemy: "Actor" };
const parentOf = (id: string) => parents[id] ?? null;
const documents = [hero, enemy, boss, ninja];

/** Make Enum's data, with the Value pin the scan reads its member through. */
const makeEnum = (enumGuid: string, value: string) => ({ enumGuid, "default:value": value, __pins: [{ id: "value", direction: "in", type: { kind: "enumRef", guid: enumGuid } }] });

describe("countMemberReferences for Class members", () => {
  it.each<[string, MemberReferenceTarget, Array<[string, number]>]>([
    [
      "a variable: Event Graph and function graphs here, a bound Get in another Class",
      { kind: "variable", classId: "Hero", variableId: "var-health" },
      [["Hero", 3], ["Enemy", 1]],
    ],
    [
      "a function, by id: not its own recursive Call; a subclass's Self Call but not a Call of its own function of that name",
      { kind: "function", classId: "Hero", functionId: "fn-jump", name: "Jump" },
      [["Hero", 1], ["Boss", 1], ["Enemy", 1]],
    ],
    [
      "a Local Variable: only inside its function",
      { kind: "variable", classId: "Hero", variableId: "var-tmp", functionId: "fn-jump" },
      [["Hero", 1]],
    ],
    [
      "a custom event: its Call nodes and a subclass's Call Parent, not the event itself",
      { kind: "event", classId: "Hero", eventId: "evt-hit", name: "On Hit" },
      [["Hero", 1], ["Boss", 1]],
    ],
    [
      "an Event Dispatcher, by id: here and in a subclass, not another dispatcher",
      { kind: "dispatcher", classId: "Hero", dispatcherId: "disp-died", name: "On Died" },
      [["Hero", 1], ["Boss", 1]],
    ],
  ])("counts %s", (_label, target, expected) => {
    const result = countMemberReferences([target], documents, { parentOf });
    expect(result.byAsset.map((entry) => [entry.assetName, entry.count])).toEqual(expected);
    expect(result.total).toBe(expected.reduce((sum, [, count]) => sum + count, 0));
  });

  it("delete a variable: counts the Timeline tracks that animate it and the Actor Switcher entries that start it, by member id", () => {
    const level: MemberReferenceDocument = { assetGuid: "level", assetName: "Level", isThisAsset: false, content: {
      actors: [{ id: "h", classId: "Hero", components: [] },
        { id: "s", classId: "SceneLayerActorSwitcher", components: [], properties: {
          sceneLayerActors: [{ classId: "Hero", defaults: { name: "Health" }, variables: { "var-health": 5 } }, { classId: "Hero", defaults: {}, variables: { "var-mana": 1 } }] } }],
      timelineClips: [{ id: "c", objects: [{ id: "o", actorId: "h", tracks: [
        { id: "t1", target: { kind: "variable", property: "var-health" }, valueType: "float", keys: [] },
        // A track of another variable, and one of a component property that happens to be named like the variable.
        { id: "t2", target: { kind: "variable", property: "var-mana" }, valueType: "float", keys: [] },
        { id: "t3", target: { kind: "component", componentId: "x", property: "Health" }, valueType: "float", keys: [] }] }] }],
    } };
    const cutscene: MemberReferenceDocument = { assetGuid: "cut", assetName: "Cutscene", isThisAsset: false, content: {
      proxies: [{ id: "p", name: "Hero", represents: "actor", classId: "Hero",
        tracks: [{ id: "t", target: { kind: "variable", property: "var-health" }, valueType: "float", keys: [] }] }] } };
    expect(countMemberReferences([{ kind: "variable", classId: "Hero", variableId: "var-health" }], [level, cutscene], { parentOf }).byAsset
      .map((entry) => [entry.assetName, entry.count])).toEqual([["Cutscene", 1], ["Level", 2]]);
  });

  it("counts the Spawn Actor and Create Object nodes that set or wire a variable of the Class or a subclass picked on them", () => {
    const spawner: MemberReferenceDocument = { assetGuid: "spawner", assetName: "Spawner", isThisAsset: false, selfClassId: "Spawner", content: {
      nodes: [
        node("set", "actor.spawn", { "default:classId": "Hero", "default:var-health": 5 }),
        node("wired", "actor.deferredSpawn", { "default:classId": "Boss" }),
        node("created", "object.create", { "default:class": "Hero", "default:var-health": 5 }),
        // Another variable, an unrelated Class with a value left from Hero, a Class that is wired, and an input left alone.
        node("mana", "actor.spawn", { "default:classId": "Hero", "default:var-mana": 5 }),
        node("enemy", "actor.spawn", { "default:classId": "Enemy", "default:var-health": 5 }),
        node("any", "actor.spawn", { "default:classId": "Hero", "default:var-health": 5 }),
        node("plain", "actor.spawn", { "default:classId": "Hero" }),
      ],
      edges: [
        { id: "e1", source: "get", sourceHandle: "out", target: "wired", targetHandle: "var-health" },
        { id: "e2", source: "pick", sourceHandle: "out", target: "any", targetHandle: "classId" },
      ],
    } };
    expect(countMemberReferences([{ kind: "variable", classId: "Hero", variableId: "var-health" }], [spawner], { parentOf }).total).toBe(3);
    // A function's Local Variable is never an input of a spawn node.
    expect(countMemberReferences([{ kind: "variable", classId: "Hero", variableId: "var-health", functionId: "fn-jump" }], [spawner], { parentOf }).total).toBe(0);
  });

  it("returns nothing for a member no node names", () => {
    expect(countMemberReferences([{ kind: "variable", classId: "Hero", variableId: "var-unused" }], documents, { parentOf }))
      .toEqual({ total: 0, byAsset: [], unchecked: 0 });
  });

  it("skips function graphs deleted in the same action", () => {
    const result = countMemberReferences(
      [{ kind: "variable", classId: "Hero", variableId: "var-health" }],
      [hero],
      { parentOf, deletedFunctionIds: new Set(["fn-heal", "fn-jump"]) },
    );
    expect(result.byAsset).toEqual([{ assetGuid: "hero", assetName: "Hero", count: 1, isThisAsset: true }]);
  });

  it("counts a node once when several deleted members share it, and carries unchecked assets", () => {
    const result = countMemberReferences(
      [
        { kind: "dispatcher", classId: "Hero", dispatcherId: "disp-died", name: "On Died" },
        { kind: "dispatcher", classId: "Hero", dispatcherId: "disp-died", name: "On Died" },
      ],
      [hero],
      { parentOf, unchecked: 2 },
    );
    expect(result).toEqual({ total: 1, byAsset: [{ assetGuid: "hero", assetName: "Hero", count: 1, isThisAsset: true }], unchecked: 2 });
  });
});

const doc = (assetName: string, content: unknown, isThisAsset = false): MemberReferenceDocument => ({
  assetGuid: assetName.toLowerCase(),
  assetName,
  isThisAsset,
  content,
});

describe("countMemberReferences for other kinds", () => {
  const structUser = doc("Struct User", {
    nodes: [
      node("make", "struct.make", { structGuid: "s1" }),
      node("break", "struct.break", { structGuid: "s1" }),
      node("make-out", "struct.make", { structGuid: "s1", "default:out__arg": 3 }),
      node("make-other", "struct.make", { structGuid: "s2" }),
      node("set", "struct.setMembers", { structGuid: "s1", "default:Mana": 0 }),
      node("sort", "array.sortByField", { fieldId: "Rank" }),
      node("find-other", "array.findByField", { fieldId: "Level" }),
      node("src", "math.add", {}),
    ],
    edges: [
      { id: "e1", source: "src", target: "make", sourceHandle: "out", targetHandle: "Health" },
      { id: "e2", source: "break", target: "src", sourceHandle: "Armor", targetHandle: "a" },
      { id: "e3", source: "src", target: "make-other", sourceHandle: "out", targetHandle: "Speed" },
      { id: "e4", source: "src", target: "set", sourceHandle: "out", targetHandle: "Stamina" },
    ],
  });
  const enumUser = doc("Enum User", {
    members: [{ id: "v", kind: "variable", name: "Tint", typeId: "enum", typeClassId: "e1", defaultValue: "Blue" }],
    nodes: [
      node("make-red", "enum.make", makeEnum("e1", "Red")),
      node("make-red-other", "enum.make", makeEnum("e2", "Red")),
      node("switch", "enum.switch", { enumGuid: "e1" }),
      node("pin-default", "flow.custom", {
        __pins: [{ id: "tint", direction: "in", type: { kind: "enumRef", guid: "e1" } }],
        "default:tint": "Blue",
      }),
      node("next", "flow.print", {}),
    ],
    edges: [{ id: "e1", source: "switch", target: "next", sourceHandle: "case:Green", targetHandle: "execIn" }],
  });
  const interfaceUser = doc("Interface User", {
    members: [{ id: "f", kind: "function", name: "Interact", implementsInterface: { assetGuid: "i1", methodId: "m-interact" } }],
    nodes: [
      node("call", "interface.call", { interfaceGuid: "i1", methodId: "m-interact", method: "Interact" }),
      node("call-other", "interface.call", { interfaceGuid: "i1", methodId: "m-inspect", method: "Inspect" }),
    ],
    edges: [],
  });
  const tree = doc("Patrol Tree", {
    rootId: "root",
    blackboardGuid: "bb1",
    nodes: [
      { id: "root", kind: "selector", classId: "bt.selector", children: ["move"], properties: {}, services: [{ id: "s", classId: "x", properties: { key: "Target" } }],
        decorators: [{ id: "d", classId: "y", abortMode: "none", observedKeys: ["Target"], properties: {} }] },
      { id: "move", kind: "task", classId: "bt.task.moveToBlackboardKey", children: [], decorators: [], services: [], properties: { key: "Target" } },
    ],
  });
  const otherTree = doc("Other Tree", { rootId: "r", blackboardGuid: "bb2", nodes: [
    { id: "r", kind: "task", classId: "t", children: [], decorators: [], services: [], properties: { key: "Target" } },
  ] });
  const animGraph = doc("Locomotion", {
    variables: [{ id: "speed", name: "Speed" }],
    animationObject: { nodes: [node("a", "variables.set", { variableId: "speed" })], edges: [] },
    stateMachine: {
      states: [{ id: "idle", stateGraph: { nodes: [node("b", "variables.get", { variableId: "speed" })], edges: [] } }],
      transitions: [{ id: "t", ruleGraph: { nodes: [node("c", "variables.get", { variableId: "speed" }), node("d", "variables.get", { variableId: "jumping" })], edges: [] } }],
    },
  }, true);
  const scene = doc("Level", {
    script: {
      nodes: [
        node("save-get", "saveGame.getField", { fieldId: "coins" }),
        node("save-set", "saveGame.setField", { fieldId: "lives" }),
        node("bind-line", "flow.dispatcher.bind", { name: "On Line", classId: "TimelineClip:level:clip-1" }),
        node("bind-line-other", "flow.dispatcher.bind", { name: "On Line", classId: "TimelineClip:level:clip-2" }),
        node("comp", "variables.get", { componentId: "mesh-1", classId: "Hero" }),
        node("comp-event", "flow.event.componentHit", { componentId: "mesh-1" }),
      ],
      edges: [],
    },
  });
  const ownComponents = { ...scene, isThisAsset: true, selfClassId: "Hero", assetName: "Hero" };

  it.each<[string, MemberReferenceTarget, MemberReferenceDocument[], number]>([
    ["a wired Make field", { kind: "structField", structGuid: "s1", fieldId: "Health" }, [structUser], 1],
    ["a wired Break field", { kind: "structField", structGuid: "s1", fieldId: "Armor" }, [structUser], 1],
    ["a field named like a fixed pin, by its default", { kind: "structField", structGuid: "s1", fieldId: "out" }, [structUser], 1],
    ["an unwired field of that Structure", { kind: "structField", structGuid: "s1", fieldId: "Speed" }, [structUser], 0],
    ["a typed Set Members field", { kind: "structField", structGuid: "s1", fieldId: "Mana" }, [structUser], 1],
    ["a wired Set Members field", { kind: "structField", structGuid: "s1", fieldId: "Stamina" }, [structUser], 1],
    ["the field a Sort Array by Field node picked", { kind: "structField", structGuid: "s1", fieldId: "Rank" }, [structUser], 1],
    ["an Enum value on Make Enum", { kind: "enumMember", enumGuid: "e1", memberId: "Red" }, [enumUser], 1],
    ["a wired Switch case", { kind: "enumMember", enumGuid: "e1", memberId: "Green" }, [enumUser], 1],
    ["a pin default and a variable default", { kind: "enumMember", enumGuid: "e1", memberId: "Blue" }, [enumUser], 2],
    ["Interface Calls and implementations", { kind: "interfaceMethod", interfaceGuid: "i1", methodId: "m-interact" }, [interfaceUser], 2],
    ["a key in node, decorator and service fields of trees on that Blackboard", { kind: "blackboardKey", blackboardGuid: "bb1", keyName: "Target" }, [tree, otherTree], 3],
    ["an Animation Graph variable in its Animation Object, state and rule graphs", { kind: "animVariable", variableId: "speed" }, [animGraph], 3],
    ["a Save Game field by id", { kind: "saveField", fieldId: "coins" }, [scene], 1],
    ["a Custom Event Track's dispatcher on that clip only", { kind: "timelineTrack", clipId: "clip-1", name: "On Line" }, [scene], 1],
    ["a component's Get and event nodes", { kind: "component", classId: "Hero", componentId: "mesh-1" }, [ownComponents], 2],
  ])("counts %s", (_label, target, docs, expected) => {
    expect(countMemberReferences([target], docs).total).toBe(expected);
  });

  it("keeps an Animation Graph variable's references to its own graph", () => {
    const elsewhere = { ...animGraph, isThisAsset: false };
    expect(countMemberReferences([{ kind: "animVariable", variableId: "speed" }], [elsewhere]).total).toBe(0);
  });
});

describe("countMemberReferences for stored values and component lookups", () => {
  const level = doc("Level", {
    actors: [
      // Placed values by member id.
      { id: "a", classId: "Spinner", properties: {}, components: [], variables: { "v-mode": "Fast", "v-config": { Rate: 4 } } },
      { id: "b", classId: "Spinner", properties: {}, components: [], variables: { "v-mode": "Slow" } },
      { id: "c", classId: "Turret", properties: {}, components: [], variables: { "v-modes": ["Fast"] } },
    ],
  });
  const data = doc("Data", {
    fields: [{ id: "f", name: "Saved", typeId: "enum", typeClassId: "e1", defaultValue: "Fast" }],
    keys: [{ name: "Mode", type: { kind: "enumRef", guid: "e1" }, defaultValue: "Fast" }],
    entries: [{ id: "row", values: { s: "Fast" }, schema: [{ id: "s", name: "Speed", typeId: "enum", typeClassId: "e1" }] }],
  });
  const probe = doc("Probe", {
    nodes: [node("set", "saveGame.setField", { fieldId: "saved", typeId: "enum", typeClassId: "e1", "default:value": "Fast" })],
    edges: [],
  });
  const variables: Record<string, MemberReferenceSlot[]> = {
    Spinner: [{ id: "v-mode", name: "Mode", typeId: "enum", typeClassId: "e1" }, { id: "v-config", name: "Config", typeId: "struct", typeClassId: "s1" }],
    // Turret inherits nothing here but declares an Array of the Enum.
    Turret: [{ id: "v-modes", name: "Modes", typeId: "enum", typeClassId: "e1", container: "array" }],
  };
  const options = {
    classVariables: (classId: string) => variables[classId],
    graphPins: (type: string) => type === "saveGame.setField" ? [{ id: "value", direction: "in", type: { kind: "enumRef", guid: "e1" } }] : undefined,
  };

  it.each<[string, MemberReferenceTarget, MemberReferenceDocument[], Array<[string, number]>]>([
    ["placed actors' Enum values, single and in an Array", { kind: "enumMember", enumGuid: "e1", memberId: "Fast" }, [level], [["Level", 2]]],
    ["a placed actor's Structure value that sets the field", { kind: "structField", structGuid: "s1", fieldId: "Rate" }, [level], [["Level", 1]]],
    ["field, key and Data Tree values of the Enum", { kind: "enumMember", enumGuid: "e1", memberId: "Fast" }, [data], [["Data", 3]]],
    ["a pin default typed from the node catalog when no pin list is saved", { kind: "enumMember", enumGuid: "e1", memberId: "Fast" }, [probe], [["Probe", 1]]],
  ])("counts %s", (_label, target, docs, expected) => {
    expect(countMemberReferences([target], docs, options).byAsset.map((entry) => [entry.assetName, entry.count])).toEqual(expected);
  });

  const lookups = (componentClassId: string) => ({
    assetGuid: "walker",
    assetName: "Walker",
    isThisAsset: true,
    selfClassId: "Walker",
    content: {
      nodes: [
        node("named", "component.getNamed", { componentClassId, implicitSelf: true }),
        node("first", "component.getFirstOfType", { "default:classId": componentClassId }),
        node("other", "component.getNamed", { componentClassId, implicitSelf: false }),
      ],
      edges: [],
    },
  });
  const componentParents: Record<string, string> = { MovementComponent: "ActorComponent", WalkMovement: "MovementComponent" };
  const lookupParentOf = (id: string) => componentParents[id] ?? null;

  it.each<[string, string[], number]>([
    ["the last component of the class asked for goes", [], 2],
    ["another component of that class stays", ["MovementComponent"], 0],
    ["a component of a subclass of it stays", ["WalkMovement"], 0],
  ])("counts Self lookups by class when %s", (_label, remainingClassIds, expected) => {
    const result = countMemberReferences(
      [{ kind: "componentLookup", classId: "Walker", deletedClassIds: ["MovementComponent"], remainingClassIds }],
      [lookups("MovementComponent")],
      { parentOf: lookupParentOf },
    );
    expect(result.total).toBe(expected);
  });
});

describe("countMemberReferences for an Enum member across the project", () => {
  /** Enum `team` loses `m-blue`: Hero declares Side; Scout (a child of Hero) sets it in its Class Defaults. */
  const variables: Record<string, MemberReferenceSlot[]> = { Hero: [{ id: "v-side", name: "Side", typeId: "enum", typeClassId: "team" }] };
  const parents: Record<string, string> = { Scout: "Hero" };
  const options = {
    classVariables: (classId: string) => variables[classId],
    parentOf: (classId: string) => parents[classId] ?? null,
    graphPins: (type: string) => type === "enum.equals" ? [{ id: "a", direction: "in", type: { kind: "enumRef", guid: "team" } }] : undefined,
  };
  const target = { kind: "enumMember", enumGuid: "team", memberId: "m-blue" } as const;
  const documents: MemberReferenceDocument[] = [
    // A closed graph's pin default.
    { ...doc("Judge", { nodes: [node("eq", "enum.equals", { enumGuid: "team", "default:a": "m-blue" })], edges: [] }), selfClassId: "Judge" },
    // A child Class's Class Default for its parent's variable.
    { ...doc("Scout", { nodes: [], edges: [], classDefaults: { "v-side": "m-blue" } }), selfClassId: "Scout" },
    // A Scene: a placed actor, a Switcher entry, a Timeline key and an event-track value.
    doc("Arena", {
      actors: [
        { id: "a0", name: "Hero 1", classId: "Hero", properties: {}, components: [], variables: { "v-side": "m-blue" } },
        { id: "s0", name: "Switcher", classId: "SceneLayerActorSwitcher", components: [], properties: { sceneLayerActors: [{ classId: "Hero", variables: { "v-side": "m-blue" } }] } },
      ],
      timelineClips: [{ id: "c", name: "Intro", objects: [{ id: "o", actorId: "a0", tracks: [{ id: "t", target: { kind: "variable", property: "v-side" }, valueType: "enum",
        keys: [{ id: "k1", Time: 0, Value: "m-blue" }, { id: "k2", Time: 1, Value: "m-red" }] }] }],
      eventTracks: [{ id: "e", name: "On Turn", inputs: [{ name: "To", typeId: "enum", typeClassId: "team" }], keys: [{ id: "ek", time: 0, values: { To: "m-blue" } }] }] }],
    }),
    // A Prefab's Class component value.
    doc("Crate", { components: [{ id: "c0", classId: "Hero", name: "Guard", properties: {}, variables: { "v-side": "m-blue" } }] }),
    // A Data asset's entry.
    doc("Units", { entries: [{ id: "row", values: { s: "m-blue" }, schema: [{ id: "s", name: "Side", typeId: "enum", typeClassId: "team" }] }] }),
  ];

  it("counts every stored value that uses it: graphs, Class Defaults, Scenes with their Timeline and Switcher values, Prefabs and Data", () => {
    expect(countMemberReferences([target], documents, options).byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([
      ["Arena", 4], ["Crate", 1], ["Judge", 1], ["Scout", 1], ["Units", 1],
    ]);
  });

  it("sets a Class Default holding it to the replacement, as every other value", () => {
    const [scout] = rewriteTypeMemberValues({ target, replacement: "m-red" }, [documents[1]!], options);
    expect(scout?.content).toEqual({ nodes: [], edges: [], classDefaults: { "v-side": "m-red" } });
  });
});

describe("countMemberReferences for values nested in Structures", () => {
  /** Enum `mode` (A, B); Loadout has a `mode` field; Kit holds a Loadout and an Array of `mode`. */
  const fields: Record<string, MemberReferenceSlot[]> = {
    loadout: [{ name: "Mode", typeId: "enum", typeClassId: "mode" }],
    kit: [{ name: "Main", typeId: "struct", typeClassId: "loadout" }, { name: "Modes", typeId: "enum", typeClassId: "mode", container: "array" }],
  };
  const options = {
    structFields: (guid: string) => fields[guid],
    classVariables: (classId: string) => classId === "Hero" ? [{ id: "v-loadouts", name: "Loadouts", typeId: "struct", typeClassId: "loadout", container: "array" }] : undefined,
  };
  const variable = (slot: Record<string, unknown>) => doc("Hero", { members: [{ id: "v", kind: "variable", name: "V", ...slot }], nodes: [], edges: [] });
  const B = { kind: "enumMember", enumGuid: "mode", memberId: "B" } as const;

  it.each<[string, MemberReferenceTarget, MemberReferenceDocument, number]>([
    ["an Array of Structures in a Class variable's default", B,
      variable({ typeId: "struct", typeClassId: "loadout", container: "array", defaultValue: [{ Mode: "A" }, { Mode: "B" }] }), 1],
    ["no entry of an Array of Structures holding it", B,
      variable({ typeId: "struct", typeClassId: "loadout", container: "array", defaultValue: [{ Mode: "A" }] }), 0],
    ["a Structure variable's default", B, variable({ typeId: "struct", typeClassId: "loadout", defaultValue: { Mode: "B" } }), 1],
    ["a Structure inside a Structure", B, variable({ typeId: "struct", typeClassId: "kit", defaultValue: { Main: { Mode: "B" } } }), 1],
    ["an Array of the Enum inside a Structure", B, variable({ typeId: "struct", typeClassId: "kit", defaultValue: { Modes: ["A", "B"] } }), 1],
    ["Map values that are Structures", B,
      variable({ typeId: "struct", typeClassId: "loadout", container: "map", keyTypeId: "string", defaultValue: [{ key: "x", value: { Mode: "B" } }] }), 1],
    ["a Structure field's default", B,
      doc("Gear", { kind: "structure", fields: [{ id: "f", name: "Main", typeId: "struct", typeClassId: "loadout", defaultValue: { Mode: "B" } }] }), 1],
    ["a placed actor's Array of Structures", B,
      doc("Level", { actors: [{ id: "a", classId: "Hero", properties: {}, components: [], variables: { "v-loadouts": [{ Mode: "B" }] } }] }), 1],
    ["a Structure pin default on a node", B, doc("Graph", {
      nodes: [node("n", "flow.custom", { __pins: [{ id: "kit", direction: "in", type: { kind: "structRef", guid: "kit" } }], "default:kit": { Main: { Mode: "B" } } })],
      edges: [],
    }), 1],
    ["a Structure field set inside another Structure", { kind: "structField", structGuid: "loadout", fieldId: "Mode" },
      variable({ typeId: "struct", typeClassId: "kit", defaultValue: { Main: { Mode: "A" } } }), 1],
    // Direct shapes, as controls.
    ["an Enum variable's default", B, variable({ typeId: "enum", typeClassId: "mode", defaultValue: "B" }), 1],
    ["an Array of the Enum", B, variable({ typeId: "enum", typeClassId: "mode", container: "array", defaultValue: ["A", "B"] }), 1],
    ["Map values of the Enum", B, variable({ typeId: "enum", typeClassId: "mode", container: "map", keyTypeId: "string", defaultValue: [{ key: "x", value: "B" }] }), 1],
  ])("counts %s", (_label, target, document, expected) => {
    expect(countMemberReferences([target], [document], options).total).toBe(expected);
  });

  it("reads a Structure's fields from its open document, unsaved edits included", () => {
    const loadout = { ...doc("Loadout", { kind: "structure", fields: [{ id: "m", name: "Mode", typeId: "enum", typeClassId: "mode" }] }), assetGuid: "loadout" };
    const hero = variable({ typeId: "struct", typeClassId: "loadout", container: "array", defaultValue: [{ m: "B" }] });
    expect(countMemberReferences([B], [loadout, hero]).byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([["Hero", 1]]);
  });
});

describe("rewriteTypeMemberValues for an Enum member", () => {
  /** Enum `mode` (A, B, C) loses B; Loadout has a `mode` field; Kit holds a Loadout and an Array of `mode`. */
  const fields: Record<string, MemberReferenceSlot[]> = {
    loadout: [{ name: "Mode", typeId: "enum", typeClassId: "mode" }],
    kit: [{ name: "Main", typeId: "struct", typeClassId: "loadout" }, { name: "Modes", typeId: "enum", typeClassId: "mode", container: "array" }],
  };
  const options = {
    structFields: (guid: string) => fields[guid],
    classVariables: (classId: string) => classId === "Hero" ? [{ id: "v-loadouts", name: "Loadouts", typeId: "struct", typeClassId: "loadout", container: "array" }] : undefined,
  };
  const B = { kind: "enumMember", enumGuid: "mode", memberId: "B" } as const;
  const variable = (slot: Record<string, unknown>) => ({ members: [{ id: "v", kind: "variable", name: "V", ...slot }], nodes: [], edges: [] });
  const rewrite = (content: unknown, replacement = "A") =>
    rewriteTypeMemberValues({ target: B, replacement: replacement }, [doc("User", content)], options).map(({ assetName, content: next, count, keptMapKeys }) => ({ assetName, next, count, keptMapKeys }));

  it.each<[string, Record<string, unknown>, unknown]>([
    ["an Enum variable's default", { typeId: "enum", typeClassId: "mode", defaultValue: "B" }, "A"],
    ["an Array of the Enum", { typeId: "enum", typeClassId: "mode", container: "array", defaultValue: ["B", "C", "B"] }, ["A", "C", "A"]],
    ["Map values of the Enum", { typeId: "enum", typeClassId: "mode", container: "map", keyTypeId: "string", defaultValue: [{ key: "x", value: "B" }] }, [{ key: "x", value: "A" }]],
    ["a Map key with no entry for the first member", { typeId: "int", container: "map", keyTypeId: "enum", keyTypeClassId: "mode", defaultValue: [{ key: "B", value: 1 }, { key: "C", value: 2 }] },
      [{ key: "A", value: 1 }, { key: "C", value: 2 }]],
    ["an Array of Structures", { typeId: "struct", typeClassId: "loadout", container: "array", defaultValue: [{ Mode: "C" }, { Mode: "B" }] }, [{ Mode: "C" }, { Mode: "A" }]],
    ["a Structure inside a Structure, and an Array in it", { typeId: "struct", typeClassId: "kit", defaultValue: { Main: { Mode: "B" }, Modes: ["B"] } },
      { Main: { Mode: "A" }, Modes: ["A"] }],
    ["Map values that are Structures", { typeId: "struct", typeClassId: "loadout", container: "map", keyTypeId: "string", defaultValue: [{ key: "x", value: { Mode: "B" } }] },
      [{ key: "x", value: { Mode: "A" } }]],
  ])("sets %s to the replacement", (_label, slot, expected) => {
    const [result] = rewrite(variable(slot));
    expect(result?.next).toEqual(variable({ ...slot, defaultValue: expected }));
    expect(result?.keptMapKeys).toBe(0);
  });

  it("keeps a Map entry whose key would collide with an existing key of the replacement", () => {
    const slot = { typeId: "int", container: "map", keyTypeId: "enum", keyTypeClassId: "mode", defaultValue: [{ key: "A", value: 1 }, { key: "B", value: 2 }] };
    expect(rewrite(variable(slot))).toEqual([]);
    const kept = rewriteTypeMemberValues({ target: B, replacement: "A" }, [doc("User", variable(slot))], options, { includeUnchanged: true });
    expect(kept.map((entry) => [entry.assetName, entry.count, entry.keptMapKeys])).toEqual([["User", 0, 1]]);
  });

  it("rewrites Make Enum, pin defaults, placed actors, Data Tree entries and Structure field defaults, and leaves the input as it was", () => {
    const content = {
      nodes: [
        node("make", "enum.make", makeEnum("mode", "B")),
        node("make-other", "enum.make", makeEnum("other", "B")),
        node("pin", "flow.custom", { __pins: [{ id: "kit", direction: "in", type: { kind: "structRef", guid: "kit" } }], "default:kit": { Main: { Mode: "B" } } }),
      ],
      edges: [],
      actors: [{ id: "a", classId: "Hero", properties: {}, components: [], variables: { "v-loadouts": [{ Mode: "B" }] } }],
      entries: [{ id: "row", values: { s: "B" }, schema: [{ id: "s", name: "Speed", typeId: "enum", typeClassId: "mode" }] }],
      fields: [{ id: "f", name: "Main", typeId: "struct", typeClassId: "loadout", defaultValue: { Mode: "B" } }],
    };
    const before = structuredClone(content);
    const [result] = rewrite(content, "C");
    expect(content).toEqual(before);
    expect(result).toEqual({
      assetName: "User",
      count: 5,
      keptMapKeys: 0,
      next: {
        ...before,
        nodes: [
          node("make", "enum.make", makeEnum("mode", "C")),
          node("make-other", "enum.make", makeEnum("other", "B")),
          node("pin", "flow.custom", { __pins: [{ id: "kit", direction: "in", type: { kind: "structRef", guid: "kit" } }], "default:kit": { Main: { Mode: "C" } } }),
        ],
        actors: [{ id: "a", classId: "Hero", properties: {}, components: [], variables: { "v-loadouts": [{ Mode: "C" }] } }],
        entries: [{ id: "row", values: { s: "C" }, schema: [{ id: "s", name: "Speed", typeId: "enum", typeClassId: "mode" }] }],
        fields: [{ id: "f", name: "Main", typeId: "struct", typeClassId: "loadout", defaultValue: { Mode: "C" } }],
      },
    });
  });

  it("takes the member's pin off Switch and Select nodes of the Enum: its wires and its typed value, and no others", () => {
    const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id, source, sourceHandle, target, targetHandle });
    const content = {
      nodes: [
        node("switch", "enum.switch", { enumGuid: "mode" }), node("other", "enum.switch", { enumGuid: "other" }),
        node("select", "enum.select", { enumGuid: "mode", [`default:${selectOptionPinId("B")}`]: 5, [`default:${selectOptionPinId("C")}`]: 6 }),
        node("wired", "enum.select", { enumGuid: "mode" }), node("log", "debug.log", {}),
      ],
      edges: [
        wire("gone-case", "switch", enumSwitchCasePinId("B"), "log", "execIn"), wire("case-c", "switch", enumSwitchCasePinId("C"), "log", "execIn"),
        wire("other-b", "other", enumSwitchCasePinId("B"), "log", "execIn"),
        wire("gone-option", "log", "message", "wired", selectOptionPinId("B")), wire("option-c", "log", "message", "wired", selectOptionPinId("C")),
      ],
    };
    const [result] = rewrite(content);
    expect(result!.next).toEqual({
      nodes: [content.nodes[0], content.nodes[1], node("select", "enum.select", { enumGuid: "mode", [`default:${selectOptionPinId("C")}`]: 6 }), content.nodes[3], content.nodes[4]],
      edges: [content.edges[1], content.edges[2], content.edges[4]],
    });
    expect(result!.count).toBe(countMemberReferences([B], [doc("User", content)], options).total);
  });

  it("delete an Enum member: resets Timeline keys, Behaviour Tree values and Save Game defaults by id, which the name rewrite missed", () => {
    const blackboard = { assetGuid: "board", assetName: "Board", isThisAsset: false, content: { keys: [{ name: "Mode", type: { kind: "enumRef", guid: "mode" }, defaultValue: "B" }] } };
    const scene = {
      actors: [{ id: "a", classId: "Racer", properties: {}, variables: { "v-mode": "B" }, components: [] }],
      timelineClips: [{
        id: "clip", name: "Clip",
        objects: [{ id: "o", actorId: "a", tracks: [{ id: "t", target: { kind: "variable", property: "v-mode" }, valueType: "enum", keys: [{ id: "k1", Time: 0, Value: "B" }, { id: "k2", Time: 1, Value: "C" }] }] }],
        eventTracks: [{ id: "ev", name: "On Shift", inputs: [{ name: "To", typeId: "enum", typeClassId: "mode", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "B" } }] }],
      }],
    };
    const tree = { blackboardGuid: "board", nodes: [{ id: "set", classId: "bt.task.setBlackboard", properties: { key: "Mode", value: "B" }, decorators: [], services: [] }] };
    const saveGame = { id: "progress", schemaVersion: 1, fields: [{ id: "f", name: "Pace", type: "enum", enumId: "mode", defaultValue: "B" }] };
    const racer = (classId: string) => classId === "Racer" ? [{ id: "v-mode", name: "Mode", typeId: "enum", typeClassId: "mode" }] : undefined;
    // A Timeline Clip asset keys its Racer proxy's Mode.
    const cutscene = { id: "cut", name: "Cut", proxies: [{ id: "p", name: "Racer", represents: "actor", classId: "Racer",
      tracks: [{ id: "t", target: { kind: "variable", property: "v-mode" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "B" }] }] }], eventTracks: [] };
    const results = rewriteTypeMemberValues({ target: B, replacement: "A" },
      [doc("Level", scene), doc("Brain", tree), doc("Progress", saveGame), blackboard, doc("Cutscene", cutscene)], { ...options, classVariables: racer });
    const by = Object.fromEntries(results.map((entry) => [entry.assetName, entry.content]));
    const level = by.Level as typeof scene;
    expect(level.actors[0]).toMatchObject({ variables: { "v-mode": "A" } });
    expect(level.timelineClips[0]!.objects[0]!.tracks[0]!.keys.map((key) => key.Value)).toEqual(["A", "C"]);
    expect(level.timelineClips[0]!.eventTracks[0]!.keys[0]!.values).toEqual({ To: "A" });
    expect((by.Brain as typeof tree).nodes[0]!.properties).toEqual({ key: "Mode", value: "A" });
    expect((by.Progress as typeof saveGame).fields[0]!.defaultValue).toBe("A");
    expect((by.Board as typeof blackboard.content).keys[0]!.defaultValue).toBe("A");
    expect((by.Cutscene as typeof cutscene).proxies[0]!.tracks[0]!.keys[0]!.Value).toBe("A");
  });

  it("counts exactly what countMemberReferences counts", () => {
    const content = variable({ typeId: "struct", typeClassId: "kit", defaultValue: { Main: { Mode: "B" }, Modes: ["B", "B"] } });
    expect(rewrite(content)[0]?.count).toBe(countMemberReferences([B], [doc("User", content)], options).total);
  });
});

describe("rewriteTypeMemberValues for a Structure field", () => {
  /** Stats (Speed `f-speed`, Power `f-power`) loses Speed; Kit holds Stats; values are keyed by field id. */
  const fields: Record<string, MemberReferenceSlot[]> = {
    stats: [{ id: "f-speed", name: "Speed", typeId: "float" }, { id: "f-power", name: "Power", typeId: "int" }],
    kit: [{ id: "f-main", name: "Main", typeId: "struct", typeClassId: "stats" }],
    entry: [{ id: "d-stats", name: "Stats", typeId: "struct", typeClassId: "stats" }],
  };
  const options = {
    structFields: (guid: string) => fields[guid],
    classVariables: (classId: string) => classId === "Hero" ? [{ id: "v-kit", name: "Kit", typeId: "struct", typeClassId: "kit" }] : undefined,
  };
  const SPEED = { kind: "structField", structGuid: "stats", fieldId: "f-speed" } as const;

  it("delete a field: stored values lose it by id, at any depth and in every kind of document, and Make loses its typed value", () => {
    const content = {
      members: [{ id: "v", kind: "variable", name: "V", typeId: "struct", typeClassId: "kit", defaultValue: { "f-main": { "f-speed": 2, "f-power": 3 } } }],
      nodes: [
        node("make", "struct.make", { structGuid: "stats", "default:f-speed": 4, "default:f-power": 5 }),
        node("pin", "flow.custom", { __pins: [{ id: "s", direction: "in", type: { kind: "structRef", guid: "stats" } }], "default:s": { "f-speed": 1 } }),
      ],
      edges: [],
      actors: [{ id: "a", classId: "Hero", properties: {}, variables: { "v-kit": { "f-main": { "f-speed": 6 } } }, components: [] }],
      kind: "dataTree",
      entries: [{ id: "row", parentId: null, definitionGuid: "entry", values: { "d-stats": { "f-speed": 7, "f-power": 8 } } }],
    };
    const before = structuredClone(content);
    const [result] = rewriteTypeMemberValues({ target: SPEED }, [doc("User", content)], { ...options, structFields: (guid) => fields[guid] });
    expect(content).toEqual(before);
    expect(result?.count).toBe(5);
    expect(result?.content).toEqual({
      ...before,
      members: [{ ...before.members[0], defaultValue: { "f-main": { "f-power": 3 } } }],
      nodes: [
        node("make", "struct.make", { structGuid: "stats", "default:f-power": 5 }),
        node("pin", "flow.custom", { __pins: [{ id: "s", direction: "in", type: { kind: "structRef", guid: "stats" } }], "default:s": {} }),
      ],
      actors: [{ ...before.actors[0], variables: { "v-kit": { "f-main": {} } } }],
      entries: [{ ...before.entries[0], values: { "d-stats": { "f-power": 8 } } }],
    });
    expect(countMemberReferences([SPEED], [doc("User", content)], options).total).toBe(5);
  });

  it("delete a field: Make, Break and Set Members nodes of the Structure lose the wires on its pin", () => {
    const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id, source, sourceHandle, target, targetHandle });
    const nodes = [
      node("make", "struct.make", { structGuid: "stats" }), node("break", "struct.break", { structGuid: "stats" }),
      node("set", "struct.setMembers", { structGuid: "stats" }), node("other", "struct.make", { structGuid: "kit" }), node("log", "debug.log", {}),
    ];
    const kept = [wire("power", "break", "f-power", "make", "f-power"), wire("other", "log", "out", "other", "f-speed")];
    const content = { nodes, edges: [
      wire("in", "log", "out", "make", "f-speed"), wire("out", "break", "f-speed", "log", "message"), wire("member", "log", "out", "set", "f-speed"), ...kept,
    ] };
    const [result] = rewriteTypeMemberValues({ target: SPEED }, [doc("User", content)], options);
    expect(result).toMatchObject({ content: { nodes, edges: kept }, count: 3 });
  });

  it("rename a field: nothing to rewrite, since values hold its id", () => {
    const content = { members: [{ id: "v", kind: "variable", name: "V", typeId: "struct", typeClassId: "stats", defaultValue: { "f-power": 3 } }], nodes: [], edges: [] };
    expect(rewriteTypeMemberValues({ target: SPEED }, [doc("User", content)], options)).toEqual([]);
  });
});
