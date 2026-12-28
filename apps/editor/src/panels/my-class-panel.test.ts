import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  createMeshComponent,
  createText3DComponent,
} from "@haptic/core";
import { ensureEventNodeOnGraph } from "../lib/class-members";
import { commitLogicGraph } from "../lib/logic-graph-document";
import {
  blueprintTreeNodes,
  membersForGraph,
  type MyClassMember,
} from "./my-class-panel";

const membersOfKind = (
  members: MyClassMember[],
  kind: MyClassMember["kind"],
): MyClassMember[] => members.filter((member) => member.kind === kind);

describe("My Class members", () => {
  it("names an Event Input row after the Input picked on its node, from the graph that pick commits", () => {
    // A pin pick commits only the binding; the commit stores the title it gives the node.
    const event = (binding: unknown) => ({ id: "event", type: "input.actionEvent", position: { x: 0, y: 0 },
      data: { title: "Event Input Action", "default:binding": binding } });
    const name = (binding: unknown, edges: SerializedGraph["edges"] = []) => {
      const commit = commitLogicGraph("class", {}, { nodes: [event(binding)], edges });
      if (commit.kind !== "graph") throw new Error("Expected a graph commit");
      return membersOfKind(membersForGraph(commit.graph), "event")[0]?.name;
    };
    expect(name({ Input: { Name: "Jump", Asset: "jump" } })).toBe("Event Jump");
    expect(name({ Input: { Name: "", Asset: "" } })).toBe("Event Input Action");
    expect(name({ Input: { Name: "Jump", Asset: "jump" } },
      [{ id: "w", source: "make", sourceHandle: "out", target: "event", targetHandle: "binding" }])).toBe("Event Input Action");
  });

  it("lists the event nodes a graph declares", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "tick",
          type: "flow.event.tick",
          position: { x: 0, y: 120 },
          data: {},
        },
        {
          id: "log",
          type: "debug.log",
          position: { x: 200, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };
    expect(membersForGraph(graph)).toEqual([
      {
        kind: "event",
        name: "Event Begin Play",
        detail: "begin",
        eventType: "flow.event.beginPlay",
      },
      {
        kind: "event",
        name: "Event Tick",
        detail: "tick",
        eventType: "flow.event.tick",
      },
    ]);
  });

  it("lists every kind of event on the graph under its node's title, a Global Event's receiver included", () => {
    const node = (id: string, type: string, title: string) => ({ id, type, position: { x: 0, y: 0 }, data: { title } });
    const graph: SerializedGraph = {
      nodes: [
        node("global", "globalEvent.event", "Global Wave Started"),
        node("gamepad", "input.onGamepadConnected", "Event On Gamepad Connected"),
        node("call", "globalEvent.call", "Call Global Wave Started"),
        node("callCustom", "flow.event.call", "Call Reload"),
      ],
      edges: [],
    };
    expect(membersForGraph(graph).map((member) => [member.detail, member.name])).toEqual([
      ["global", "Global Wave Started"],
      ["gamepad", "Event On Gamepad Connected"],
    ]);
  });

  it("does not list native Begin Play and Tick stubs when the graph has no event nodes", () => {
    expect(membersForGraph({ nodes: [], edges: [] })).toEqual([]);
    expect(membersForGraph(null)).toEqual([]);
  });

  it("does not list Call Custom Event canvas nodes as Class events", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "hit",
          type: "flow.event.custom",
          position: { x: 0, y: 0 },
          data: { name: "On Hit", title: "Event On Hit" },
        },
        {
          id: "call",
          type: "flow.event.call",
          position: { x: 200, y: 0 },
          data: {
            title: "Call On Hit",
            name: "On Hit",
            classId: "Hero",
            implicitSelf: true,
          },
        },
      ],
      edges: [],
    };
    const events = membersOfKind(membersForGraph(graph), "event");
    expect(events.filter((row) => row.eventType === "flow.event.call")).toEqual(
      [],
    );
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          eventType: "flow.event.custom",
          name: "On Hit",
          detail: "hit",
        }),
      ]),
    );
  });

  it("does not list Call Parent canvas nodes as Class events", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: { title: "Event Begin Play" },
        },
        {
          id: "call-parent",
          type: "flow.event.callParent",
          position: { x: 280, y: 0 },
          data: {
            title: "Call Begin Play Parent",
            eventType: "flow.event.beginPlay",
            parentClassId: "Actor",
          },
        },
      ],
      edges: [],
    };
    const events = membersOfKind(membersForGraph(graph), "event");
    expect(
      events.filter((row) => row.eventType === "flow.event.callParent"),
    ).toEqual([]);
    expect(events.some((row) => row.name.includes("Call"))).toBe(false);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          eventType: "flow.event.beginPlay",
          name: "Event Begin Play",
          detail: "begin",
        }),
      ]),
    );
  });

  it("does not list Call Parent after placing a missing parent event stub", () => {
    const next = ensureEventNodeOnGraph(
      { nodes: [], edges: [] },
      "flow.event.beginPlay",
      { parentClassId: "HeroBase", idFactory: () => "evt-1" },
    );
    expect(next.nodes.some((node) => node.type === "flow.event.callParent")).toBe(
      true,
    );
    const events = membersOfKind(membersForGraph(next), "event");
    expect(
      events.filter((row) => row.eventType === "flow.event.callParent"),
    ).toEqual([]);
    expect(events.map((row) => row.eventType)).toEqual(["flow.event.beginPlay"]);
  });

  it("lists no native Actor events for an Object class", () => {
    expect(
      membersForGraph({ nodes: [], edges: [] }, { parentClass: "Object" }),
    ).toEqual([]);
  });

  it("does not list On Evaluate on an empty BTDecorator graph", () => {
    expect(
      membersForGraph({ nodes: [], edges: [] }, { parentClass: "BTDecorator" }),
    ).toEqual([]);
  });

  it("lists inherited parent variables and functions but not unused parent custom events", () => {
    const members = membersForGraph(
      { nodes: [], edges: [] },
      {
        parentClass: "HeroBase",
        parentGraphs: {
          HeroBase: {
            nodes: [
              {
                id: "hit",
                type: "flow.event.custom",
                position: { x: 0, y: 0 },
                data: { name: "On Hit", title: "Event On Hit" },
              },
            ],
            edges: [],
            members: [
              {
                id: "var-1",
                kind: "variable",
                name: "Health",
                typeId: "float",
              },
              {
                id: "fn-1",
                kind: "function",
                name: "Jump",
                pins: [],
              },
            ],
          },
        },
      },
    );
    expect(members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "variable",
          name: "Health",
          inherited: true,
          inheritedFrom: "HeroBase",
        }),
        expect.objectContaining({
          kind: "function",
          name: "Jump",
          inherited: true,
          inheritedFrom: "HeroBase",
        }),
      ]),
    );
    expect(
      members.some((row) => row.kind === "event" && row.name === "On Hit"),
    ).toBe(false);
    const tree = blueprintTreeNodes(members, new Set(), {
      parentClass: "HeroBase",
    });
    const health = tree.find((row) => row.label === "Health");
    expect(health?.trailing).toBeTruthy();
  });

  it("marks Soft asset and Class variables, own and inherited, with the dashed pin mark", () => {
    const members = membersForGraph(
      { nodes: [], edges: [], members: [
        { id: "var-soft", kind: "variable", name: "Soft Cue", typeId: "asset", typeClassId: "Audio", loading: "soft" },
        { id: "var-hard", kind: "variable", name: "Hard Cue", typeId: "asset", typeClassId: "Audio" },
        // Loading means nothing on a value that is not a reference.
        { id: "var-count", kind: "variable", name: "Count", typeId: "int", loading: "soft" },
      ] },
      { parentClass: "HeroBase", parentGraphs: { HeroBase: { nodes: [], edges: [], members: [
        { id: "var-boss", kind: "variable", name: "Boss", typeId: "class", typeClassId: "Enemy", loading: "soft" },
      ] } } },
    );
    const soft = (name: string) => members.find((row) => row.name === name)?.soft === true;
    expect(["Soft Cue", "Hard Cue", "Count", "Boss"].map(soft)).toEqual([true, false, false, true]);
    const tree = blueprintTreeNodes(members, new Set(), { parentClass: "HeroBase" });
    // The row's icon is the pin glyph drawn Soft, as the variable's pins are.
    const softMark = (label: string) =>
      (tree.find((entry) => entry.label === label)?.icon as { props?: { soft?: boolean } } | undefined)?.props?.soft === true;
    expect(softMark("Soft Cue")).toBe(true);
    expect(softMark("Hard Cue")).toBe(false);
  });

  it("lists an overridden parent custom event from the child canvas node", () => {
    const members = membersForGraph(
      {
        nodes: [
          {
            id: "hit",
            type: "flow.event.custom",
            position: { x: 0, y: 0 },
            data: { name: "On Hit", title: "Event On Hit" },
          },
        ],
        edges: [],
      },
      {
        parentClass: "HeroBase",
        parentGraphs: {
          HeroBase: {
            nodes: [
              {
                id: "parent-hit",
                type: "flow.event.custom",
                position: { x: 0, y: 0 },
                data: { name: "On Hit", title: "Event On Hit" },
              },
            ],
            edges: [],
          },
        },
      },
    );
    expect(membersOfKind(members, "event")).toEqual([
      {
        kind: "event",
        name: "On Hit",
        detail: "hit",
        eventType: "flow.event.custom",
      },
    ]);
  });

  it("does not list a custom event member that has no canvas node", () => {
    expect(
      membersOfKind(
        membersForGraph({
          nodes: [],
          edges: [],
          members: [{ id: "evt-1", kind: "event", name: "On Hit", pins: [] }],
        }),
        "event",
      ),
    ).toEqual([]);
  });

  it("does not list parent Call Parent nodes as inherited events", () => {
    const members = membersForGraph(
      { nodes: [], edges: [] },
      {
        parentClass: "HeroBase",
        parentGraphs: {
          HeroBase: {
            nodes: [
              {
                id: "hit",
                type: "flow.event.custom",
                position: { x: 0, y: 0 },
                data: { name: "On Hit", title: "Event On Hit" },
              },
              {
                id: "call-parent",
                type: "flow.event.callParent",
                position: { x: 280, y: 0 },
                data: {
                  title: "Call On Hit Parent",
                  eventType: "flow.event.custom",
                  eventName: "On Hit",
                  parentClassId: "Actor",
                },
              },
            ],
            edges: [],
          },
        },
      },
    );
    const events = membersOfKind(members, "event");
    expect(
      events.filter((row) => row.eventType === "flow.event.callParent"),
    ).toEqual([]);
    expect(events.some((row) => row.name.includes("Call"))).toBe(false);
    expect(events).toEqual([]);
  });

  it("places event members under Events and leaves other sections empty", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };
    const members = membersForGraph(graph);
    expect(membersOfKind(members, "event")).toEqual([
      {
        kind: "event",
        name: "Event Begin Play",
        detail: "begin",
        eventType: "flow.event.beginPlay",
      },
    ]);
    expect(membersOfKind(members, "function")).toEqual([]);
    expect(membersOfKind(members, "variable")).toEqual([]);
    expect(membersOfKind(members, "interface")).toEqual([]);
  });

  it("builds a compact section tree with Events populated and no Graphs section", () => {
    const members = membersForGraph({
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    });
    const rows = blueprintTreeNodes(members, new Set());
    expect(rows.map((row) => row.id)).toEqual([
      "section-functions",
      "section-variables",
      "section-events",
      "begin",
      "section-dispatchers",
      "section-interfaces",
    ]);
    expect(rows.find((row) => row.id === "begin")?.label).toBe(
      "Event Begin Play",
    );
  });

  it("nests categorized variables and functions in folders and keeps uncategorized rows at the section root", () => {
    const members = membersForGraph({
      nodes: [],
      edges: [],
      members: [
        { id: "fn-1", kind: "function", name: "Jump", category: "Movement" },
        { id: "fn-2", kind: "function", name: "Reset" },
        { id: "var-1", kind: "variable", name: "Health", category: "Stats|Vital" },
        { id: "var-2", kind: "variable", name: "Armor", category: " Stats | | Vital " },
        { id: "var-3", kind: "variable", name: "Level", category: "Stats" },
        { id: "var-4", kind: "variable", name: "Score", category: " | " },
      ],
    });
    const rows = blueprintTreeNodes(members, new Set());
    const variables = rows.slice(
      rows.findIndex((row) => row.id === "section-variables") + 1,
      rows.findIndex((row) => row.id === "section-events"),
    );
    expect(
      variables.map((row) => [row.label, row.depth, row.hasChildren, row.draggable]),
    ).toEqual([
      ["Stats", 1, true, false],
      ["Vital", 2, true, false],
      ["Health", 3, false, true],
      ["Armor", 3, false, true],
      ["Level", 2, false, true],
      ["Score", 1, false, true],
    ]);
    expect(rows.find((row) => row.id === "section-variables")?.draggable).toBe(false);
    const functions = rows.slice(1, rows.findIndex((row) => row.id === "section-variables"));
    expect(functions.map((row) => [row.label, row.depth])).toEqual([
      ["Movement", 1],
      ["Jump", 2],
      ["Reset", 1],
    ]);

    const statsId = variables[0]!.id;
    const collapsed = blueprintTreeNodes(
      members,
      new Set([statsId.replace(/^section-/, "")]),
    );
    expect(collapsed.find((row) => row.id === statsId)?.expanded).toBe(false);
    expect(collapsed.some((row) => row.id === "var-1" || row.id === "var-3")).toBe(false);
  });

  it("puts Scene Actors after the variables and categories, collapsed until expanded, never in a user category", () => {
    const members = membersForGraph({
      nodes: [],
      edges: [],
      members: [
        { id: "var-1", kind: "variable", name: "Health", category: "Scene Actors" },
        { id: "var-2", kind: "variable", name: "Score" },
      ],
    });
    const sceneActors: MyClassMember[] = [
      { kind: "variable", name: "Hero", detail: "scene-actor:hero", typeId: "object", typeClassId: "HeroClass",
        sceneActor: { actorId: "hero", actorName: "Hero", actorClassId: "HeroClass" } },
    ];
    const variables = (expanded: Set<string>) => {
      const rows = blueprintTreeNodes(members, new Set(), { sceneActors, expanded });
      return rows.slice(
        rows.findIndex((row) => row.id === "section-variables") + 1,
        rows.findIndex((row) => row.id === "section-events"),
      ).map((row) => [row.id, row.label, row.depth, row.expanded, row.draggable]);
    };
    expect(variables(new Set())).toEqual([
      ["section-variables|Scene Actors", "Scene Actors", 1, true, false],
      ["var-1", "Health", 2, false, true],
      ["var-2", "Score", 1, false, true],
      ["section-scene-actors", "Scene Actors", 1, false, false],
    ]);
    expect(variables(new Set(["scene-actors"])).slice(-2)).toEqual([
      ["section-scene-actors", "Scene Actors", 1, true, false],
      ["scene-actor:hero", "Hero", 2, false, true],
    ]);
    // Collapsing the user's own folder of that name leaves Scene Actors alone.
    const rows = blueprintTreeNodes(members, new Set(["variables|Scene Actors"]), { sceneActors, expanded: new Set(["scene-actors"]) });
    expect(rows.some((row) => row.id === "var-1")).toBe(false);
    expect(rows.some((row) => row.id === "scene-actor:hero")).toBe(true);
    expect(blueprintTreeNodes(members, new Set(), { sceneActors: [] }).some((row) => row.id === "section-scene-actors")).toBe(false);
  });

  it("lists persisted functions, variables, and interfaces from graph members", () => {
    const graph: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "fn-1", kind: "function", name: "Jump" },
        { id: "var-1", kind: "variable", name: "Health" },
        { id: "if-1", kind: "interface", name: "Damageable" },
      ],
    };
    const members = membersForGraph(graph);
    expect(membersOfKind(members, "function")).toEqual([
      { kind: "function", name: "Jump", detail: "fn-1" },
    ]);
    expect(membersOfKind(members, "variable")).toEqual([
      { kind: "variable", name: "Health", detail: "var-1" },
    ]);
    expect(membersOfKind(members, "interface")).toEqual([
      { kind: "interface", name: "Damageable", detail: "if-1" },
    ]);
  });

  it("exposes variable typeId for pin color in the tree", () => {
    const members = membersForGraph({
      nodes: [],
      edges: [],
      members: [{ id: "var-1", kind: "variable", name: "Health", typeId: "bool" }],
    });
    expect(members.find((member) => member.kind === "variable")?.typeId).toBe(
      "bool",
    );
  });

  it("copies Array and Map container onto Class tree variable rows", () => {
    const members = membersForGraph({
      nodes: [],
      edges: [],
      members: [
        {
          id: "hits",
          kind: "variable",
          name: "Hits",
          typeId: "float",
          container: "array",
        },
        {
          id: "byName",
          kind: "variable",
          name: "By Name",
          typeId: "float",
          container: "map",
          keyTypeId: "string",
        },
      ],
    });
    expect(members.find((member) => member.detail === "hits")?.container).toBe(
      "array",
    );
    expect(members.find((member) => member.detail === "byName")?.container).toBe(
      "map",
    );
  });

  it("keeps function-local variables out of the Variables section", () => {
    const graph: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "fn-1", kind: "function", name: "Jump" },
        { id: "var-1", kind: "variable", name: "Health", typeId: "float" },
        {
          id: "loc-1",
          kind: "variable",
          name: "Temp",
          typeId: "int",
          functionId: "fn-1",
        },
      ],
    };
    const members = membersForGraph(graph);
    expect(membersOfKind(members, "variable")).toEqual([
      { kind: "variable", name: "Health", detail: "var-1", typeId: "float" },
      {
        kind: "variable",
        name: "Temp",
        detail: "loc-1",
        typeId: "int",
        functionId: "fn-1",
      },
    ]);
    const eventRows = blueprintTreeNodes(members, new Set());
    expect(eventRows.map((row) => row.id)).not.toContain("section-local-variables");
    expect(eventRows.map((row) => row.id)).not.toContain("loc-1");
    expect(eventRows.map((row) => row.id)).toContain("var-1");
    const functionRows = blueprintTreeNodes(members, new Set(), {
      activeFunctionId: "fn-1",
    });
    expect(functionRows.map((row) => row.id)).toEqual(
      expect.arrayContaining([
        "section-variables",
        "var-1",
        "section-local-variables",
        "loc-1",
      ]),
    );
    const localIndex = functionRows.findIndex(
      (row) => row.id === "section-local-variables",
    );
    expect(functionRows[localIndex]?.label).toBe("Local Variables");
  });

  it("lists Get-only prefab component refs in Variables, including inherited rows", () => {
    const members = membersForGraph(
      {
        nodes: [],
        edges: [],
        components: [createText3DComponent("text-1")],
        members: [{ id: "var-1", kind: "variable", name: "Health", typeId: "float" }],
      },
      {
        classId: "Hero",
        parentClass: "HeroBase",
        parentOf: (id) => (id === "Hero" ? "HeroBase" : id === "HeroBase" ? "Actor" : null),
        parentGraphs: {
          HeroBase: {
            nodes: [],
            edges: [],
            components: [createMeshComponent("prefab-mesh", "box")],
          },
        },
      },
    );
    const variables = membersOfKind(members, "variable");
    expect(variables).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "variable",
          name: "Mesh",
          detail: "component:prefab-mesh",
          typeId: "object",
          typeClassId: "MeshComponent",
          componentId: "prefab-mesh",
          inherited: true,
          inheritedFrom: "HeroBase",
        }),
        expect.objectContaining({
          kind: "variable",
          name: "3D Text",
          detail: "component:text-1",
          typeId: "object",
          typeClassId: "Text3DComponent",
          componentId: "text-1",
        }),
      ]),
    );
    const rows = blueprintTreeNodes(members, new Set());
    const variableRows = rows.slice(
      rows.findIndex((row) => row.id === "section-variables") + 1,
      rows.findIndex((row) => row.id === "section-events"),
    );
    expect(variableRows.map((row) => [row.label, row.depth])).toEqual([
      ["Components", 1],
      ["Mesh", 2],
      ["3D Text", 2],
      ["Health", 1],
    ]);
  });
});

describe("Class tree kind icons", () => {
  const iconKind = (graph: SerializedGraph, rowId: string, options?: Parameters<typeof membersForGraph>[1]) => {
    const row = blueprintTreeNodes(membersForGraph(graph, options), new Set()).find((entry) => entry.id === rowId);
    const icon = row?.icon as { props?: { kind?: string } } | undefined;
    return icon?.props?.kind;
  };
  const node = (id: string, type: string, data: Record<string, unknown> = {}) =>
    ({ id, type, position: { x: 0, y: 0 }, data });

  it("shows each member's node-header kind", () => {
    const graph: SerializedGraph = {
      nodes: [node("begin", "flow.event.beginPlay"), node("jump", "input.actionEvent", { title: "Event Jump" }), node("global", "globalEvent.event")],
      edges: [],
      members: [
        { id: "fn", kind: "function", name: "Move", pins: [] },
        { id: "pure", kind: "function", name: "Measure", pins: [], pure: true },
        { id: "wait", kind: "function", name: "Wait", pins: [] },
        { id: "impl", kind: "function", name: "Describe", pins: [], implementsInterface: { assetGuid: "i", methodId: "Describe" } },
        { id: "dispatcher", kind: "dispatcher", name: "On Hit", pins: [] },
        { id: "iface", kind: "interface", name: "Describable", assetGuid: "i" },
      ],
      functionGraphs: { wait: { nodes: [node("delay", "timers.delay")], edges: [] } },
    };
    expect(["begin", "jump", "global", "fn", "pure", "wait", "impl", "dispatcher", "iface"].map((id) => iconKind(graph, id, { classId: "Hero" })))
      .toEqual(["event", "input-event", "global-event", "function", "pure", "latent", "interface", "dispatcher", "interface"]);
  });

  it("shows an inherited function's kind from the parent Class", () => {
    const parent: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [{ id: "measure", kind: "function", name: "Measure", pins: [], pure: true }],
    };
    expect(iconKind({ nodes: [], edges: [] }, "native:function:Base:Measure", {
      classId: "Hero",
      parentClass: "Base",
      parentOf: (id) => (id === "Hero" ? "Base" : null),
      parentGraphs: { Base: parent },
    })).toBe("pure");
  });
});
