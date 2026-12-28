import { describe, expect, it } from "vitest";
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import { callFn, callParent, fnMember, getVar, inheritedEvent } from "../testing/class-model-kit";
import { reparentLostUses } from "./reparent-impact";

const HEALTH: GraphClassMember = { id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 };
const ROOT_NAME: GraphClassMember = { id: "var-title", kind: "variable", name: "Title", typeId: "string" };
const HEAL = fnMember("fn-heal", "Heal", [], { overridable: true });
const HURT: GraphClassMember = { id: "ev-hurt", kind: "event", name: "Hurt", pins: [] };
const graphOf = (members: GraphClassMember[] = [], rest: Partial<SerializedGraph> = {}): SerializedGraph => ({ nodes: [], edges: [], members, ...rest });
const parents: Record<string, string> = { Hero: "Fighter", Fighter: "Unit", Medic: "Unit", Unit: "Actor", Actor: "Object" };
const classGraphs = { Unit: graphOf([ROOT_NAME]), Fighter: graphOf([HEALTH, HEAL, HURT]), Medic: graphOf() };
const lost = (graph: SerializedGraph, newParentId: string, parentId = "Fighter") =>
  reparentLostUses({ classId: "Hero", graph, parentId, newParentId, classGraphs, parentOf: (id) => parents[id] });

describe("reparentLostUses", () => {
  it("counts nodes, overrides, events and Class Defaults of members only the old parent has", () => {
    const hero = graphOf([fnMember("fn-own", "Heal", [], { overrides: { classId: "Fighter", memberId: HEAL.id } } as Partial<GraphClassMember>)], {
      nodes: [
        getVar("get", HEALTH, "Fighter"), callFn("call", HEAL, "Fighter"),
        inheritedEvent("hurt", "Hurt", HURT.id), callParent("parent", "flow.event.custom", { eventId: HURT.id, eventName: "Hurt" }),
      ],
      classDefaults: { [HEALTH.id]: 50 },
    });
    expect(lost(hero, "Medic")).toBe(6);
    expect(lost(hero, "Unit")).toBe(6);
  });

  it("counts nothing for members both parents have, or a Class that uses none", () => {
    const shared = graphOf([], { nodes: [getVar("get", ROOT_NAME, "Unit")], classDefaults: { [ROOT_NAME.id]: "Sir" } });
    expect(lost(shared, "Medic")).toBe(0);
    expect(lost(shared, "Actor")).toBe(2);
    expect(lost(graphOf(), "Actor")).toBe(0);
  });
});
