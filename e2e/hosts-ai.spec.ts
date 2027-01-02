import { expect, test } from "@playwright/test";
import { defaultPropertiesForClassId, type BehaviourTreeDocument, type BlackboardDocument, type BtAbortMode, type BtDecorator, type BtNode, type BtNodeKind } from "../packages/behaviour-tree/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createMeshComponent, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";
import { gameFrames, useExactFrames } from "./game-log";

const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`, TREE = "70000000-0000-4000-8000-000000000001", BOARD = "70000000-0000-4000-8000-000000000002";

const node = (id: string, kind: BtNodeKind, classId: string, properties: Record<string, unknown> = {}, extra: Partial<BtNode> = {}): BtNode =>
  ({ id, kind, classId, children: [], decorators: [], services: [], properties: { ...defaultPropertiesForClassId(classId), ...properties }, ...extra });
const decorator = (id: string, classId: string, properties: Record<string, unknown>, abortMode: BtAbortMode): BtDecorator => ({ id, classId, abortMode, properties });
/** Tells where the tree is: the running branch writes it before each task. */
const step = (value: number) => node(`step-${value}`, "task", "bt.task.setBlackboard", { key: "step", value });
/** Patrols to a point, waits, and walks to a point that no way leads to; an alarm aborts that and sends it elsewhere. */
const tree: BehaviourTreeDocument = { name: "Guard Tree", rootId: "root", blackboardGuid: BOARD, nodes: [
  node("root", "selector", "bt.composite.selector", {}, { children: ["alarmed", "patrol", "idle"] }),
  node("alarmed", "sequence", "bt.composite.sequence", {}, { children: ["step-10", "answer", "step-11", "listen", "calm"], decorators: [decorator("heard", "bt.decorator.blackboardIsSet", { key: "alarm" }, "both")] }),
  step(10), node("answer", "task", "bt.task.moveTo", { destination: { x: 0, y: 0, z: 300 }, acceptRadius: 50 }), step(11), node("listen", "task", "bt.task.wait", { durationMs: 200 }),
  node("calm", "task", "bt.task.setBlackboard", { key: "alarm", value: false }),
  node("patrol", "sequence", "bt.composite.sequence", {}, { children: ["step-1", "walk", "step-2", "rest", "step-3", "away"], services: [{ id: "watch", classId: "Watch", intervalMs: 250, randomDeviationMs: 0, properties: {} }] }),
  step(1), node("walk", "task", "bt.task.moveTo", { destination: { x: 200, y: 0, z: 0 }, acceptRadius: 50 }), step(2), node("rest", "task", "bt.task.wait", { durationMs: 300 }),
  step(3), node("away", "task", "bt.task.moveTo", { destination: { x: 3000, y: 0, z: 0 }, acceptRadius: 50 }),
  node("idle", "sequence", "bt.composite.sequence", {}, { children: ["step-4", "sleep"], decorators: [decorator("short", "bt.decorator.timeLimit", { durationMs: 500 }, "none")] }),
  step(4), node("sleep", "task", "bt.task.wait", { durationMs: 5000 }),
] };
const board: BlackboardDocument = { name: "Guard Board", keys: [
  { name: "step", type: { kind: "int" }, defaultValue: 0 }, { name: "alarm", type: { kind: "bool" }, defaultValue: false }, { name: "watched", type: { kind: "int" }, defaultValue: 0 }] };

const LAST = 900;
/** From the tick after the NavMesh is there: makes the walkers, and tells each tick where all are. */
const DIRECT = `
const game = (globalThis.__game ??= { ready: false, tick: 0, said: [] });
if (!game.ready || game.tick >= ${LAST}) return;
const tick = ++game.tick, one = (name) => ctx.getAllActorsOfClass(name)[0];
if (tick === 1) for (const [name, z] of [["Guard", 0], ["Runner", -200], ["Turner", -300], ["Loser", -400]]) ctx.spawnActor(name, { position: { x: -300, y: 0, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
const go = (name, as, x, z) => {
  const result = ctx.waitMoveTo(ctx.moveTo(one(name), { x, y: 0, z }, true));
  Promise.resolve(result).then((how) => say("move", as + " " + how + " at " + game.tick));
};
const brain = one("Guard")?.components.find((part) => part.classId === "BehaviourTreeComponent");
if (tick === 5) { go("Runner", "runner", 300, -200); go("Turner", "turner", 300, -300); go("Loser", "loser", 3000, -400); }
if (tick === 60) go("Turner", "turned", -300, -300);
if (tick === 90) ctx.stopMovement(one("Turner"));
if (tick === 260) ctx.setBlackboardValue(brain, "alarm", true);
const place = (name) => { const actor = one(name); return actor ? [actor.transform.position.x, actor.transform.position.z].map((value) => Math.round(value * 10) / 10 + 0) : null; };
say("tick", { tick, step: brain && ctx.getBlackboardValue(brain, "step"), watched: brain && ctx.getBlackboardValue(brain, "watched"), at: ["Guard", "Runner", "Turner", "Loser"].map(place) });
if (tick === ${LAST}) say("done", "yes");`;

const at = (position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) => ({ ...identitySerializedTransform(), position, scale });
const part = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId, properties, parentId: null, transform: identitySerializedTransform() });
const walker = (index: number, extra: SerializedComponent[] = []) => ({ guid: guid(index), graph: { nodes: [], edges: [], components: [part("agent", "NavAgentComponent", { maxSpeed: 300, maxAcceleration: 800 }), ...extra] } });
const floor = (id: string, x: number): SerializedActor => createActor(id, id, { transform: at([x, -25, 0], [10, 0.5 / 1.5, 10]), components: [createMeshComponent(`${id}-mesh`, "box")] });

test("a Behaviour Tree and Move To do the same at the same ticks in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  await useExactFrames(page);
  const found = await inEveryHost(page, {
    trusts: ["Nav", "Recorder", "Watch"],
    classes: {
      Recorder: { guid: guid(1), dependencies: [2, 3, 4, 5].map(guid), graph: { ...onEvent("flow.event.tick", DIRECT),
        members: ["Guard", "Runner", "Turner", "Loser"].map((name) => ({ id: name, kind: "variable" as const, name: `${name} Class`, typeId: "class", typeClassId: "Actor", defaultValue: name })) } },
      Guard: { ...walker(2, [part("brain", "BehaviourTreeComponent", { treeGuid: TREE })]), dependencies: [TREE] },
      Runner: walker(3), Turner: walker(4), Loser: walker(5),
      Nav: { guid: guid(6), graph: onEvent("flow.event.navigationGenerationFinished", "(globalThis.__game ??= { ready: false, tick: 0 }).ready = true;") },
      Watch: { guid: guid(7), parentClass: "BTService", graph: onEvent("bt.event.tick", 'ctx.setBlackboard("watched", ctx.getBlackboard("watched") + 1);') },
    },
    actors: [createActor("recorder", "Recorder", { classId: "Recorder" }), createActor("nav", "Nav", { classId: "Nav" }), floor("Ground", 0), floor("Island", 3000),
      createActor("navmesh", "NavMesh", { components: [part("navmesh-c", "NavMeshComponent", { type: "dynamic" })] })],
    files: async (versions) => ({
      "assets/GuardTree.bt.hasset": await encodeAssetDocument({ guid: TREE, name: "Guard Tree", type: "BehaviourTree", version: versions.currentVersion("BehaviourTree"), payload: tree as unknown as Record<string, unknown> }, { dependencies: [BOARD, guid(7)] }),
      "assets/GuardBoard.blackboard.hasset": await encodeAssetDocument({ guid: BOARD, name: "Guard Board", type: "Blackboard", version: versions.currentVersion("Blackboard"), payload: board as unknown as Record<string, unknown> }),
    }),
  }, async (host) => {
    await expect(host.said("done")).toBeVisible({ timeout: 90_000 });
    const prints = (await gameFrames(host)).flatMap((frame) => frame.prints);
    return { ticks: prints.flatMap((line) => line.startsWith("tick: ") ? [JSON.parse(line.slice(6)) as { tick: number; step: number; watched: number; at: Array<[number, number] | null> }] : []),
      moves: prints.filter((line) => line.startsWith("move: ")) };
  });
  const { ticks, moves } = found.Play, at = (tick: number) => ticks[tick - 1]!;
  expect(moves).toEqual(["move: turner Aborted at 60", "move: turned Aborted at 90", "move: runner Success at 122", "move: loser Failed at 267"]);
  // Each step of the tree at its tick. The alarm of tick 260 aborts the walk in the next one, and the tree starts over once it has been answered.
  // No way leads to the last point, so that walk fails where the floor ends. The next branch has half a second by its Time Limit.
  expect(ticks.flatMap(({ tick, step }, index) => index > 0 && step !== ticks[index - 1]!.step ? [[tick, step]] : [])).toEqual([[2, 1], [107, 2], [124, 3], [261, 10], [412, 11], [425, 1], [499, 2], [516, 3], [721, 4], [751, 1], [887, 2]]);
  // The service runs as its branch starts and every quarter of a second after that, and not in the other branch.
  expect(ticks.flatMap(({ tick, watched }, index) => index > 0 && tick < 430 && watched !== ticks[index - 1]!.watched ? [tick] : [])).toEqual([2, 18, 33, 48, 63, 78, 93, 108, 123, 138, 153, 168, 183, 198, 213, 228, 243, 258, 425]);
  // Within Accept Radius of its point as Move To succeeds, and where it was told to stop.
  expect(Math.hypot(at(107).at[0]![0] - 200, at(107).at[0]![1])).toBeLessThan(50);
  expect(Math.hypot(at(412).at[0]![0], at(412).at[0]![1] - 300)).toBeLessThan(50);
  expect(at(900).at[2]).toEqual(at(150).at[2]);
  expectAlike(found);
});
