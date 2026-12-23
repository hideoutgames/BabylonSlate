import { describe, expect, it } from "vitest";
import type { GraphClassMember, GraphClassMemberPin, SerializedComponent, SerializedGraph } from "@haptic/core";
import {
  copyClassMembers,
  pasteClassMembers,
  skippedMembersNotice,
  type ClassMemberClipboard,
  type ClassMemberCopyRow,
} from "./class-member-clipboard";

type Node = SerializedGraph["nodes"][number];

const FUNCTION_PINS: GraphClassMemberPin[] = [
  { name: "exec", typeId: "exec", direction: "in" },
  { name: "then", typeId: "exec", direction: "out" },
  { name: "Amount", typeId: "float", direction: "in" },
];
const EVENT_PINS: GraphClassMemberPin[] = [{ name: "Amount", typeId: "float", direction: "out" }];

function sequence(prefix: string): () => string {
  let count = 0;
  return () => `${prefix}${++count}`;
}

function node(id: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0): Node {
  return { id, type, position: { x, y }, data };
}

function variableNode(
  id: string,
  type: "variables.get" | "variables.set",
  variable: GraphClassMember,
  extra: Record<string, unknown> = {},
): Node {
  return node(id, type, {
    title: `${type === "variables.set" ? "Set" : "Get"} ${variable.name}`,
    variableName: variable.name,
    variableId: variable.id,
    typeId: variable.typeId,
    scope: variable.functionId ? "local" : "member",
    implicitSelf: true,
    classId: "Hero",
    ...(variable.functionId ? { functionId: variable.functionId } : {}),
    ...extra,
  });
}

const HEALTH: GraphClassMember = {
  id: "var-health",
  kind: "variable",
  name: "Health",
  typeId: "float",
  defaultValue: 100,
  category: "Stats|Core",
};
const MANA: GraphClassMember = { id: "var-mana", kind: "variable", name: "Mana", typeId: "int", defaultValue: 5 };
const CUE: GraphClassMember = {
  id: "var-cue",
  kind: "variable",
  name: "Cue",
  typeId: "asset",
  typeClassId: "Audio",
  loading: "soft",
  defaultValue: "audio-1",
};
const SCORES: GraphClassMember = {
  id: "var-scores",
  kind: "variable",
  name: "Scores",
  typeId: "int",
  container: "map",
  keyTypeId: "string",
  defaultValue: [{ key: "a", value: 1 }],
};
const TEMP: GraphClassMember = {
  id: "var-temp",
  kind: "variable",
  name: "Temp",
  typeId: "float",
  functionId: "fn-heal",
  defaultValue: 2,
};
const HEAL: GraphClassMember = {
  id: "fn-heal",
  kind: "function",
  name: "Heal",
  pins: FUNCTION_PINS,
  category: "Combat",
  overridable: true,
  implementsInterface: { assetGuid: "iface-1", methodId: "Heal" },
  overrides: { classId: "Base", memberId: "base-heal" },
};
const HELPER: GraphClassMember = { id: "fn-helper", kind: "function", name: "Helper", pins: FUNCTION_PINS };
const ON_HEALED_NODE = node(
  "evt-healed",
  "flow.event.custom",
  { title: "Event On Healed", name: "On Healed", pins: EVENT_PINS, __nodeType: "flow.event.custom" },
  80,
  200,
);
const BEGIN_PLAY_NODE = node(
  "evt-begin",
  "flow.event.beginPlay",
  { title: "Event Begin Play", __nodeType: "flow.event.beginPlay" },
  80,
  80,
);

const MESH: SerializedComponent = {
  id: "prefab-mesh",
  classId: "MeshComponent",
  properties: { shape: "box", castShadows: true },
  parentId: null,
  transform: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
};

function healBody(): { nodes: Node[]; edges: SerializedGraph["edges"] } {
  return {
    nodes: [
      node("fn-heal-input", "flow.function.input", { pins: FUNCTION_PINS, __protected: true }, 80, 120),
      node("fn-heal-output", "flow.function.output", { pins: FUNCTION_PINS, __protected: true }, 600, 120),
      variableNode("get-health", "variables.get", HEALTH),
      variableNode("set-mana", "variables.set", MANA),
      variableNode("get-temp", "variables.get", TEMP),
      node("call-helper", "functions.call", {
        title: "Helper",
        memberId: "fn-helper",
        functionName: "Helper",
        classId: "Hero",
        implicitSelf: true,
        pins: FUNCTION_PINS,
      }),
      node("call-self", "functions.call", {
        title: "Heal",
        memberId: "fn-heal",
        functionName: "Heal",
        classId: "Hero",
        implicitSelf: true,
        pins: FUNCTION_PINS,
      }),
      node("call-event", "flow.event.call", {
        title: "Call On Healed",
        memberId: "evt-healed",
        name: "On Healed",
        classId: "Hero",
        implicitSelf: true,
        pins: EVENT_PINS,
      }),
    ],
    edges: [
      { id: "e1", source: "fn-heal-input", target: "set-mana", sourceHandle: "exec", targetHandle: "execIn" },
      { id: "e2", source: "get-health", target: "set-mana", sourceHandle: "value", targetHandle: "value" },
      { id: "e3", source: "set-mana", target: "fn-heal-output", sourceHandle: "execOut", targetHandle: "then" },
    ],
  };
}

/** The source Class: variables, a function with a local and a body, an event and Begin Play. */
function heroGraph(): SerializedGraph {
  return structuredClone<SerializedGraph>({
    nodes: [BEGIN_PLAY_NODE, ON_HEALED_NODE],
    edges: [],
    members: [
      HEALTH,
      MANA,
      CUE,
      SCORES,
      HEAL,
      TEMP,
      HELPER,
      { id: "evt-healed", kind: "event", name: "On Healed", pins: EVENT_PINS },
    ],
    functionGraphs: {
      "fn-heal": healBody(),
      "fn-helper": { nodes: [], edges: [] },
    },
  });
}

function row(
  graph: SerializedGraph,
  kind: ClassMemberCopyRow["kind"],
  name: string,
): ClassMemberCopyRow {
  const member = graph.members?.find((entry) => entry.kind === kind && entry.name === name);
  if (member) return { id: member.id, kind, name };
  const eventNode = graph.nodes.find((entry) => entry.data.name === name || entry.data.title === name);
  return { id: eventNode!.id, kind, name };
}

function copy(rows: ClassMemberCopyRow[], graph = heroGraph(), classId = "Hero"): ClassMemberClipboard {
  const clip = copyClassMembers(rows, { graph, classId });
  expect(clip).not.toBeNull();
  return clip!;
}

const emptyTarget = (members: GraphClassMember[] = [], nodes: Node[] = []): SerializedGraph => ({
  nodes,
  edges: [],
  members,
});

function namesOf(graph: SerializedGraph, kind: GraphClassMember["kind"]): string[] {
  return (graph.members ?? []).filter((member) => member.kind === kind).map((member) => member.name);
}

function taken(graph: SerializedGraph) {
  return {
    variable: namesOf(graph, "variable"),
    function: namesOf(graph, "function"),
  };
}

function paste(
  clipboard: ClassMemberClipboard,
  graph: SerializedGraph,
  options: Partial<Parameters<typeof pasteClassMembers>[0]> = {},
) {
  return pasteClassMembers({
    graph,
    clipboard,
    classId: "Enemy",
    takenNames: taken(graph),
    idFactory: sequence("new-"),
    ...options,
  });
}

describe("copyClassMembers", () => {
  it("snapshots full variable definitions, a function with its locals and graph, and an event node", () => {
    const hero = heroGraph();
    const clip = copy(
      [
        row(hero, "variable", "Health"),
        row(hero, "variable", "Cue"),
        row(hero, "variable", "Scores"),
        row(hero, "function", "Heal"),
        { id: "evt-healed", kind: "event", name: "On Healed" },
        { id: "evt-begin", kind: "event", name: "Event Begin Play" },
      ],
      hero,
    );

    expect(clip.variables.map((entry) => entry.member)).toEqual([HEALTH, CUE, SCORES]);
    expect(clip.functions).toHaveLength(1);
    expect(clip.functions[0]!.member).toEqual(HEAL);
    expect(clip.functions[0]!.locals).toEqual([TEMP]);
    expect(clip.functions[0]!.nodes.map((entry) => entry.id)).toEqual(
      healBody().nodes.map((entry) => entry.id),
    );
    expect(clip.functions[0]!.edges).toHaveLength(3);
    expect(clip.events.map((entry) => [entry.node.id, entry.bound])).toEqual([
      ["evt-healed", false],
      ["evt-begin", false],
    ]);
  });

  it("is a snapshot: editing the source Class afterwards does not change it", () => {
    const hero = heroGraph();
    const clip = copy([row(hero, "variable", "Health"), row(hero, "function", "Heal")], hero);
    hero.members![0]!.name = "Renamed";
    hero.functionGraphs!["fn-heal"]!.nodes.length = 0;
    expect(clip.variables[0]!.member.name).toBe("Health");
    expect(clip.functions[0]!.nodes).toHaveLength(8);
  });

  it.each([
    ["a Script Interface", { id: "if-1", kind: "interface", name: "Damageable" } as ClassMemberCopyRow],
    ["a member that no longer exists", { id: "gone", kind: "variable", name: "Gone" } as ClassMemberCopyRow],
    ["a local variable that no longer exists", { id: "gone", kind: "variable", name: "Gone", functionId: "fn-heal" } as ClassMemberCopyRow],
    ["a component that no longer exists", { id: "component:gone", kind: "variable", name: "Mesh", componentId: "gone" } as ClassMemberCopyRow],
  ])("offers no snapshot for a selection that includes %s", (_name, bad) => {
    const hero = heroGraph();
    expect(copyClassMembers([row(hero, "variable", "Health"), bad], { graph: hero, classId: "Hero" })).toBeNull();
    expect(copyClassMembers([], { graph: hero, classId: "Hero" })).toBeNull();
  });

  it("copies a local variable alone or among other members, and a component variable with its component", () => {
    const hero = heroGraph();
    hero.components = [MESH, { ...MESH, id: "prefab-component-2", name: "Arm", parentId: "prefab-mesh" }];
    const local: ClassMemberCopyRow = { id: "var-temp", kind: "variable", name: "Temp", functionId: "fn-heal" };
    expect(copy([local], hero).variables).toEqual([{ member: TEMP, sourceClassId: "Hero" }]);

    const clip = copy(
      [row(hero, "variable", "Health"), local, { id: "component:prefab-component-2", kind: "variable", name: "Arm", componentId: "prefab-component-2" }],
      hero,
    );
    expect(clip.variables.map((entry) => entry.member.name)).toEqual(["Health", "Temp", "Arm"]);
    expect(clip.variables[2]).toMatchObject({
      member: { id: "component:prefab-component-2", typeId: "object", typeClassId: "MeshComponent", componentId: "prefab-component-2" },
      component: hero.components![1],
    });
  });

  it("reads an inherited component from the parent, unless the Class overrides it", () => {
    const parent: SerializedGraph = { nodes: [], edges: [], components: [MESH] };
    const row: ClassMemberCopyRow = {
      id: "component:prefab-mesh",
      kind: "variable",
      name: "Mesh",
      componentId: "prefab-mesh",
      inheritedFrom: "Base",
    };
    const inherited = copyClassMembers([row], { graph: emptyTarget(), classId: "Child", parentGraphs: { Base: parent } });
    expect(inherited?.variables[0]?.component).toEqual(MESH);
    const overridden = copyClassMembers([row], {
      graph: { ...emptyTarget(), components: [{ ...MESH, properties: { shape: "sphere" } }] },
      classId: "Child",
      parentGraphs: { Base: parent },
    });
    expect(overridden?.variables[0]?.component?.properties).toEqual({ shape: "sphere" });
  });

  it("reads a row inherited from a parent Class out of the parent's graph by name", () => {
    const parent: SerializedGraph = { nodes: [], edges: [], members: [{ ...HEALTH, id: "parent-health" }] };
    const clip = copyClassMembers(
      [{ id: "native:variable:Base:Health", kind: "variable", name: "Health", inheritedFrom: "Base" }],
      { graph: emptyTarget(), classId: "Child", parentGraphs: { Base: parent } },
    );
    expect(clip?.variables).toEqual([{ member: { ...HEALTH, id: "parent-health" }, sourceClassId: "Base" }]);
    expect(
      copyClassMembers(
        [{ id: "native:variable:Base:Health", kind: "variable", name: "Health", inheritedFrom: "Base" }],
        { graph: emptyTarget(), classId: "Child", parentGraphs: {} },
      ),
    ).toBeNull();
  });
});

describe("pasteClassMembers variables", () => {
  it("pastes duplicates with their category, default, type and flags, and a name free in the target", () => {
    const hero = heroGraph();
    const clip = copy(
      [row(hero, "variable", "Health"), row(hero, "variable", "Cue"), row(hero, "variable", "Scores")],
      hero,
    );
    const target = emptyTarget([{ id: "t-health", kind: "variable", name: "Health", typeId: "float" }]);
    const result = paste(clip, target);

    const added = result.graph.members!.slice(1);
    expect(added).toEqual([
      { ...HEALTH, id: "new-1", name: "Health_1" },
      { ...CUE, id: "new-2" },
      { ...SCORES, id: "new-3" },
    ]);
    expect(result.pasted).toEqual([
      { kind: "variable", id: "new-1", name: "Health_1" },
      { kind: "variable", id: "new-2", name: "Cue" },
      { kind: "variable", id: "new-3", name: "Scores" },
    ]);
    expect(result.skipped).toEqual([]);
    // The source is never moved.
    expect(hero.members).toEqual(heroGraph().members);
  });

  it("numbers repeated pastes into the same Class by the repo's duplicate naming", () => {
    const hero = heroGraph();
    const clip = copy([row(hero, "variable", "Health")], hero);
    const first = paste(clip, hero, { classId: "Hero" });
    const second = paste(clip, first.graph, { classId: "Hero", idFactory: sequence("again-") });
    expect(namesOf(second.graph, "variable")).toEqual(["Health", "Mana", "Cue", "Scores", "Temp", "Health_1", "Health_2"]);
    // Copying a copy continues the sequence instead of nesting suffixes.
    const copied = copy(
      [{ id: "new-1", kind: "variable", name: "Health_1" }],
      first.graph,
      "Hero",
    );
    expect(namesOf(paste(copied, second.graph, { classId: "Hero", idFactory: sequence("third-") }).graph, "variable").at(-1)).toBe("Health_3");
  });

  it("keeps a free name unchanged", () => {
    const clip = copy([row(heroGraph(), "variable", "Mana")]);
    expect(paste(clip, emptyTarget()).pasted).toEqual([{ kind: "variable", id: "new-1", name: "Mana" }]);
  });

  it("is not changed by editing the pasted copy, and a paste does not consume the clipboard", () => {
    const clip = copy([row(heroGraph(), "variable", "Health")]);
    const result = paste(clip, emptyTarget());
    result.graph.members![0]!.name = "Edited";
    expect(clip.variables[0]!.member.name).toBe("Health");
  });

  it("leaves variables out of a Class that cannot have them", () => {
    const hero = heroGraph();
    const clip = copy([row(hero, "variable", "Health"), row(hero, "function", "Helper")], hero);
    const result = paste(clip, emptyTarget(), { eventOptions: { parentClass: "FunctionLibrary" } });
    expect(result.skipped).toEqual([{ kind: "variable", name: "Health", reason: "kind" }]);
    expect(result.pasted.map((entry) => entry.name)).toEqual(["Helper"]);
    expect(skippedMembersNotice(result.skipped)).toBe("Health can't be added to this Class.");
  });

  describe("local variables", () => {
    const TEMP_ROW: ClassMemberCopyRow = { id: "var-temp", kind: "variable", name: "Temp", functionId: "fn-heal" };
    const target = () => emptyTarget([{ id: "t-fn", kind: "function", name: "Tick Rate", pins: FUNCTION_PINS }]);

    it("go into the target function, with a name free among the Class's variables", () => {
      const clip = copy([TEMP_ROW]);
      const graph = emptyTarget([
        { id: "t-fn", kind: "function", name: "Tick Rate", pins: FUNCTION_PINS },
        { id: "t-temp", kind: "variable", name: "Temp", typeId: "float" },
      ]);
      const result = paste(clip, graph, { targetFunctionId: "t-fn" });
      expect(result.graph.members!.at(-1)).toEqual({ ...TEMP, id: "new-1", name: "Temp_1", functionId: "t-fn" });
      expect(result.pasted).toEqual([{ kind: "variable", id: "new-1", name: "Temp_1", functionId: "t-fn" }]);
      expect(result.skipped).toEqual([]);
    });

    it("are left out, and named, when no function of the target is chosen", () => {
      const clip = copy([row(heroGraph(), "variable", "Health"), TEMP_ROW]);
      for (const targetFunctionId of [undefined, null, "missing", "t-health"]) {
        const graph = emptyTarget([{ id: "t-health", kind: "variable", name: "Mana", typeId: "int" }]);
        const result = paste(clip, graph, { targetFunctionId });
        expect(result.pasted.map((entry) => entry.name)).toEqual(["Health"]);
        expect(result.skipped).toEqual([{ kind: "variable", name: "Temp", reason: "function" }]);
        expect(skippedMembersNotice(result.skipped)).toBe("Temp needs a function. Select or open one first.");
      }
    });

    it("go into a Function Library function, which has no other variables", () => {
      const clip = copy([row(heroGraph(), "variable", "Health"), TEMP_ROW]);
      const result = paste(clip, target(), {
        targetFunctionId: "t-fn",
        eventOptions: { parentClass: "FunctionLibrary" },
      });
      expect(result.pasted.map((entry) => entry.name)).toEqual(["Temp"]);
      expect(result.skipped).toEqual([{ kind: "variable", name: "Health", reason: "kind" }]);
    });
  });

  describe("component variables", () => {
    const ARM: SerializedComponent = {
      id: "prefab-component-2",
      classId: "MeshComponent",
      name: "Arm",
      category: "Limbs",
      properties: { shape: "box", targetComponentId: "prefab-mesh" },
      parentId: "prefab-mesh",
    };
    const componentRow = (component: SerializedComponent): ClassMemberCopyRow => ({
      id: `component:${component.id}`,
      kind: "variable",
      name: component.name ?? "Mesh",
      componentId: component.id,
    });
    const source = (): SerializedGraph => ({ ...heroGraph(), components: [structuredClone(MESH), structuredClone(ARM)] });
    const targetWith = (components?: SerializedComponent[], members: GraphClassMember[] = []): SerializedGraph => ({
      ...emptyTarget(members),
      ...(components ? { components } : {}),
    });

    it("keep the component's Class variable values and Material Instance", () => {
      const values = {
        variables: { "member-max": 250 },
        materialInstance: { materialGuid: "surface", parameters: { Gain: { kind: "float" as const, value: 0.4 } } },
      };
      const clip = copy([componentRow(MESH)], { ...source(), components: [{ ...structuredClone(MESH), ...values }] });
      expect(paste(clip, targetWith([])).graph.components![0]).toMatchObject(values);
    });

    it("add a copy of the component to the Class, with its type and settings, and a name free in the Class", () => {
      const clip = copy([componentRow(MESH)], source());
      const target = targetWith([{ id: "prefab-mesh", classId: "MeshComponent", properties: {} }]);
      const result = paste(clip, target, { takenNames: { variable: ["Mesh"], function: [] } });

      expect(result.graph.components).toEqual([
        target.components![0],
        {
          id: "new-1",
          classId: "MeshComponent",
          name: "Mesh_1",
          properties: MESH.properties,
          parentId: null,
          transform: MESH.transform,
        },
      ]);
      expect(result.pasted).toEqual([
        { kind: "variable", id: "component:new-1", name: "Mesh_1", componentId: "new-1" },
      ]);
      // No variable row is stored: the component is the variable.
      expect(result.graph.members).toEqual([]);
      expect(source().components![0]).toEqual(MESH);
    });

    it("keep a free name as the component's default label, and number repeated pastes", () => {
      const clip = copy([componentRow(MESH)], source());
      const first = paste(clip, targetWith([]));
      expect(first.graph.components).toEqual([expect.not.objectContaining({ name: expect.anything() })]);
      expect(first.pasted[0]!.name).toBe("Mesh");
      const second = paste(clip, first.graph, { takenNames: { variable: ["Mesh", "Mesh_1"], function: [] }, idFactory: sequence("again-") });
      expect(second.pasted[0]!.name).toBe("Mesh_2");
      expect(second.graph.components!.map((component) => component.id)).toEqual(["new-1", "again-1"]);
    });

    it("attach to the Class root, and to the copy of their parent when it was pasted too", () => {
      const both = paste(copy([componentRow(MESH), componentRow(ARM)], source()), targetWith([]));
      const [mesh, arm] = both.graph.components!;
      expect(mesh!.parentId).toBeNull();
      expect(arm).toMatchObject({ name: "Arm", category: "Limbs", parentId: mesh!.id });
      // A reference to a sibling follows the copy of that sibling.
      expect(arm!.properties).toEqual({ shape: "box", targetComponentId: mesh!.id });

      const alone = paste(copy([componentRow(ARM)], source()), targetWith([]));
      expect(alone.graph.components![0]).toMatchObject({ parentId: null, properties: { targetComponentId: "prefab-mesh" } });
    });

    it("add no box to a Class that never authored components", () => {
      const clip = copy([componentRow(ARM)], source());
      const fresh = paste(clip, targetWith());
      expect(fresh.graph.components!.map((component) => component.id)).toEqual(["new-1"]);
      expect(fresh.pasted[0]!.componentId).toBe("new-1");
    });

    it("are left out of a Class that cannot have that component", () => {
      const mask: SerializedComponent = { id: "prefab-mask", classId: "2DMaskComponent", properties: {}, parentId: null };
      const land: SerializedComponent = { id: "prefab-land", classId: "LandscapeComponent", properties: {}, parentId: null };
      const hero = { ...source(), components: [land, mask] };
      const clip = copy([componentRow({ ...land, name: "Land" }), componentRow({ ...mask, name: "Mask" })], hero);
      const actor = paste(clip, targetWith([]));
      expect(actor.skipped).toEqual([{ kind: "variable", name: "Mask", reason: "kind" }]);
      expect(actor.graph.components!.map((component) => component.classId)).toEqual(["LandscapeComponent"]);
      const layer = paste(clip, targetWith([]), { eventOptions: { parentClass: "SceneLayerActor" } });
      expect(layer.skipped).toEqual([{ kind: "variable", name: "Land", reason: "kind" }]);
      expect(layer.graph.components!.map((component) => component.classId)).toEqual(["2DMaskComponent"]);
      const library = paste(clip, targetWith([]), { eventOptions: { parentClass: "FunctionLibrary" } });
      expect(library.pasted).toEqual([]);
      expect(library.skipped).toHaveLength(2);
    });

    it("rebind the component Get nodes of a pasted function to the copy", () => {
      const hero = source();
      const getMesh = node("get-mesh", "variables.get", {
        title: "Get Mesh",
        variableName: "Mesh",
        variableId: "component:prefab-mesh",
        componentId: "prefab-mesh",
        typeId: "object",
        typeClassId: "MeshComponent",
        scope: "member",
        classId: "Hero",
      });
      const other = { ...getMesh, id: "get-other", data: { ...getMesh.data, componentId: "other", variableId: "component:other" } };
      hero.functionGraphs!["fn-helper"] = { nodes: [getMesh, other], edges: [] };
      const clip = copy([componentRow(MESH), row(hero, "function", "Helper")], hero);
      const result = paste(clip, targetWith([]), { takenNames: { variable: ["Mesh"], function: [] } });
      const component = result.graph.components![0]!;
      const helper = result.pasted.find((entry) => entry.kind === "function")!;
      const [rebound, untouched] = result.graph.functionGraphs![helper.id]!.nodes;
      expect(rebound!.data).toMatchObject({
        componentId: component.id,
        variableId: `component:${component.id}`,
        variableName: "Mesh_1",
        title: "Get Mesh_1",
        classId: "Enemy",
      });
      expect(untouched!.data).toMatchObject({ componentId: "other", variableId: "component:other" });
    });

    it("retarget a call to a custom event of a pasted component onto the copy of that event, on the running object", () => {
      const hero = source();
      const get = (id: string) =>
        node(id, "variables.get", {
          title: "Get Mesh",
          variableName: "Mesh",
          variableId: "component:prefab-mesh",
          componentId: "prefab-mesh",
          typeId: "object",
          typeClassId: "MeshComponent",
          scope: "member",
          classId: "Hero",
        });
      const call = (id: string, name: string) =>
        node(id, "flow.event.call", {
          title: `Call ${name}`,
          name,
          classId: "MeshComponent",
          implicitSelf: false,
          pins: EVENT_PINS,
        });
      hero.nodes.push(
        node("evt-opened", "flow.event.custom", {
          title: "Event Opened (Mesh)",
          name: "Opened",
          eventQualifier: "Mesh",
          componentId: "prefab-mesh",
          pins: EVENT_PINS,
        }),
      );
      const wire = (from: string, fromHandle: string, to: string, toHandle: string) => ({
        id: `${from}-${to}`,
        source: from,
        target: to,
        sourceHandle: fromHandle,
        targetHandle: toHandle,
      });
      hero.functionGraphs!["fn-helper"] = {
        nodes: [
          get("get-opened"),
          call("call-opened", "Opened"),
          get("get-shared"),
          call("call-shared-opened", "Opened"),
          call("call-other", "Other"),
          variableNode("get-amount", "variables.get", HEALTH),
        ],
        edges: [
          wire("get-opened", "value", "call-opened", "target"),
          wire("get-amount", "value", "call-opened", "Amount"),
          wire("get-shared", "value", "call-shared-opened", "target"),
          wire("get-shared", "value", "call-other", "target"),
        ],
      };
      const clip = copy(
        [componentRow(MESH), { id: "evt-opened", kind: "event", name: "Opened" }, row(hero, "function", "Helper")],
        hero,
      );
      const target = {
        ...targetWith([]),
        nodes: [node("t-opened", "flow.event.custom", { name: "Opened", pins: EVENT_PINS })],
      };
      const result = paste(clip, target, { takenNames: { variable: ["Mesh"], function: [] } });
      const component = result.graph.components![0]!;
      const helper = result.pasted.find((entry) => entry.kind === "function")!;
      const { nodes, edges } = result.graph.functionGraphs![helper.id]!;

      expect(result.graph.nodes.at(-1)!.data).toMatchObject({ name: "Opened_1" });
      const byTitle = (title: string) => nodes.filter((entry) => entry.data.title === title);
      // The calls now run the copy on the running object, with the same pins and argument wire.
      const [retargeted, retargetedShared] = byTitle("Call Opened_1");
      expect(retargeted!.data).toMatchObject({ name: "Opened_1", implicitSelf: true, classId: "Enemy", pins: EVENT_PINS });
      expect(retargetedShared!.data).toMatchObject({ name: "Opened_1", implicitSelf: true, classId: "Enemy" });
      expect(edges.map((edge) => [edge.sourceHandle, edge.targetHandle])).toEqual([
        ["value", "Amount"],
        ["value", "target"],
      ]);
      // A Get nothing else reads goes; one still read by another call stays, rebound to the copy.
      const gets = nodes.filter((entry) => entry.type === "variables.get" && entry.data.componentId);
      expect(gets).toHaveLength(1);
      expect(gets[0]!.data.componentId).toBe(component.id);
      expect(edges.find((edge) => edge.targetHandle === "target")!.source).toBe(gets[0]!.id);
      // A call to an event that was not pasted stays as it was.
      expect(byTitle("Call Other")[0]!.data).toMatchObject({ name: "Other", implicitSelf: false, classId: "MeshComponent" });
    });

    it("retarget a call wired through Reroute knots, dropping the knots that then feed nothing", () => {
      const hero = source();
      const get = (id: string) =>
        node(id, "variables.get", {
          title: "Get Mesh",
          variableName: "Mesh",
          variableId: "component:prefab-mesh",
          componentId: "prefab-mesh",
          typeId: "object",
          typeClassId: "MeshComponent",
          scope: "member",
          classId: "Hero",
        });
      const call = (id: string, name: string) =>
        node(id, "flow.event.call", { title: `Call ${name}`, name, classId: "MeshComponent", implicitSelf: false, pins: EVENT_PINS });
      const knot = (id: string) => node(id, "flow.reroute", { __reroute: true, title: "Reroute" });
      hero.nodes.push(
        node("evt-opened", "flow.event.custom", {
          title: "Event Opened (Mesh)",
          name: "Opened",
          eventQualifier: "Mesh",
          componentId: "prefab-mesh",
          pins: EVENT_PINS,
        }),
      );
      const wire = (from: string, fromHandle: string, to: string, toHandle: string) => ({
        id: `${from}-${to}`,
        source: from,
        target: to,
        sourceHandle: fromHandle,
        targetHandle: toHandle,
      });
      hero.functionGraphs!["fn-helper"] = {
        nodes: [
          get("get-opened"), knot("knot-a"), knot("knot-b"), call("call-opened", "Opened"),
          get("get-shared"), knot("knot-shared"), call("call-shared-opened", "Opened"), call("call-other", "Other"),
        ],
        edges: [
          wire("get-opened", "value", "knot-a", "in"),
          wire("knot-a", "out", "knot-b", "in"),
          wire("knot-b", "out", "call-opened", "target"),
          wire("get-shared", "value", "knot-shared", "in"),
          wire("knot-shared", "out", "call-shared-opened", "target"),
          wire("knot-shared", "out", "call-other", "target"),
        ],
      };
      const clip = copy(
        [componentRow(MESH), { id: "evt-opened", kind: "event", name: "Opened" }, row(hero, "function", "Helper")],
        hero,
      );
      const target = {
        ...targetWith([]),
        nodes: [node("t-opened", "flow.event.custom", { name: "Opened", pins: EVENT_PINS })],
      };
      const result = paste(clip, target, { takenNames: { variable: ["Mesh"], function: [] } });
      const helper = result.pasted.find((entry) => entry.kind === "function")!;
      const { nodes, edges } = result.graph.functionGraphs![helper.id]!;
      const typeOf = (id: string) => nodes.find((entry) => entry.id === id)?.type;

      expect(nodes.filter((entry) => entry.data.title === "Call Opened_1")).toHaveLength(2);
      // The chain to the first call goes whole with its Get; the shared knot still feeds Call Other.
      expect(nodes.filter((entry) => entry.type === "flow.reroute")).toHaveLength(1);
      expect(nodes.filter((entry) => entry.type === "variables.get")).toHaveLength(1);
      expect(edges.map((edge) => [typeOf(edge.source), edge.sourceHandle, typeOf(edge.target), edge.targetHandle])).toEqual([
        ["variables.get", "value", "flow.reroute", "in"],
        ["flow.reroute", "out", "flow.event.call", "target"],
      ]);
      const other = nodes.find((entry) => entry.data.title === "Call Other")!;
      expect(edges.find((edge) => edge.targetHandle === "target")!.target).toBe(other.id);
    });
  });
});

describe("pasteClassMembers functions", () => {
  it("duplicates the function with its signature, category, local variables and wires, and drops its interface and override bindings", () => {
    const hero = heroGraph();
    const clip = copy([row(hero, "function", "Heal")], hero);
    const result = paste(clip, emptyTarget());

    const [fn, local] = result.graph.members!;
    expect(fn).toEqual({
      id: "new-1",
      kind: "function",
      name: "Heal",
      pins: FUNCTION_PINS,
      category: "Combat",
      overridable: true,
    });
    expect(local).toEqual({ ...TEMP, id: "new-2", functionId: "new-1" });
    const slice = result.graph.functionGraphs!["new-1"]!;
    expect(slice.nodes.map((entry) => entry.type)).toEqual(healBody().nodes.map((entry) => entry.type));
    // Fresh ids everywhere, with the Input / Output convention kept.
    expect(slice.nodes.slice(0, 2).map((entry) => entry.id)).toEqual(["new-1-input", "new-1-output"]);
    const sourceIds = new Set(healBody().nodes.map((entry) => entry.id));
    expect(slice.nodes.every((entry) => !sourceIds.has(entry.id))).toBe(true);
    expect(new Set(slice.nodes.map((entry) => entry.id)).size).toBe(slice.nodes.length);
    // Wires follow the nodes they joined.
    const byOldId = new Map(healBody().nodes.map((entry, index) => [entry.id, slice.nodes[index]!.id]));
    expect(slice.edges.map((edge) => [edge.source, edge.target, edge.sourceHandle, edge.targetHandle])).toEqual([
      [byOldId.get("fn-heal-input"), byOldId.get("set-mana"), "exec", "execIn"],
      [byOldId.get("get-health"), byOldId.get("set-mana"), "value", "value"],
      [byOldId.get("set-mana"), byOldId.get("fn-heal-output"), "execOut", "then"],
    ]);
    expect(new Set(slice.edges.map((edge) => edge.id)).size).toBe(3);
    // The original function graph is untouched.
    expect(hero.functionGraphs!["fn-heal"]).toEqual(healBody());
  });

  it("gives a function and its local variable free names in the same Class", () => {
    const hero = heroGraph();
    const clip = copy([row(hero, "function", "Heal")], hero);
    const result = paste(clip, hero, { classId: "Hero" });
    const fn = result.graph.members!.find((member) => member.kind === "function" && member.id === "new-1")!;
    expect(fn.name).toBe("Heal_1");
    const local = result.graph.members!.find((member) => member.functionId === "new-1")!;
    expect(local.name).toBe("Temp_1");
    const getTemp = result.graph.functionGraphs!["new-1"]!.nodes.find((entry) => entry.data.scope === "local")!;
    expect(getTemp.data).toMatchObject({
      variableId: local.id,
      variableName: "Temp_1",
      functionId: "new-1",
      title: "Get Temp_1",
    });
  });

  describe("references inside a pasted body", () => {
    function bodyOf(result: ReturnType<typeof paste>, functionId = "new-1") {
      const nodes = result.graph.functionGraphs![functionId]!.nodes;
      const at = (index: number) => nodes[index]!.data;
      return {
        getHealth: at(2),
        setMana: at(3),
        callHelper: at(5),
        callSelf: at(6),
        callEvent: at(7),
      };
    }

    it("resolve to the copies that came in the same paste, after renames", () => {
      const hero = heroGraph();
      const clip = copy(
        [
          row(hero, "variable", "Health"),
          row(hero, "function", "Heal"),
          row(hero, "function", "Helper"),
          { id: "evt-healed", kind: "event", name: "On Healed" },
        ],
        hero,
      );
      const result = paste(clip, hero, { classId: "Hero" });

      const heal = result.pasted.find((entry) => entry.name === "Heal_1")!;
      const body = bodyOf(result, heal.id);
      expect(body.getHealth).toMatchObject({
        variableId: result.pasted.find((entry) => entry.name === "Health_1")!.id,
        variableName: "Health_1",
        title: "Get Health_1",
        classId: "Hero",
      });
      const idOf = (name: string) => result.pasted.find((entry) => entry.name === name)!.id;
      expect(body.callHelper).toMatchObject({ memberId: idOf("Helper_1"), functionName: "Helper_1", title: "Helper_1", classId: "Hero" });
      expect(body.callSelf).toMatchObject({ memberId: idOf("Heal_1"), functionName: "Heal_1", title: "Heal_1" });
      expect(body.callEvent).toMatchObject({ memberId: idOf("On Healed_1"), name: "On Healed_1", title: "Call On Healed_1" });
      // Mana was not copied, and the same Class still has it with the same type.
      expect(body.setMana).toMatchObject({ variableId: "var-mana", variableName: "Mana", classId: "Hero" });
    });

    it("prefer the pasted copy over a target member of the same name and type", () => {
      const hero = heroGraph();
      const clip = copy([row(hero, "variable", "Health"), row(hero, "function", "Heal")], hero);
      const target = emptyTarget([{ id: "t-health", kind: "variable", name: "Health", typeId: "float" }]);
      const result = paste(clip, target);
      const heal = result.pasted.find((entry) => entry.kind === "function")!;
      expect(bodyOf(result, heal.id).getHealth).toMatchObject({
        variableId: result.pasted.find((entry) => entry.name === "Health_1")!.id,
        variableName: "Health_1",
        classId: "Enemy",
      });
    });

    it("otherwise resolve to the target's member of the same name and type", () => {
      const hero = heroGraph();
      const clip = copy([row(hero, "function", "Heal")], hero);
      const target = emptyTarget(
        [
          { id: "t-health", kind: "variable", name: "Health", typeId: "float" },
          { id: "t-helper", kind: "function", name: "Helper", pins: FUNCTION_PINS },
          { id: "t-healed", kind: "event", name: "On Healed", pins: EVENT_PINS },
        ],
        [node("t-healed", "flow.event.custom", { name: "On Healed", pins: EVENT_PINS })],
      );
      const heal = paste(clip, target, { idFactory: sequence("new-") });
      const body = bodyOf(heal);
      expect(body.getHealth).toMatchObject({ variableId: "t-health", variableName: "Health", classId: "Enemy" });
      // Matched once, now: each stores the target member's id.
      expect(body.callHelper).toMatchObject({ memberId: "t-helper", functionName: "Helper", classId: "Enemy" });
      expect(body.callEvent).toMatchObject({ memberId: "t-healed", name: "On Healed", classId: "Enemy" });
    });

    it("take the values and wires of a Call to that member's pins, whose ids are its own Class's", () => {
      const row = (id: string, name: string, direction: "in" | "out") => ({ id, name, typeId: "float", direction });
      const hero = heroGraph(), body = hero.functionGraphs!["fn-heal"]!;
      body.nodes[5]!.data = { ...body.nodes[5]!.data, pins: [row("h-by", "By", "in"), row("h-left", "Left", "out")], "default:h-by": 5 };
      body.nodes[7]!.data = { ...body.nodes[7]!.data, pins: [row("h-amount", "Amount", "out")] };
      body.edges.push({ id: "e4", source: "call-helper", sourceHandle: "h-left", target: "call-event", targetHandle: "h-amount" });
      const amount = [row("t-amount", "Amount", "out")];
      const result = paste(copy([{ id: "fn-heal", kind: "function", name: "Heal" }], hero), emptyTarget([
        { id: "t-helper", kind: "function", name: "Helper", pins: [row("t-by", "By", "in"), row("t-left", "Left", "out")] },
        { id: "t-healed", kind: "event", name: "On Healed", pins: amount },
      ], [node("t-healed", "flow.event.custom", { name: "On Healed", pins: amount })]));
      const pasted = result.graph.functionGraphs!["new-1"]!;
      expect(bodyOf(result).callHelper).toMatchObject({ memberId: "t-helper", "default:t-by": 5 });
      expect(bodyOf(result).callHelper).not.toHaveProperty("default:h-by");
      expect(pasted.edges.at(-1)).toMatchObject({ source: pasted.nodes[5]!.id, sourceHandle: "t-left", target: pasted.nodes[7]!.id, targetHandle: "t-amount" });
    });

    describe("of Create Event", () => {
      const INPUT: GraphClassMemberPin[] = [{ name: "Amount", typeId: "float", direction: "in" }];
      const createEvent = (id: string, memberKind: string, memberId: string, memberName: string, extra: Record<string, unknown> = {}) =>
        node(id, "flow.delegate.create", { memberKind, memberId, memberName, classId: "Hero", implicitSelf: true, pins: INPUT, ...extra });
      /** Hero, whose Heal also makes delegates of Helper, of the event On Healed and of another object's Helper. */
      const source = () => {
        const hero = heroGraph();
        hero.functionGraphs!["fn-heal"]!.nodes.push(
          createEvent("to-helper", "function", "fn-helper", "Helper"),
          createEvent("to-event", "event", "evt-healed", "On Healed"),
          createEvent("to-other", "function", "fn-helper", "Helper", { implicitSelf: false }),
        );
        return hero;
      };
      const delegatesOf = (result: ReturnType<typeof paste>) => Object.values(result.graph.functionGraphs ?? {})
        .flatMap((slice) => slice.nodes).filter((entry) => entry.type === "flow.delegate.create").slice(-3).map((entry) => entry.data);

      it("follow the function and event pasted with them", () => {
        const hero = source();
        const clip = copy([row(hero, "function", "Heal"), row(hero, "function", "Helper"), { id: "evt-healed", kind: "event", name: "On Healed" }], hero);
        const result = paste(clip, hero, { classId: "Hero" });
        const idOf = (name: string) => result.pasted.find((entry) => entry.name === name)!.id;
        expect(delegatesOf(result)).toEqual([
          expect.objectContaining({ memberId: idOf("Helper_1"), memberName: "Helper_1", classId: "Hero" }),
          expect.objectContaining({ memberId: idOf("On Healed_1"), memberName: "On Healed_1", classId: "Hero" }),
          expect.objectContaining({ memberId: "fn-helper", memberName: "Helper", implicitSelf: false }),
        ]);
      });

      it("else name the target's own of the same name and parameters, with its rows", () => {
        const hero = source();
        const target = emptyTarget([
          { id: "t-helper", kind: "function", name: "Helper", pins: FUNCTION_PINS.map((pin) => ({ ...pin, id: `t-${pin.name}` })) },
          { id: "t-healed", kind: "event", name: "On Healed", pins: EVENT_PINS },
        ], [node("t-healed", "flow.event.custom", { name: "On Healed", pins: EVENT_PINS })]);
        expect(delegatesOf(paste(copy([row(hero, "function", "Heal")], hero), target))).toEqual([
          expect.objectContaining({ memberId: "t-helper", classId: "Enemy", pins: [{ ...INPUT[0], id: "t-Amount" }] }),
          expect.objectContaining({ memberId: "t-healed", classId: "Enemy", pins: INPUT }),
          expect.objectContaining({ memberId: "fn-helper", classId: "Hero" }),
        ]);
      });

      it("stay broken when the target's function returns a value, which cannot be bound", () => {
        const hero = source();
        const target = emptyTarget([
          { id: "t-helper", kind: "function", name: "Helper", pins: [...FUNCTION_PINS, { name: "Left", typeId: "float", direction: "out" }] },
        ]);
        expect(delegatesOf(paste(copy([row(hero, "function", "Heal")], hero), target))[0]).toMatchObject({ memberId: "fn-helper", classId: "Hero" });
      });
    });

    it("resolve to a member the target inherits, under the parent that declares it", () => {
      const hero = heroGraph();
      const clip = copy([row(hero, "function", "Heal")], hero);
      const parent: SerializedGraph = {
        nodes: [],
        edges: [],
        members: [{ id: "base-health", kind: "variable", name: "Health", typeId: "float" }],
      };
      const result = paste(clip, emptyTarget(), { ancestors: [{ classId: "Base", graph: parent }] });
      expect(bodyOf(result).getHealth).toMatchObject({
        variableId: "base-health",
        variableName: "Health",
        classId: "Base",
      });
    });

    it("stay broken, untouched, when the target has no member of that name and type, and nothing is created", () => {
      const hero = heroGraph();
      const clip = copy([row(hero, "function", "Heal")], hero);
      const target = emptyTarget(
        [
          { id: "t-health", kind: "variable", name: "Health", typeId: "int" },
          { id: "t-mana", kind: "variable", name: "Mana", typeId: "int" },
          { id: "t-helper", kind: "function", name: "Helper", pins: [FUNCTION_PINS[0]!, FUNCTION_PINS[1]!] },
        ],
      );
      const result = paste(clip, target);
      const body = bodyOf(result);
      // Wrong type, wrong signature, absent event: the original ids and names stay, so validation flags them.
      expect(body.getHealth).toMatchObject({ variableId: "var-health", variableName: "Health", classId: "Hero" });
      expect(body.callHelper).toMatchObject({ memberId: "fn-helper", functionName: "Helper", classId: "Hero" });
      expect(body.callEvent).toMatchObject({ memberId: "evt-healed", name: "On Healed", classId: "Hero" });
      // Same name and type exists for Mana, so that one resolves.
      expect(body.setMana).toMatchObject({ variableId: "t-mana", classId: "Enemy" });
      expect(namesOf(result.graph, "variable")).toEqual(["Health", "Mana", "Temp"]);
      expect(namesOf(result.graph, "function")).toEqual(["Helper", "Heal"]);
      expect(namesOf(result.graph, "event")).toEqual([]);
    });

    it("leave references that wire in their target object alone", () => {
      const hero = heroGraph();
      hero.functionGraphs!["fn-heal"]!.nodes[2] = variableNode("get-health", "variables.get", HEALTH, {
        implicitSelf: false,
      });
      const clip = copy([row(hero, "function", "Heal")], hero);
      const target = emptyTarget([{ id: "t-health", kind: "variable", name: "Health", typeId: "float" }]);
      expect(bodyOf(paste(clip, target)).getHealth).toMatchObject({ variableId: "var-health", classId: "Hero" });
    });
  });
});

describe("pasteClassMembers events", () => {
  it("pastes a custom event as a duplicate with its signature and a free name, below the existing nodes", () => {
    const hero = heroGraph();
    const clip = copy([{ id: "evt-healed", kind: "event", name: "On Healed" }], hero);
    const target = emptyTarget(
      [{ id: "t-healed", kind: "event", name: "On Healed", pins: [] }],
      [node("t-healed", "flow.event.custom", { name: "On Healed", title: "Event On Healed", pins: [] }, 80, 80)],
    );
    const result = paste(clip, target);

    const added = result.graph.nodes.at(-1)!;
    expect(added).toMatchObject({
      id: "new-1",
      type: "flow.event.custom",
      data: { name: "On Healed_1", title: "Event On Healed_1", pins: EVENT_PINS },
    });
    expect(added.position.x).toBe(80);
    expect(added.position.y).toBeGreaterThan(80 + 120);
    expect(result.graph.members!.at(-1)).toEqual({ id: "new-1", kind: "event", name: "On Healed_1", pins: EVENT_PINS });
    // The next copy is free of both.
    const again = paste(clip, result.graph, { idFactory: sequence("more-") });
    expect(again.graph.nodes.at(-1)!.data.name).toBe("On Healed_2");
  });

  it("treats names that differ only in case, or compile to one identifier, as taken", () => {
    const clip = copy([{ id: "evt-healed", kind: "event", name: "On Healed" }]);
    const target = emptyTarget([], [node("t", "flow.event.custom", { name: "on healed" })]);
    expect(paste(clip, target).graph.nodes.at(-1)!.data.name).toBe("On Healed_1");
    const spaced = emptyTarget([], [node("t", "flow.event.custom", { name: "On_Healed" })]);
    expect(paste(clip, spaced).graph.nodes.at(-1)!.data.name).toBe("On Healed_1");
  });

  it("starts the event graph at the usual corner when it has no nodes", () => {
    const clip = copy([{ id: "evt-healed", kind: "event", name: "On Healed" }]);
    expect(paste(clip, emptyTarget()).graph.nodes[0]!.position).toEqual({ x: 80, y: 80 });
  });

  it("stacks several pasted events without overlapping each other or the graph", () => {
    const clip = copy([
      { id: "evt-healed", kind: "event", name: "On Healed" },
      { id: "evt-begin", kind: "event", name: "Event Begin Play" },
    ]);
    const target = emptyTarget([], [node("existing", "debug.log", {}, 400, 300)]);
    const [first, second] = paste(clip, target).graph.nodes.slice(1);
    expect(first!.position.x).toBe(400);
    expect(first!.position.y).toBeGreaterThan(300);
    expect(second!.position.x).toBe(400);
    expect(second!.position.y).toBeGreaterThan(first!.position.y + 100);
  });

  it("pastes a native event as that event when the target does not have it", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    const result = paste(clip, emptyTarget());
    expect(result.graph.nodes).toEqual([
      {
        id: "new-1",
        type: "flow.event.beginPlay",
        position: { x: 80, y: 80 },
        data: { title: "Event Begin Play", __nodeType: "flow.event.beginPlay" },
      },
    ]);
    expect(result.graph.members ?? []).toEqual([]);
    expect(result.pasted).toEqual([{ kind: "event", id: "new-1", name: "Event Begin Play" }]);
  });

  it("pastes a native event the target already has as a custom event named like a duplicate of it", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    const target = emptyTarget([], [node("t-begin", "flow.event.beginPlay", { title: "Event Begin Play" })]);
    const first = paste(clip, target);
    expect(first.graph.nodes.at(-1)).toMatchObject({
      type: "flow.event.custom",
      data: { name: "Begin Play_1", title: "Event Begin Play_1", pins: [] },
    });
    expect(first.graph.members).toEqual([{ id: "new-1", kind: "event", name: "Begin Play_1", pins: [] }]);
    expect(first.pasted).toEqual([{ kind: "event", id: "new-1", name: "Begin Play_1" }]);
    const second = paste(clip, first.graph, { idFactory: sequence("more-") });
    expect(second.graph.nodes.at(-1)!.data.name).toBe("Begin Play_2");
    // The authored native event is still the only one of its kind.
    expect(second.graph.nodes.filter((entry) => entry.type === "flow.event.beginPlay")).toHaveLength(1);
  });

  it("pastes a native event a parent Class authors as that event, wired to Call Parent like one added by hand", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    const parent: SerializedGraph = { nodes: [node("p-begin", "flow.event.beginPlay", {})], edges: [] };
    const result = paste(clip, emptyTarget(), {
      ancestors: [{ classId: "Base", graph: parent }],
      eventOptions: { parentClass: "Base", parentOf: (id) => (id === "Base" ? "Actor" : null) },
    });
    expect(result.graph.nodes.map((entry) => entry.type)).toEqual(["flow.event.beginPlay", "flow.event.callParent"]);
    expect(result.graph.nodes[1]!.data).toMatchObject({ eventType: "flow.event.beginPlay" });
    expect(result.graph.nodes[1]!.data).not.toHaveProperty("parentClassId");
    expect(result.graph.edges).toEqual([
      expect.objectContaining({
        source: "new-1",
        target: result.graph.nodes[1]!.id,
        sourceHandle: "execOut",
        targetHandle: "execIn",
      }),
    ]);
    expect(result.pasted).toEqual([{ kind: "event", id: "new-1", name: "Event Begin Play" }]);
  });

  it("adds no Call Parent when the Class has no parent to call", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    expect(paste(clip, emptyTarget()).graph.nodes.map((entry) => entry.type)).toEqual(["flow.event.beginPlay"]);
  });

  it("pastes a native event into an engine class's child alone, and never auto-disabled", () => {
    const source: SerializedGraph = {
      nodes: [node("evt-begin", "flow.event.beginPlay", { title: "Event Begin Play", autoDisabled: true })],
      edges: [],
    };
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }], source);
    const result = paste(clip, emptyTarget(), { eventOptions: { parentClass: "Actor" } });
    expect(result.graph.nodes.map((entry) => entry.type)).toEqual(["flow.event.beginPlay"]);
    expect(result.graph.edges).toEqual([]);
    expect(result.graph.nodes[0]!.data).not.toHaveProperty("autoDisabled");
  });

  it("pastes two copies of one native event as the event and then a numbered custom event", () => {
    const hero = heroGraph();
    const clip = copy(
      [
        { id: "evt-begin", kind: "event", name: "Event Begin Play" },
        { id: "evt-begin", kind: "event", name: "Event Begin Play" },
      ],
      hero,
    );
    const result = paste(clip, emptyTarget());
    expect(result.graph.nodes.map((entry) => [entry.type, entry.data.name])).toEqual([
      ["flow.event.beginPlay", undefined],
      ["flow.event.custom", "Begin Play_1"],
    ]);
  });

  it("pastes a native event the target's Class cannot have as a numbered custom event, with nothing left out", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    const result = paste(clip, emptyTarget(), { eventOptions: { parentClass: "GameInstance" } });
    expect(result.graph.nodes).toHaveLength(1);
    expect(result.graph.nodes[0]).toMatchObject({ type: "flow.event.custom", data: { name: "Begin Play_1" } });
    expect(result.skipped).toEqual([]);
  });

  it("gives a native event turned custom the native event's data outputs as parameters, in order and typed", () => {
    const hero = heroGraph();
    hero.nodes.push(
      node("evt-tick", "flow.event.tick", { title: "Event Tick" }),
      node("evt-hit", "flow.event.hit", { title: "Event On Hit" }),
    );
    const clip = copy(
      [
        { id: "evt-tick", kind: "event", name: "Event Tick" },
        { id: "evt-hit", kind: "event", name: "Event On Hit" },
      ],
      hero,
    );
    const target = emptyTarget([], [node("t-tick", "flow.event.tick", {}), node("t-hit", "flow.event.hit", {})]);
    const result = paste(clip, target);
    const [tick, hit] = result.graph.nodes.slice(2);
    expect(tick!.data).toMatchObject({
      name: "Tick_1",
      pins: [{ name: "deltaSeconds", typeId: "float", direction: "out" }],
    });
    expect(hit!.data.pins).toEqual([
      { name: "Hit Result", typeId: "struct", direction: "out", typeClassId: "engine:HitResult" },
      { name: "Other Actor", typeId: "object", direction: "out", typeClassId: "Actor" },
      { name: "Location", typeId: "vec3", direction: "out" },
      { name: "Normal", typeId: "vec3", direction: "out" },
    ]);
    // The Class member row carries the same signature as the node.
    expect(result.graph.members!.find((member) => member.name === "On Hit_1")!.pins).toEqual(hit!.data.pins);
  });

  it("leaves a bound event out when the target already has it, and keeps one it can host", () => {
    const hero = heroGraph();
    hero.nodes.push(
      node("evt-override", "flow.event.custom", {
        name: "Parent Event",
        title: "Event Parent Event (Inherited)",
        eventQualifier: "Inherited",
        pins: [],
      }),
    );
    hero.edges.push({ id: "e", source: "evt-override", target: "call-parent", sourceHandle: "execOut", targetHandle: "execIn" });
    hero.nodes.push(node("call-parent", "flow.event.callParent", {}));
    const clip = copy([{ id: "evt-override", kind: "event", name: "Parent Event" }], hero);
    expect(clip.events[0]!.bound).toBe(true);

    const parent: SerializedGraph = {
      nodes: [node("p-evt", "flow.event.custom", { name: "Parent Event", pins: [] })],
      edges: [],
    };
    const hosted = paste(clip, emptyTarget(), { ancestors: [{ classId: "Base", graph: parent }] });
    // The copied override names no event this parent has: the paste matches it once, by name, and stores that event's id.
    expect(hosted.graph.nodes[0]).toMatchObject({ type: "flow.event.custom", data: { name: "Parent Event", eventQualifier: "Inherited", eventId: "p-evt" } });
    // The override calls its parent's event, like one added from the Events menu.
    expect(hosted.graph.nodes[1]).toMatchObject({
      type: "flow.event.callParent",
      data: { eventType: "flow.event.custom", eventName: "Parent Event", eventId: "p-evt" },
    });
    expect(hosted.graph.edges).toEqual([
      expect.objectContaining({ source: hosted.graph.nodes[0]!.id, target: hosted.graph.nodes[1]!.id }),
    ]);

    const present = emptyTarget([], [node("t", "flow.event.custom", { name: "Parent Event" })]);
    expect(paste(clip, present, { ancestors: [{ classId: "Base", graph: parent }] }).skipped).toEqual([
      { kind: "event", name: "Parent Event", reason: "present" },
    ]);
    expect(paste(clip, emptyTarget()).skipped).toEqual([
      { kind: "event", name: "Parent Event", reason: "unavailable" },
    ]);
  });

  it("pastes a native component event as a numbered custom event bound to nothing, with its outputs", () => {
    const hero = heroGraph();
    hero.nodes.push(
      node("evt-collide", "flow.event.hit", { title: "Event On Hit (Collider)", componentId: "prefab-collider" }),
    );
    const clip = copy([{ id: "evt-collide", kind: "event", name: "Event On Hit (Collider)" }], hero);
    const hitPins = [
      { name: "Hit Result", typeId: "struct", direction: "out", typeClassId: "engine:HitResult" },
      { name: "Other Actor", typeId: "object", direction: "out", typeClassId: "Actor" },
      { name: "Location", typeId: "vec3", direction: "out" },
      { name: "Normal", typeId: "vec3", direction: "out" },
    ];

    // The target has the component, lacks it, or the component is pasted in the same paste: the result is the same.
    const collider: SerializedComponent = { id: "prefab-collider", classId: "ColliderComponent", properties: {}, parentId: null };
    for (const target of [emptyTarget(), { ...emptyTarget(), components: [collider] }]) {
      const result = paste(clip, target);
      expect(result.skipped).toEqual([]);
      expect(result.graph.nodes).toHaveLength(1);
      expect(result.graph.nodes[0]).toMatchObject({
        type: "flow.event.custom",
        data: { name: "On Hit_1", title: "Event On Hit_1", pins: hitPins },
      });
      expect(result.graph.nodes[0]!.data.componentId).toBeUndefined();
      expect(result.graph.nodes[0]!.data.eventQualifier).toBeUndefined();
      expect(result.pasted).toEqual([{ kind: "event", id: "new-1", name: "On Hit_1" }]);
    }
  });

  it("pastes a component custom event as a custom event bound to nothing, with its own outputs and a free name", () => {
    const hero = heroGraph();
    const pins: GraphClassMemberPin[] = [{ name: "Amount", typeId: "int", direction: "out" }];
    hero.nodes.push(
      node("evt-open", "flow.event.custom", {
        name: "Opened",
        title: "Event Opened (Door)",
        eventQualifier: "Door",
        componentId: "prefab-door",
        pins,
      }),
    );
    const clip = copy([{ id: "evt-open", kind: "event", name: "Opened" }], hero);
    expect(clip.events[0]!.bound).toBe(true);

    const fresh = paste(clip, emptyTarget());
    expect(fresh.skipped).toEqual([]);
    expect(fresh.graph.nodes[0]).toMatchObject({
      type: "flow.event.custom",
      data: { name: "Opened", title: "Event Opened", pins },
    });
    expect(fresh.graph.nodes[0]!.data.componentId).toBeUndefined();
    expect(fresh.graph.nodes[0]!.data.eventQualifier).toBeUndefined();
    expect(fresh.graph.members).toEqual([{ id: "new-1", kind: "event", name: "Opened", pins }]);

    // A target with that component and event still gets an unbound copy under a free name, with no Call Parent.
    const target = emptyTarget(
      [],
      [node("t-open", "flow.event.custom", { name: "Opened", componentId: "prefab-door", eventQualifier: "Door" })],
    );
    const again = paste(clip, { ...target, components: [{ id: "prefab-door", classId: "DoorComponent", properties: {}, parentId: null }] });
    expect(again.skipped).toEqual([]);
    expect(again.graph.nodes.map((entry) => entry.type)).toEqual(["flow.event.custom", "flow.event.custom"]);
    expect(again.graph.nodes[1]!.data).toMatchObject({ name: "Opened_1" });
    expect(again.graph.nodes[1]!.data.componentId).toBeUndefined();
  });

  it("pastes a component event as an unbound custom event even when its component is pasted too", () => {
    const hero = { ...heroGraph(), components: [structuredClone(MESH)] };
    hero.nodes.push(node("evt-hit", "flow.event.hit", { title: "Event On Hit (Mesh)", componentId: MESH.id }));
    const clip = copy(
      [
        { id: `component:${MESH.id}`, kind: "variable", name: "Mesh", componentId: MESH.id },
        { id: "evt-hit", kind: "event", name: "Event On Hit (Mesh)" },
      ],
      hero,
    );
    const result = paste(clip, { ...emptyTarget(), components: [] });
    expect(result.graph.components).toHaveLength(1);
    expect(result.graph.nodes).toHaveLength(1);
    expect(result.graph.nodes[0]).toMatchObject({ type: "flow.event.custom", data: { name: "On Hit_1" } });
    expect(result.graph.nodes[0]!.data.componentId).toBeUndefined();
    expect(result.skipped).toEqual([]);
  });

  it("leaves events out of a Class that has no event graph", () => {
    const clip = copy([{ id: "evt-healed", kind: "event", name: "On Healed" }]);
    const result = paste(clip, emptyTarget(), { eventOptions: { parentClass: "FunctionLibrary" } });
    expect(result.skipped).toEqual([{ kind: "event", name: "On Healed", reason: "kind" }]);
  });
});

describe("pasteClassMembers a whole selection", () => {
  it("pastes 4 variables, 2 functions and Begin Play from one Class into another in one graph", () => {
    const hero = heroGraph();
    const clip = copy(
      [
        row(hero, "variable", "Health"),
        row(hero, "variable", "Mana"),
        row(hero, "variable", "Cue"),
        row(hero, "variable", "Scores"),
        row(hero, "function", "Heal"),
        row(hero, "function", "Helper"),
        { id: "evt-begin", kind: "event", name: "Event Begin Play" },
      ],
      hero,
    );
    const target = emptyTarget([{ id: "t-mana", kind: "variable", name: "Mana", typeId: "int" }], [
      node("t-begin", "flow.event.beginPlay", { title: "Event Begin Play" }),
    ]);
    const result = paste(clip, target);

    expect(result.pasted.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      "variable:Health",
      "variable:Mana_1",
      "variable:Cue",
      "variable:Scores",
      "function:Heal",
      "function:Helper",
      "event:Begin Play_1",
    ]);
    expect(result.graph.members!.find((member) => member.name === "Health")!.category).toBe("Stats|Core");
    expect(Object.keys(result.graph.functionGraphs!)).toEqual(
      result.pasted.filter((entry) => entry.kind === "function").map((entry) => entry.id),
    );
    // The Class's own members and nodes are untouched.
    expect(result.graph.members![0]).toEqual({ id: "t-mana", kind: "variable", name: "Mana", typeId: "int" });
    expect(result.graph.nodes[0]).toEqual(target.nodes[0]);
  });

  it("returns the graph itself when nothing could be pasted", () => {
    const clip = copy([{ id: "evt-begin", kind: "event", name: "Event Begin Play" }]);
    const target = emptyTarget();
    const result = paste(clip, target, { eventOptions: { parentClass: "FunctionLibrary" } });
    expect(result.graph).toBe(target);
    expect(result.pasted).toEqual([]);
  });
});

describe("pasteClassMembers in place (Duplicate)", () => {
  const ARM: SerializedComponent = { id: "prefab-arm", classId: "MeshComponent", name: "Arm", properties: {}, parentId: "prefab-mesh" };
  const duplicate = (rows: ClassMemberCopyRow[], graph: SerializedGraph, options: Partial<Parameters<typeof pasteClassMembers>[0]> = {}) =>
    paste(copy(rows, graph), graph, { classId: "Hero", inPlace: true, ...options });

  it("puts each copied variable, function and Event Dispatcher right after its original", () => {
    const graph = heroGraph();
    graph.members!.push({ id: "disp-hit", kind: "dispatcher", name: "On Hit", pins: [] });
    const result = duplicate(
      [row(graph, "variable", "Health"), row(graph, "function", "Helper"), row(graph, "dispatcher", "On Hit")],
      graph,
    );
    expect(result.graph.members!.map((member) => member.name)).toEqual([
      "Health",
      "Health_1",
      "Mana",
      "Cue",
      "Scores",
      "Heal",
      "Temp",
      "Helper",
      "Helper_1",
      "On Healed",
      "On Hit",
      "On Hit_1",
    ]);
  });

  it("keeps each local variable in its own function, whatever function is chosen", () => {
    const graph = heroGraph();
    const other: GraphClassMember = { id: "var-count", kind: "variable", name: "Count", typeId: "int", functionId: "fn-helper" };
    graph.members!.push(other);
    const result = duplicate(
      [
        { id: "var-temp", kind: "variable", name: "Temp", functionId: "fn-heal" },
        { id: "var-count", kind: "variable", name: "Count", functionId: "fn-helper" },
      ],
      graph,
      { targetFunctionId: "fn-helper" },
    );
    expect(result.pasted).toEqual([
      { kind: "variable", id: "new-1", name: "Temp_1", functionId: "fn-heal" },
      { kind: "variable", id: "new-2", name: "Count_1", functionId: "fn-helper" },
    ]);
    expect(result.graph.members!.find((member) => member.id === "new-1")).toEqual({ ...TEMP, id: "new-1", name: "Temp_1" });
  });

  it("hangs a component copy from its original's parent", () => {
    const graph: SerializedGraph = { ...heroGraph(), components: [structuredClone(MESH), structuredClone(ARM)] };
    const result = duplicate(
      [{ id: "component:prefab-arm", kind: "variable", name: "Arm", componentId: "prefab-arm" }],
      graph,
      { takenNames: { variable: ["Mesh", "Arm"], function: [] } },
    );
    expect(result.graph.components!.at(-1)).toMatchObject({ name: "Arm_1", parentId: "prefab-mesh" });
  });
});

describe("skippedMembersNotice", () => {
  it("says nothing when nothing was left out", () => {
    expect(skippedMembersNotice([])).toBeNull();
  });

  it("names what was left out, one sentence per reason", () => {
    expect(
      skippedMembersNotice([
        { kind: "event", name: "Event Tick", reason: "present" },
        { kind: "event", name: "Event Begin Play", reason: "present" },
        { kind: "variable", name: "Health", reason: "kind" },
      ]),
    ).toBe("Health can't be added to this Class. Event Tick and Event Begin Play are already in this graph.");
  });
});
