import { describe, expect, it } from "vitest";
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { hydrateSerializedGraphForEditor } from "./graph-validation";

const registry = createDefaultNodeRegistry();
type Node = SerializedGraph["nodes"][number];
type Pin = { id: string; soft?: boolean };
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const variable = (id: string, name: string, extra: Partial<GraphClassMember> = {}): GraphClassMember =>
  ({ id, kind: "variable", name, typeId: "asset", typeClassId: "Audio", ...extra });
const access = (id: string, type: string, member: GraphClassMember, extra: Record<string, unknown> = {}) =>
  node(id, type, { variableName: member.name, variableId: member.id, scope: "member", implicitSelf: true, typeId: member.typeId,
    typeClassId: member.typeClassId, ...(member.container ? { container: member.container } : {}), ...extra });

const SOFT = variable("var-soft", "Soft Cue", { loading: "soft" });
const HARD = variable("var-hard", "Hard Cue");
const SOFT_LIST = variable("var-list", "Soft Cues", { loading: "soft", container: "array" });
const SOFT_NUMBER: GraphClassMember = { id: "var-number", kind: "variable", name: "Count", typeId: "int", loading: "soft" };
/** Hero declares a Soft Class variable; Champion is a Hero. */
const otherClassGraphs: Record<string, SerializedGraph> = {
  Hero: { nodes: [], edges: [], members: [variable("var-boss", "Boss", { typeId: "class", typeClassId: "Enemy", loading: "soft" })] },
  Champion: { nodes: [], edges: [], members: [] },
};
const parents: Record<string, string> = { Hero: "Actor", Champion: "Hero" };

function softPins(graph: SerializedGraph): Record<string, string[]> {
  const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
    classId: "Spawner", parentOf: (id) => parents[id] ?? null, otherClassGraphs,
  });
  return Object.fromEntries(hydrated.nodes.map((entry) => [
    entry.id, (entry.data.__pins as Pin[]).filter((pin) => pin.soft === true).map((pin) => pin.id),
  ]));
}

describe("Soft pins", () => {
  it("flags the value pins of Get and Set nodes of a Soft asset variable, an Array of them included, and never a Hard one's", () => {
    expect(softPins({
      members: [SOFT, HARD, SOFT_LIST, SOFT_NUMBER],
      nodes: [
        access("get-soft", "variables.get", SOFT),
        access("get-hard", "variables.get", HARD),
        access("set-soft", "variables.set", SOFT),
        access("set-hard", "variables.set", HARD),
        access("get-list", "variables.get", SOFT_LIST),
        // Loading means nothing on a non-reference variable.
        access("get-number", "variables.get", SOFT_NUMBER),
      ],
      edges: [],
    })).toEqual({
      "get-soft": ["value"],
      "get-hard": [],
      "set-soft": ["value", "out"],
      "set-hard": [],
      "get-list": ["value"],
      "get-number": [],
    });
  });

  it("flags another Class's inherited Soft Class variable read through a Target", () => {
    const boss = otherClassGraphs.Hero!.members![0]!;
    expect(softPins({
      members: [],
      nodes: [access("get-boss", "variables.get", boss, { implicitSelf: false, classId: "Champion" })],
      edges: [],
    })).toEqual({ "get-boss": ["value"] });
  });

  it("flags the field pins of a Soft Structure field on Make and Break", () => {
    const fields = [
      { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" as const },
      { id: "skin", name: "Skin", typeId: "asset", typeClassId: "Texture" },
    ];
    const hydrated = hydrateSerializedGraphForEditor({
      nodes: [node("make", "struct.make", { structGuid: "kit" }), node("break", "struct.break", { structGuid: "kit" })],
      edges: [],
    }, registry, { structs: { kit: { name: "Kit", fields } } });
    const soft = (id: string) => (hydrated.nodes.find((entry) => entry.id === id)!.data.__pins as Array<Pin & { name: string }>)
      .filter((pin) => pin.soft === true).map((pin) => pin.name);
    expect(soft("make")).toEqual(["Mesh"]);
    expect(soft("break")).toEqual(["Mesh"]);
  });
});
