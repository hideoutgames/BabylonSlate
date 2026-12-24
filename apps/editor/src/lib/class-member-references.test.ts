import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { classMemberReferenceTargets, type ClassMemberReferenceRow } from "./class-member-references";
import { removeClassMember } from "./class-members";
import { countMemberReferences } from "./member-references";

type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown>): Node => ({ id, type, position: { x: 0, y: 0 }, data });

/** Hero, with every kind of own node that names each member, in the Event Graph and in the function Heal. */
const hero = (): SerializedGraph => ({
  members: [
    { id: "fn-jump", kind: "function", name: "Jump" },
    { id: "fn-heal", kind: "function", name: "Heal" },
    { id: "evt-hit", kind: "event", name: "On Hit" },
    { id: "disp-died", kind: "dispatcher", name: "On Died" },
    { id: "var-health", kind: "variable", name: "Health" },
    { id: "iface", kind: "interface", name: "Damageable", assetGuid: "damageable" },
  ],
  nodes: [
    node("evt-hit", "flow.event.custom", { name: "On Hit" }),
    node("evt-canvas", "flow.event.custom", { name: "On Land" }),
    node("call-jump", "functions.call", { memberId: "fn-jump" }),
    node("create-jump", "flow.delegate.create", { memberId: "fn-jump", memberKind: "function" }),
    node("call-hit", "flow.event.call", { memberId: "evt-hit" }),
    node("create-hit", "flow.delegate.create", { memberId: "evt-hit", memberKind: "event" }),
    node("call-canvas", "flow.event.call", { memberId: "evt-canvas" }),
    node("bind-died", "flow.dispatcher.bind", { memberId: "disp-died" }),
    node("get-health", "variables.get", { variableId: "var-health" }),
    node("self-damage", "interface.call", { interfaceGuid: "damageable", methodId: "damage", implicitSelf: true }),
    node("other-damage", "interface.call", { interfaceGuid: "damageable", methodId: "damage" }),
  ],
  edges: [{ id: "wire", source: "create-hit", sourceHandle: "event", target: "bind-died", targetHandle: "event" }],
  functionGraphs: {
    "fn-heal": {
      nodes: [
        node("heal-jump", "functions.call", { memberId: "fn-jump" }),
        node("heal-hit", "flow.event.call", { memberId: "evt-hit" }),
        node("heal-damage", "interface.call", { interfaceGuid: "damageable", methodId: "damage", implicitSelf: true }),
      ],
      edges: [],
    },
  },
});
const nodeIds = (graph: SerializedGraph) =>
  [...graph.nodes, ...Object.values(graph.functionGraphs ?? {}).flatMap((slice) => slice.nodes)].map((entry) => entry.id);

describe("deleting a member that this Class's own nodes use", () => {
  it.each<[string, ClassMemberReferenceRow, string[]]>([
    ["a function", { kind: "function", name: "Jump", detail: "fn-jump" }, ["call-jump", "create-jump", "heal-jump"]],
    ["a custom event", { kind: "event", name: "On Hit", detail: "evt-hit" }, ["evt-hit", "call-hit", "create-hit", "heal-hit"]],
    ["a custom event with no member row", { kind: "event", name: "On Land", detail: "evt-canvas" }, ["evt-canvas", "call-canvas"]],
    ["an event dispatcher", { kind: "dispatcher", name: "On Died", detail: "disp-died" }, ["bind-died"]],
    ["a variable", { kind: "variable", name: "Health", detail: "var-health" }, ["get-health"]],
    ["a Script Interface", { kind: "interface", name: "Damageable", detail: "iface" }, ["self-damage", "heal-damage"]],
  ])("removes every reference the Delete dialog counts for %s, and nothing else", (_kind, row, removed) => {
    const before = hero();
    const { targets, deletedFunctionIds } = classMemberReferenceTargets(before, [row], { classId: "Hero" });
    const references = (content: SerializedGraph) => countMemberReferences(
      targets,
      [{ assetGuid: "hero", assetName: "Hero", isThisAsset: true, selfClassId: "Hero", content }],
      { deletedFunctionIds },
    ).total;
    expect(references(before)).toBe(removed.filter((id) => id !== row.detail).length);
    const after = removeClassMember(before, row.detail!, { classId: "Hero" });
    expect(references(after)).toBe(0);
    expect(nodeIds(before).filter((id) => !nodeIds(after).includes(id))).toEqual(removed);
    const kept = new Set(nodeIds(after));
    expect(after.edges.every((edge) => kept.has(edge.source) && kept.has(edge.target))).toBe(true);
  });

  const damageable = { id: "iface-2", kind: "interface" as const, name: "Damageable", assetGuid: "damageable" };
  it.each<[string, SerializedGraph, Parameters<typeof removeClassMember>[2]]>([
    ["another row", { ...hero(), members: [...hero().members!, damageable] }, { classId: "Hero" }],
    ["a parent", hero(), { classId: "Hero", parentOf: (id) => id === "Hero" ? "Creature" : null, parentGraphs: { Creature: { nodes: [], edges: [], members: [damageable] } } }],
  ])("keeps a Script Interface's calls while %s still implements it", (_kind, graph, context) => {
    const row: ClassMemberReferenceRow = { kind: "interface", name: "Damageable", detail: "iface" };
    expect(classMemberReferenceTargets(graph, [row], context!).targets).toEqual([]);
    const after = removeClassMember(graph, "iface", context);
    expect(after.members?.some((member) => member.id === "iface")).toBe(false);
    expect(nodeIds(after)).toEqual(nodeIds(graph));
  });
});
