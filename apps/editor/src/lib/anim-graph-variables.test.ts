import { describe, expect, it } from "vitest";
import {
  animGraphMembersFromVariables,
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
} from "@haptic/anim-graph";
import { validateSerializedGraph } from "../services/graph-validation";
import { animGraphDocumentDiagnostics } from "./anim-graph-checks";
import { animScriptRows, commitAnimGraphVariables, duplicateAnimGraphVariable, withoutVariableDefaults } from "./anim-graph-variables";

describe("commitAnimGraphVariables", () => {
  it("syncs Get and Set nodes on the Animation Object, rule and pose graphs", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "var-speed", name: "Speed", typeId: "float", defaultValue: 0 },
    ];
    doc.animationObject = {
      ...doc.animationObject,
      nodes: [
        ...doc.animationObject.nodes,
        {
          id: "get-speed",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            variableId: "var-speed",
            variableName: "Speed",
            typeId: "float",
            title: "Get Speed",
          },
        },
        {
          id: "set-speed",
          type: "variables.set",
          position: { x: 0, y: 80 },
          data: {
            variableId: "var-speed",
            variableName: "Speed",
            typeId: "float",
            title: "Set Speed",
          },
        },
      ],
    };
    const rule = createDefaultTransitionRuleGraph();
    rule.nodes.push({
      id: "get-speed-rule",
      type: "variables.get",
      position: { x: 0, y: 0 },
      data: {
        variableId: "var-speed",
        variableName: "Speed",
        typeId: "float",
        title: "Get Speed",
      },
    });
    doc.stateMachine.transitions = [
      {
        id: "idle-to-run",
        fromStateId: "idle",
        toStateId: "idle",
        blendSeconds: 0,
        priority: 0,
        ruleGraph: rule,
      },
    ];

    const getSpeed = (id: string) => ({
      id,
      type: "variables.get",
      position: { x: 0, y: 0 },
      data: { variableId: "var-speed", variableName: "Speed", typeId: "float", title: "Get Speed" },
    });
    const idle = doc.stateMachine.states[0]!;
    idle.stateGraph = { ...idle.stateGraph, nodes: [...idle.stateGraph.nodes, getSpeed("get-speed-state")] };

    const next = commitAnimGraphVariables(doc, [
      { id: "var-speed", name: "MoveSpeed", typeId: "int", defaultValue: 0 },
    ]);

    expect(
      next.animationObject.nodes.find((node) => node.id === "get-speed")?.data,
    ).toMatchObject({
      variableName: "MoveSpeed",
      typeId: "int",
      title: "Get MoveSpeed",
    });
    expect(
      next.animationObject.nodes.find((node) => node.id === "set-speed")?.data,
    ).toMatchObject({
      variableName: "MoveSpeed",
      title: "Set MoveSpeed",
    });
    expect(
      next.stateMachine.transitions[0]?.ruleGraph.nodes.find((node) => node.id === "get-speed-rule")
        ?.data,
    ).toMatchObject({
      variableName: "MoveSpeed",
      title: "Get MoveSpeed",
    });
    for (const graph of [next.stateMachine.states[0]!.stateGraph]) {
      expect(graph.nodes.find((node) => node.id.startsWith("get-speed-"))?.data).toMatchObject({
        variableName: "MoveSpeed",
        typeId: "int",
        title: "Get MoveSpeed",
      });
    }
  });
});

describe("duplicateAnimGraphVariable", () => {
  it("copies a variable right after it with a fresh id, the next free name and its own default value", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "var-1", name: "Aim", typeId: "vec3", defaultValue: [1, 2, 3] },
      { id: "var-2", name: "Aim 2", typeId: "bool", defaultValue: false },
      { id: "var-3", name: "Speed", typeId: "float", defaultValue: 4 },
    ];
    const result = duplicateAnimGraphVariable(doc, "var-1")!;
    expect(result.id).toBe("var-4");
    expect(result.doc.variables.map((variable) => [variable.id, variable.name])).toEqual([
      ["var-1", "Aim"], ["var-4", "Aim 3"], ["var-2", "Aim 2"], ["var-3", "Speed"],
    ]);
    expect(result.doc.variables[1]).toEqual({ id: "var-4", name: "Aim 3", typeId: "vec3", defaultValue: [1, 2, 3] });
    (result.doc.variables[1]!.defaultValue as number[])[0] = 9;
    expect(doc.variables[0]!.defaultValue).toEqual([1, 2, 3]);
    expect(duplicateAnimGraphVariable(doc, "gone")).toBeNull();
  });
});

describe("animGraphDocumentDiagnostics", () => {
  it.each(["3d", "2d"] as const)("checks a %s state graph's wires and Enums as far as its output reads them", (dimension) => {
    const doc = createDefaultAnimGraph("Loco", { dimension });
    doc.variables = [
      { id: "name", name: "Name", typeId: "string", defaultValue: "" },
      { id: "stance", name: "Stance", typeId: "enum", defaultValue: "" },
    ];
    const state = doc.stateMachine.states[0]!, position = { x: 0, y: 0 };
    const player = state.stateGraph.nodes.find((node) => node.type.endsWith("Player"))!;
    const get = (id: string, variableName: string, typeId: string) => ({ id: `get-${id}`, type: "variables.get", position, data: { variableId: id, variableName, implicitSelf: true, typeId } });
    // Stance is read by nothing: like a leftover node of any script, it is not checked.
    state.stateGraph.nodes.push(get("name", "Name", "string"), get("stance", "Stance", "enum"));
    state.stateGraph.edges.push({ id: "rate", source: "get-name", sourceHandle: "value", target: player.id, targetHandle: "playRate" });
    const rows = () => animGraphDocumentDiagnostics(doc, { documentId: "loco", path: "loco", dimension, catalog: [], schemas: { enums: {}, structs: {}, dataDefinitions: {} }, dataAssets: [] })
      .filter((row) => row.graphId === `loco:pose-state:${state.id}`).map((row) => [row.severity, row.code, row.nodeId]);
    expect(rows()).toEqual([["error", "type.mismatch", player.id]]);
    state.stateGraph.edges.find((edge) => edge.id === "rate")!.source = "get-stance";
    expect(rows()).toEqual(expect.arrayContaining([["error", "type.mismatch", player.id], ["error", "type.unbound_enum", "get-stance"]]));
    state.stateGraph.edges = state.stateGraph.edges.filter((edge) => edge.id !== "rate");
    expect(rows()).toEqual([]);
  });
});

describe("animScriptRows", () => {
  it("leaves a variable's declaration to the State Machine's checks and keeps the row of a node that uses it", () => {
    const members = animGraphMembersFromVariables([{ id: "var-stance", name: "Stance", typeId: "enum", defaultValue: "" }]);
    const position = { x: 0, y: 0 };
    const graph = {
      members,
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position, data: {} },
        { id: "set-stance", type: "variables.set", position, data: { variableId: "var-stance", variableName: "Stance", typeId: "enum" } },
      ],
      edges: [{ id: "exec", source: "begin", sourceHandle: "execOut", target: "set-stance", targetHandle: "execIn" }],
    };
    const all = validateSerializedGraph(withoutVariableDefaults(graph), {
      assetGuid: "loco", graphId: "loco", enums: {}, structs: {},
      members: [{ id: "var-stance", name: "Stance", kind: "variable", classId: "AnimGraph", typeId: "enum" }],
    })
      .filter((row) => row.code === "type.unbound_enum");
    expect(all.some((row) => row.memberId === "var-stance" && !row.nodeId)).toBe(true);
    const own = animScriptRows(all);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((row) => row.nodeId === "set-stance")).toBe(true);
  });
});
