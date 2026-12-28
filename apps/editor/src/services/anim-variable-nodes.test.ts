import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { collectAnimGraphCatalog } from "../lib/anim-graph-catalog";
import { countMemberReferences, rewriteTypeMemberValues } from "../lib/member-references";
import { hydrateSerializedGraphForEditor, validateSerializedGraph } from "./graph-validation";
import { compileGraphDocuments, GraphScriptCompileCache } from "./script-compiler";
import { animVariableLookup, stampAnimVariableNodes } from "./anim-variable-nodes";
import type { OpenDocument } from "./document-service";
import { openGraphDiagnostics } from "./open-graph-diagnostics";
import type { ProjectService } from "./project-service";
import { registryReferenceOptions } from "./member-reference-scan";

const registry = createDefaultNodeRegistry();
type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });

const enums = {
  stance: { name: "Stance", members: [{ id: "m-1", name: "Standing", value: 0 }, { id: "m-2", name: "Crouched", value: 1 }] },
  weapon: { name: "Weapon", members: [{ id: "w-1", name: "Sword", value: 0 }] },
};
/** The Loco graph's Stance Enum variable beside a Speed float. */
const animGraphs = (stance: string | null = "stance") => collectAnimGraphCatalog([{
  path: "assets/Loco.anim3d.hasset",
  header: { guid: "loco", type: "AnimationGraph3D", payload: { variables: [
    { name: "Speed", typeId: "float" }, ...(stance ? [{ name: "Stance", typeId: "enum", typeClassId: stance }] : []),
  ] } },
}]);
const animComponent = { id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid: "loco" } };

/** Begin Play, then Set Anim Graph Variable on the Class's own Animation Graph component. */
function setterGraph(data: Record<string, unknown> = {}, extra: Partial<SerializedGraph> = {}): SerializedGraph {
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      node("anim-ref", "variables.get", { variableId: "component:anim", variableName: "Anim", componentId: "anim", typeId: "object", typeClassId: "AnimationGraphComponent", implicitSelf: true, classId: "Hero" }),
      node("set", "anim.actor.setVariable", { "default:name": "Stance", ...data }),
      ...(extra.nodes ?? []),
    ],
    edges: [wire("begin", "execOut", "set", "execIn"), wire("anim-ref", "value", "set", "target"), ...(extra.edges ?? [])],
    components: extra.components ?? [animComponent as never],
  };
}
const options = { classId: "Hero", parentOf: (id: string) => (id === "Hero" ? "Actor" : id === "Knight" ? "Hero" : null), enums, structs: {} };

function setNode(graph: SerializedGraph, extra: Record<string, unknown> = {}) {
  const hydrated = hydrateSerializedGraphForEditor(graph, registry, { ...options, animGraphs: animGraphs(), ...extra });
  const data = hydrated.nodes.find((entry) => entry.id === "set")!.data;
  return { data, value: (data.__pins as Array<{ id: string; type: unknown }>).find((pin) => pin.id === "value")!.type };
}

describe("Anim Graph Variable nodes of an Enum variable", () => {
  it("types Value as the variable's Enum when Name and the component's graph are known, own or inherited, and as any value otherwise", () => {
    expect(setNode(setterGraph()).value).toEqual({ kind: "enumRef", guid: "stance" });
    expect(setNode(setterGraph({ "default:name": "Speed" })).value).toEqual({ kind: "boxedWildcard" });
    expect(setNode(setterGraph({ "default:name": "stance" })).value).toEqual({ kind: "boxedWildcard" });
    const unknownGraph = setterGraph({}, { components: [{ ...animComponent, properties: {} } as never] });
    expect(setNode(unknownGraph).value).toEqual({ kind: "boxedWildcard" });
    const child = setterGraph({}, { components: [] });
    expect(setNode(child, { classId: "Knight", otherClassGraphs: { Hero: { nodes: [], edges: [], components: [animComponent] } } }).value)
      .toEqual({ kind: "enumRef", guid: "stance" });
    // Get Component Ref on Self finds the Class's Animation Graph component by its class, when it has one graph to find.
    const byClass = (...components: unknown[]) => {
      const graph = setterGraph({}, { components: components as never });
      graph.nodes[1] = node("anim-ref", "component.getNamed", { componentClassId: "AnimationGraphComponent", implicitSelf: true });
      graph.edges[1] = wire("anim-ref", "out", "set", "target");
      return setNode(graph).value;
    };
    expect(byClass(animComponent)).toEqual({ kind: "enumRef", guid: "stance" });
    expect(byClass(animComponent, { ...animComponent, id: "second", properties: { graphGuid: "elsewhere" } })).toEqual({ kind: "boxedWildcard" });
    const wiredName = setterGraph({}, { nodes: [node("name", "literal.makeString", { "default:in": "Stance" })], edges: [wire("name", "out", "set", "name")] });
    expect(setNode(wiredName).value).toEqual({ kind: "boxedWildcard" });
  });

  it("follows an open Animation Graph's unsaved variables rather than its saved header", () => {
    const asset = { path: "assets/Loco.anim3d.hasset", header: { guid: "loco", type: "AnimationGraph3D", payload: { variables: [
      { name: "Stance", typeId: "enum", typeClassId: "stance" },
    ] } } };
    const value = (name: string, variables?: unknown[]) => setNode(setterGraph({ "default:name": name }), {
      animGraphs: collectAnimGraphCatalog([asset], variables ? [{ ref: { path: asset.path }, content: { variables } }] : []),
    }).value;
    expect(value("Stance")).toEqual({ kind: "enumRef", guid: "stance" });
    expect(value("Stance", [{ name: "Stance", typeId: "enum", typeClassId: "weapon" }])).toEqual({ kind: "enumRef", guid: "weapon" });
    expect(value("Stance", [{ name: "Stance", typeId: "float" }])).toEqual({ kind: "boxedWildcard" });
    expect(value("Pose", [{ name: "Pose", typeId: "enum", typeClassId: "stance" }])).toEqual({ kind: "enumRef", guid: "stance" });
    expect(value("Stance", [])).toEqual({ kind: "boxedWildcard" });
  });

  it("keeps the member through a loose Target and an unknown project, and drops it when the variable takes another type", () => {
    const chosen = { variableEnumGuid: "stance", "default:value": "m-2" };
    const loose = setterGraph(chosen);
    loose.edges = loose.edges.filter((edge) => edge.targetHandle !== "target");
    expect(setNode(loose).data).toMatchObject(chosen);
    expect(setNode(setterGraph(chosen), { animGraphs: undefined }).data).toMatchObject(chosen);
    const retyped = setNode(setterGraph(chosen), { animGraphs: animGraphs("weapon") });
    expect(retyped.value).toEqual({ kind: "enumRef", guid: "weapon" });
    expect(retyped.data["default:value"]).toBeUndefined();
    expect(setNode(setterGraph(chosen), { animGraphs: animGraphs(null) }).data).not.toHaveProperty("variableEnumGuid");
  });

  it("keeps a member chosen before the node held its Enum, which the Inspector's edits store with it in every graph of the Class", () => {
    expect(setNode(setterGraph({ "default:value": "m-2" })).data).toMatchObject({ variableEnumGuid: "stance", "default:value": "m-2" });
    const graph = setterGraph({ "default:value": "m-2" });
    const { nodes, edges } = setterGraph({ "default:value": "m-1" });
    const both = { ...graph, functionGraphs: { fn: { nodes, edges } } };
    const lookup = animVariableLookup({ ...options, animGraphs: animGraphs(), components: graph.components });
    const stamped = stampAnimVariableNodes(both, lookup);
    const setData = (slice: Pick<SerializedGraph, "nodes">) => slice.nodes.find((entry) => entry.id === "set")!.data;
    expect(setData(stamped)).toMatchObject({ variableEnumGuid: "stance", "default:value": "m-2" });
    expect(setData(stamped.functionGraphs!.fn!)).toMatchObject({ variableEnumGuid: "stance", "default:value": "m-1" });
    expect(stampAnimVariableNodes(stamped, lookup)).toBe(stamped);
    expect(stampAnimVariableNodes(both, undefined)).toBe(both);
  });

  it("compiles the member's current name, the first member when none is chosen, in a function graph too", () => {
    const source = (graph: SerializedGraph, schemas = enums) =>
      compileGraphDocuments([{ path: "assets/Hero.class.hasset", content: graph, parentClassId: "Actor" }], { enums: schemas, animGraphs: animGraphs() })[0]!.source;
    expect(source(setterGraph({ "default:value": "m-2", variableEnumGuid: "stance" }))).toContain('"Stance", "Crouched")');
    expect(source(setterGraph())).toContain('"Stance", "Standing")');
    const renamed = { ...enums, stance: { name: "Stance", members: [enums.stance.members[0]!, { id: "m-2", name: "Ducking", value: 1 }] } };
    expect(source(setterGraph({ "default:value": "m-2", variableEnumGuid: "stance" }), renamed)).toContain('"Stance", "Ducking")');
    const { nodes, edges, components } = setterGraph({ "default:value": "m-2", variableEnumGuid: "stance" });
    const inFunction: SerializedGraph = {
      nodes: [], edges: [], components, members: [{ id: "fn", kind: "function", name: "Crouch", pins: [] }],
      functionGraphs: { fn: {
        nodes: nodes.map((entry) => (entry.id === "begin" ? node("begin", "flow.function.input") : entry)),
        edges: edges.map((edge) => (edge.source === "begin" ? { ...edge, sourceHandle: "exec" } : edge)),
      } },
    };
    expect(source(inFunction)).toContain('"Stance", "Crouched")');
  });

  it("compiles a Class again when the variable it names becomes another Enum, and not when an unnamed one does", () => {
    const cache = new GraphScriptCompileCache();
    const compile = (graphs: ReturnType<typeof animGraphs>) =>
      compileGraphDocuments([{ path: "assets/Hero.class.hasset", content: setterGraph(), parentClassId: "Actor" }], { enums, cache, animGraphs: graphs });
    compile(animGraphs());
    compile([...animGraphs(), { guid: "other", enums: { Stance: "weapon" } }]);
    expect(cache.compiles).toBe(1);
    expect(compile(animGraphs("weapon"))[0]!.source).toContain('"Stance", "Sword")');
    expect(cache.compiles).toBe(2);
  });

  it("refuses a member of another Enum wired into Value, and reports a member that is gone", () => {
    const codes = (graph: SerializedGraph) => validateSerializedGraph(graph, { ...options, assetGuid: "hero", graphId: "event", animGraphs: animGraphs() })
      .map((row) => [row.severity, row.code, row.nodeId]);
    const make = (enumGuid: string, value: string) => setterGraph({}, {
      nodes: [node("make", "enum.make", { enumGuid, "default:value": value })], edges: [wire("make", "out", "set", "value")],
    });
    expect(codes(make("stance", "m-2"))).toEqual([]);
    expect(codes(make("weapon", "w-1"))).toEqual([["error", "type.mismatch", "set"]]);
    expect(codes(setterGraph({ variableEnumGuid: "stance", "default:value": "m-gone" }))).toEqual([["warning", "enum.missing_member", "set"]]);
  });

  it("is found by a delete of its member, which sets it to the replacement", () => {
    const target = { kind: "enumMember", enumGuid: "stance", memberId: "m-2" } as const;
    const document = { assetGuid: "hero", assetName: "Hero", isThisAsset: false, selfClassId: "Hero", content: setterGraph({ variableEnumGuid: "stance", "default:value": "m-2" }) };
    const scan = registryReferenceOptions([]);
    expect(countMemberReferences([target], [document], scan).total).toBe(1);
    const [rewrite] = rewriteTypeMemberValues({ target, replacement: "m-1" }, [document], scan);
    expect((rewrite!.content as SerializedGraph).nodes.find((entry) => entry.id === "set")!.data["default:value"]).toBe("m-1");
  });
});

describe("an Animation Graph's own Enum values", () => {
  it("are found by a delete of their member in the default, the rule, the state graph and the Animation Object, and set to the replacement", () => {
    const equal = (id: string) => node(id, "enum.equals", { enumGuid: "stance", "default:b": "m-2" });
    const slice = (...nodes: Node[]) => ({ nodes, edges: [] });
    const content = {
      variables: [
        { id: "v1", name: "Stance", typeId: "enum", typeClassId: "stance", defaultValue: "m-2" },
        { id: "v2", name: "Other", typeId: "enum", typeClassId: "stance", defaultValue: "m-1" },
      ],
      stateMachine: {
        entryStateId: "idle", states: [{ id: "idle", name: "Idle", stateGraph: slice(equal("in-state")) }],
        transitions: [{ id: "t", fromStateId: "idle", toStateId: "idle", ruleGraph: slice(equal("in-rule")) }],
      },
      animationObject: slice(node("set", "variables.set", { variableId: "v1", variableName: "Stance", typeId: "enum", typeClassId: "stance", "default:value": "m-2" })),
    };
    const target = { kind: "enumMember", enumGuid: "stance", memberId: "m-2" } as const;
    const document = { assetGuid: "loco", assetName: "Loco", isThisAsset: false, content };
    const scan = registryReferenceOptions([]);
    expect(countMemberReferences([target], [document], scan).total).toBe(4);
    const [rewrite] = rewriteTypeMemberValues({ target, replacement: "m-1" }, [document], scan);
    expect(rewrite!.count).toBe(4);
    expect(JSON.stringify(rewrite!.content)).not.toContain("m-2");
    expect((rewrite!.content as typeof content).variables[0]!.defaultValue).toBe("m-1");
  });
});

describe("a rule comparing two Enum variables of different Enums", () => {
  it("is an error in the stored rule", () => {
    const get = (id: string, guid: string) => node(id, "variables.get", { variableId: id, variableName: id, typeId: "enum", typeClassId: guid, implicitSelf: true });
    const rule = {
      nodes: [get("Stance", "stance"), get("Weapon", "weapon"), node("equal", "enum.equals", { enumGuid: "stance" }), node("enter-state", "anim.rule.enterState")],
      edges: [wire("equal", "out", "enter-state", "value"), wire("Stance", "value", "equal", "a"), wire("Weapon", "value", "equal", "b")],
      members: [{ id: "Stance", kind: "variable", name: "Stance", typeId: "enum", typeClassId: "stance" }, { id: "Weapon", kind: "variable", name: "Weapon", typeId: "enum", typeClassId: "weapon" }],
    } as unknown as SerializedGraph;
    const codes = (graph: SerializedGraph) => validateSerializedGraph(graph, { assetGuid: "loco", graphId: "rule", enums, structs: {} })
      .map((row) => [row.severity, row.code, row.nodeId]);
    expect(codes(rule)).toEqual([["error", "type.mismatch", "equal"]]);
    // The canvas drops the wire it cannot draw, so the stored rule is the one to check.
    expect(codes(hydrateSerializedGraphForEditor(rule, registry, { enums, structs: {} }))).toEqual([]);
  });
});

describe("the check a compile and the Class editor share", () => {
  it("types an Enum variable's Get as Play does, so comparing it is no error, and a different Enum is one", async () => {
    const graph = (enumGuid: string): SerializedGraph => ({
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("anim-ref", "variables.get", { variableId: "component:anim", variableName: "Anim", componentId: "anim", typeId: "object", typeClassId: "AnimationGraphComponent", implicitSelf: true, classId: "Hero" }),
        node("get", "anim.actor.getVariable", { "default:name": "Stance" }),
        node("equal", "enum.equals", { enumGuid }),
        node("branch", "flow.branch"),
      ],
      edges: [wire("begin", "execOut", "branch", "execIn"), wire("anim-ref", "value", "get", "target"), wire("get", "value", "equal", "a"), wire("equal", "out", "branch", "condition")],
      components: [animComponent as never],
    });
    const enumAsset = (guid: "stance" | "weapon") => ({ path: `assets/${guid}.hasset`, header: { guid, name: enums[guid].name, type: "Enum", payload: { kind: "enum", members: enums[guid].members } } });
    const assets = [
      { path: "assets/Hero.class.hasset", header: { guid: "hero", name: "Hero", type: "Class", parentClass: "Actor", payload: {} } },
      { path: "assets/Loco.anim3d.hasset", header: { guid: "loco", name: "Loco", type: "AnimationGraph3D", payload: { variables: [{ name: "Stance", typeId: "enum", typeClassId: "stance" }] } } },
      enumAsset("stance"), enumAsset("weapon"),
    ];
    const registry = { list: () => assets, getByPath: (path: string) => assets.find((asset) => asset.path === path), getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
      listRoots: () => [], folderTree: () => ({ path: "", children: [] }), generation: 1 };
    const mismatches = async (enumGuid: string) => {
      const doc = { id: "graph:assets/Hero.class.hasset", ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" }, content: graph(enumGuid), layout: null, dirty: false } as OpenDocument;
      const [check] = await openGraphDiagnostics([doc], { open: [doc], project: { registry } as unknown as ProjectService, projectDocument: null });
      return check!.rows.filter((row) => row.code === "type.mismatch").map((row) => row.nodeId);
    };
    expect(await mismatches("stance")).toEqual([]);
    expect(await mismatches("weapon")).toEqual(["equal"]);
  });
});
