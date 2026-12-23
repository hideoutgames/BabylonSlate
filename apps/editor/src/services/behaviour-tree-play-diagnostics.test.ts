import { describe, expect, it } from "vitest";
import { createDefaultBehaviourTree } from "@haptic/behaviour-tree";
import { behaviourTreePlayDiagnostics } from "./behaviour-tree-play-diagnostics";

const ASSETS = [
  { path: "assets/guard.hasset", header: { guid: "guard", type: "BehaviourTree" } },
  { path: "assets/idle.hasset", header: { guid: "idle", type: "BehaviourTree" } },
  { path: "assets/guard-keys.hasset", header: { guid: "guard-keys", type: "Blackboard" } },
  { path: "assets/hero.hasset", header: { guid: "hero", type: "Class" } },
];

/** Guard: a Set Blackboard on a key its Blackboard lacks; Idle: the default tree, clean. */
function contents(): Record<string, unknown> {
  const guard = createDefaultBehaviourTree("Guard");
  guard.blackboardGuid = "guard-keys";
  const task = guard.nodes.find((node) => node.id === "task")!;
  task.classId = "bt.task.setBlackboard";
  task.properties = { key: "Targt", value: true };
  return {
    "assets/guard.hasset": guard,
    "assets/idle.hasset": createDefaultBehaviourTree("Idle"),
    "assets/guard-keys.hasset": { keys: [{ name: "Target", type: { kind: "bool" } }] },
  };
}

describe("behaviourTreePlayDiagnostics", () => {
  const read = async (_kind: string, path: string) => contents()[path];

  it("checks each tree against its Blackboard and names the tree's asset and tab", async () => {
    expect((await behaviourTreePlayDiagnostics(ASSETS, read)).map((row) => [row.code, row.assetGuid, row.graphId, row.nodeId])).toEqual([
      ["bt.missing_blackboard_key", "assets/guard.hasset", "behaviour-tree:assets/guard.hasset", "task"],
    ]);
  });

  it("reports nothing for a clean tree", async () => {
    expect(await behaviourTreePlayDiagnostics(ASSETS.filter((asset) => asset.header.guid !== "guard"), read)).toEqual([]);
  });
});
