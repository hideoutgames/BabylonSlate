import { describe, expect, it } from "vitest";
import type { HassetHeader, IndexedAsset } from "@haptic/assets";
import { createDefaultBehaviourTree } from "@haptic/behaviour-tree";
import { behaviourTreeClasses } from "../lib/behaviour-tree-classes";
import { behaviourTreeGameDiagnostics } from "./behaviour-tree-game-diagnostics";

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

const classAsset = (path: string, name: string, parentClass: string) =>
  ({ path, header: { guid: path, type: "Class", name, parentClass, payload: {} } as unknown as HassetHeader }) as IndexedAsset;

describe("behaviourTreeGameDiagnostics", () => {
  const read = async (_kind: string, path: string) => contents()[path];

  it("checks each tree against its Blackboard and names the tree's asset and tab", async () => {
    expect((await behaviourTreeGameDiagnostics(ASSETS, read, behaviourTreeClasses([]))).map((row) => [row.code, row.assetGuid, row.graphId, row.nodeId])).toEqual([
      ["bt.missing_blackboard_key", "assets/guard.hasset", "behaviour-tree:assets/guard.hasset", "task"],
    ]);
  });

  it("reports nothing for a clean tree", async () => {
    expect(await behaviourTreeGameDiagnostics(ASSETS.filter((asset) => asset.header.guid !== "guard"), read, behaviourTreeClasses([]))).toEqual([]);
  });

  it("reports a tree's custom task whose Class the project lacks", async () => {
    const tree = createDefaultBehaviourTree("Dig");
    tree.nodes.find((node) => node.id === "task")!.classId = "BTTask_Dig";
    const assets = [{ path: "assets/dig.hasset", header: { guid: "dig", type: "BehaviourTree" } }];
    const entry = (path: string) => classAsset(path, "BTTask_Dig", "BTTask");
    const codes = async (classes: ReturnType<typeof entry>[]) =>
      (await behaviourTreeGameDiagnostics(assets, async () => tree, behaviourTreeClasses(classes))).map((row) => row.code);
    expect(await codes([])).toEqual(["bt.missing_class"]);
    expect(await codes([entry("assets/BTTask_Dig.class.hasset")])).toEqual([]);
  });

  /** The messages for the default tree with its task, a decorator and a service of these Classes. */
  const messagesFor = async (classes: IndexedAsset[], [task, decorator, service]: readonly [string, string, string]) => {
    const tree = createDefaultBehaviourTree("Guard");
    Object.assign(tree.nodes.find((node) => node.id === "task")!, {
      classId: task, children: ["gone"],
      decorators: [{ id: "d", classId: decorator, abortMode: "none", properties: {} }], services: [{ id: "s", classId: service, intervalMs: 500, randomDeviationMs: 0, properties: {} }],
    });
    return (await behaviourTreeGameDiagnostics([ASSETS[0]!], async () => tree, behaviourTreeClasses(classes))).map((row) => row.message);
  };

  it("calls a custom node by its Class's name, as its editor does", async () => {
    const messages = await messagesFor([classAsset("assets/Gate_c477a4.class.hasset", "日本 Gate", "BTTask"), classAsset("assets/Night_2.class.hasset", "Night", "BTDecorator"), classAsset("assets/Look.class.hasset", "Look", "BTService")],
      ["Gate_c477a4", "Night_2", "Look"]);
    expect(messages).toEqual([expect.stringMatching(/^日本 Gate is a task, so it cannot have children/), expect.stringMatching(/^日本 Gate lists a child that no longer exists/)]);
  });

  it("reports a node, decorator or service whose Class is of another kind, and names the one of that name that fits", async () => {
    const classes = [
      classAsset("assets/Enemy.class.hasset", "Enemy", "Actor"), classAsset("assets/tasks/Enemy_2.class.hasset", "Enemy", "Chase"), classAsset("assets/tasks/Chase.class.hasset", "Chase", "BTTask"),
      classAsset("assets/Look.class.hasset", "Look", "BTService"),
    ];
    // The tree holds a name: it is the ID of the Actor, which runs as no task.
    expect((await messagesFor(classes, ["Enemy", "Look", "Actor"])).filter((message) => message.startsWith("The Class of"))).toEqual([
      "The Class of Enemy is Enemy (Content), which is not based on BTTask. Choose Enemy (Content/tasks) instead.",
      "The Class of Look (decorator) is Look (Content), which is not based on BTDecorator. Delete it from the tree, or choose another Class.",
      "The Class of Actor (service) is Actor, which is not based on BTService. Delete it from the tree, or choose another Class.",
    ]);
    expect((await messagesFor([...classes, classAsset("assets/Night.class.hasset", "Night", "BTDecorator")], ["Enemy_2", "Night", "Look"])).filter((message) => message.startsWith("The Class of"))).toEqual([]);
  });
});
