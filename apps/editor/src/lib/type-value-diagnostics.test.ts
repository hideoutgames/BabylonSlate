import { describe, expect, it } from "vitest";
import { storedTypeValueDiagnostics } from "./type-value-diagnostics";
import { runtimeValueContextFromAssets } from "./runtime-document-values";
import { classGraphFromHeaderPayload } from "./logic-graph-document";

const context = runtimeValueContextFromAssets([
  { guid: "team", type: "Enum", name: "Team", payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] } },
  { guid: "stats", type: "Structure", name: "Stats", payload: { kind: "structure", fields: [{ id: "f-power", name: "Power", typeId: "int" }] } },
  { guid: "board", type: "Blackboard", payload: { keys: [{ name: "Goal", type: { kind: "enumRef", guid: "team" } }] } },
], classGraphFromHeaderPayload);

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
    ];
    expect(storedTypeValueDiagnostics(documents, context).map((entry) => [entry.severity, entry.code, entry.assetGuid, entry.message])).toEqual([
      ["warning", "enum.missing_member", "assets/Board.hasset", "Board holds an Enum value: Team no longer has the member this value was for. Choose another member; the game uses the first member"],
      ["warning", "enum.missing_member", "assets/Cut.hasset", "Cut holds an Enum value: Team no longer has the member this value was for. Choose another member; the game uses the first member"],
    ]);
  });

  it("warns about a Structure value with a deleted field's key and one a retyped field no longer takes, by display names", () => {
    const documents = [
      { type: "Blackboard", path: "assets/Loadout.hasset", name: "Loadout", graphId: "blackboard:assets/Loadout.hasset",
        payload: { keys: [{ name: "Best", type: { kind: "structRef", guid: "stats" }, defaultValue: { "f-power": 2, "f-gone": 1 } },
          { name: "Worst", type: { kind: "structRef", guid: "stats" }, defaultValue: { "f-power": "high" } }] } },
    ];
    expect(storedTypeValueDiagnostics(documents, context).map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
      ["warning", "struct.missing_field", "Loadout holds a Stats value with a field Stats no longer has. The game ignores it; set the value again to clear it"],
      ["warning", "struct.value_type_mismatch", "Loadout holds a Stats value whose Power \"high\" no longer fits the field's type; the game uses the field's default"],
    ]);
  });
});
