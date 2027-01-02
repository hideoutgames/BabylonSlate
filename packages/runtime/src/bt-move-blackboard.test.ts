import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import type { BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE } from "@haptic/core";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;
import { initNavigation, mergeNavBakeMeshes } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { followBehaviourTree, writeRunningBlackboards } from "./behaviour-tree-test-fixtures";
import { createInProcessRuntime } from "./driver";

describe("Move to Blackboard Key", () => {
  let bytes: Uint8Array;
  const runtimes: ReturnType<typeof createInProcessRuntime>[] = [];

  beforeAll(async () => {
    await initNavigation();
    bytes = await generateNavMesh({
      positions: [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10].map((value) => value * M),
      indices: [0, 3, 2, 0, 2, 1],
    });
  });

  afterEach(() => {
    for (const runtime of runtimes.splice(0)) runtime.stop();
  });

  async function setup(value: unknown, override?: unknown, navmesh = bytes) {
    const commands: CommandMessage[] = [];
    const tree: BehaviourTreeDocument = {
      name: "Follow Target",
      rootId: "move",
      blackboardGuid: "board",
      nodes: [{
        id: "move", kind: "task", classId: "BTTask_MoveToBlackboardKey",
        children: [], decorators: [], services: [],
        properties: { key: "target", acceptRadius: 0.7 * M },
      }],
    };
    const runtime = createInProcessRuntime({
      seed: 1, dt: 1 / 30, maxActors: 8,
      onCommand: (command) => commands.push(command),
      playScene: {
        name: "Blackboard Navigation", viewportMode: "3d",
        settings: createDefaultSceneSettings(), folders: [],
        actors: [
          createActor("guard", "Guard", {
            transform: { position: [-4 * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            components: [
              { id: "nav", classId: "NavAgentComponent", properties: { radius: 0.5 * M, height: 2 * M, maxSpeed: 3.5 * M } },
              { id: "bt", classId: "BehaviourTreeComponent", properties: override === undefined
                ? { treeGuid: "tree" }
                : { treeGuid: "tree", blackboardGuid: "override" } },
            ],
          }),
          createActor("parent", "Parent", {
            transform: { position: [3 * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          }),
          createActor("target", "Target", {
            parentId: "parent",
            transform: { position: [M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            components: [
              {
                id: "anchor", classId: "MeshComponent", properties: {},
                transform: { position: [0.5 * M, 1.5 * M, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] },
              },
              {
                id: "point", classId: "MeshComponent", parentId: "anchor", properties: {},
                transform: { position: [0.25 * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
              },
            ],
          }),
        ],
      },
      behaviourTrees: { tree },
      blackboards: {
        board: { name: "Targets", keys: [{ name: "target", type: { kind: "vec3" }, defaultValue: value }] },
        override: { name: "Override", keys: [{ name: "target", type: { kind: "vec3" }, defaultValue: override }] },
      },
    });
    runtimes.push(runtime);
    await runtime.loadNavMesh(navmesh);
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree");
    return { runtime, commands };
  }

  it.each([
    { name: "Vector", value: { x: 4 * M, y: 0, z: 0 } },
    { name: "Vector 2D", value: { x: 4 * M, y: 0 } },
  ])("navigates to a $name default from the tree's linked Blackboard", async ({ value }) => {
    const { runtime, commands } = await setup(value);
    for (let i = 0; i < 120; i += 1) runtime.tick();
    expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeGreaterThan(3.2 * M);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "success" });
  });

  it("honors the component's Blackboard override", async () => {
    const { runtime } = await setup({ x: 4 * M, y: 0, z: 0 }, { x: -7 * M, y: 0, z: 0 });
    for (let i = 0; i < 90; i += 1) runtime.tick();
    expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeLessThan(-6.2 * M);
  });

  it.each([
    { kind: "actor", reference: "target", minimumX: 3.2 * M },
    { kind: "component", reference: 'ctx.getComponentById(target, "point")', minimumX: 4.2 * M },
  ])("uses a live $kind target spawned by its service in the same tick", async ({ reference, minimumX }) => {
    const { runtime, commands } = await setup(null);
    await runtime.loadScripts([
      {
        assetGuid: "spawned-target", classId: "SpawnedTarget", parentClassId: "Actor",
        source: "", anchors: [], entryPoints: [],
        components: [{
          id: "point", classId: "MeshComponent", properties: {},
          transform: { position: [M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        }],
      },
      {
        assetGuid: "spawn-service", classId: "SpawnTargetService", parentClassId: "BTService",
        anchors: [], entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }],
        source: `export function onBtTick(ctx) {
          if (ctx.getBlackboard("target")) return;
          const target = ctx.spawnActor("SpawnedTarget", { position: { x: ${4 * M}, y: 0, z: 0 } });
          ctx.setBlackboard("target", ${reference});
        }`,
      },
    ]);
    runtime.registerBehaviourTree("tree", {
      name: "Spawn And Follow", rootId: "move", blackboardGuid: "board",
      nodes: [{
        id: "move", kind: "task", classId: "BTTask_MoveToBlackboardKey",
        children: [], decorators: [], properties: { key: "target", acceptRadius: 0.7 * M },
        services: [{
          id: "spawn", classId: "SpawnTargetService", intervalMs: 0,
          randomDeviationMs: 0, properties: {},
        }],
      }],
    });
    runtime.tick();
    expect(runtime.getWorld().getActors().some((actor) => actor.classId === "SpawnedTarget")).toBe(true);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "running" });
    for (let i = 0; i < 120; i += 1) runtime.tick();
    expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeGreaterThan(minimumX);
  });

  it("follows a live component reference in world space and records safe reference telemetry", async () => {
    const { runtime, commands } = await setup(null);
    const target = runtime.getWorld().findActor("target")!;
    const point = target.components.find((component) => component.sourceId === "point" || component.guid === "point")!;
    runtime.registerBlackboard("board", {
      name: "Targets", keys: [{ name: "target", type: { kind: "objectRef", classId: "Object" }, defaultValue: point }],
    });
    runtime.executeConsoleCommand("snapshot start");
    for (let i = 0; i < 20; i += 1) runtime.tick();
    target.transform.position.x = 3 * M;
    for (let i = 0; i < 180; i += 1) runtime.tick();
    expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeGreaterThan(6.2 * M);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({
      status: "success", blackboard: { target: { guid: point.guid, classId: "MeshComponent" } },
    });
    runtime.executeConsoleCommand("snapshot stop");
    const trace = runtime.stopTrace()!;
    expect(() => JSON.stringify(trace)).not.toThrow();
  });

  it("stops and fails when the referenced actor is destroyed", async () => {
    const { runtime, commands } = await setup(null);
    const target = runtime.getWorld().findActor("target")!;
    runtime.registerBlackboard("board", {
      name: "Targets", keys: [{ name: "target", type: { kind: "objectRef", classId: "Actor" }, defaultValue: target }],
    });
    for (let i = 0; i < 20; i += 1) runtime.tick();
    const stoppedAt = runtime.getWorld().findActor("guard")!.transform.position.x;
    expect(stoppedAt).toBeGreaterThan(-3.5 * M);
    runtime.getWorld().destroyActor(target.guid);
    for (let i = 0; i < 60; i += 1) runtime.tick();
    const brakedAt = runtime.getWorld().findActor("guard")!.transform.position.x;
    expect(brakedAt).toBeLessThan(3 * M);
    for (let i = 0; i < 60; i += 1) runtime.tick();
    expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeCloseTo(brakedAt, 1);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "failure" });
  });

  it.each([null, true, { x: 4 * M, y: NaN, z: 0 }, { guid: "missing", classId: "Actor" }])(
    "fails safely for invalid or unset target %j", async (value) => {
      const { runtime, commands } = await setup(value);
      for (let i = 0; i < 10; i += 1) runtime.tick();
      expect(runtime.getWorld().findActor("guard")!.transform.position.x).toBeCloseTo(-4 * M);
      expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "failure" });
    },
  );

  describe("when no way leads to the destination", () => {
    const quad = (from: number, to: number, y = 0) => ({ positions: [from, y, -3, to, y, -3, to, y, 3, from, y, 3].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1] });
    const ends = (commands: CommandMessage[]) => commands.flatMap((command) => command.type === "btState" && command.status !== "running" ? [command.status] : []);

    it.each([
      ["on another island, once the actor stands at the edge of its own", [quad(-10, -1), quad(1, 10)], { x: 4, y: 0, z: 0 }, -1],
      ["on a floor above the actor, which already stands under it", [quad(-10, -1), quad(-10, -1, 4)], { x: -4, y: 4, z: 0 }, -4],
      ["a little off the edge of its ground, farther than Accept Radius", [quad(-10, -1), quad(-0.6, 10)], { x: -0.3, y: 0, z: 0 }, -1],
    ] as const)("fails %s", async (_where, floors, to, stands) => {
      const { runtime, commands } = await setup({ x: to.x * M, y: to.y * M, z: to.z * M }, undefined, await generateNavMesh(mergeNavBakeMeshes([...floors])));
      let ticks = 0;
      while (ticks < 300 && !ends(commands).length) { runtime.tick(); ticks++; }
      expect(ends(commands)).toEqual(["failure"]);
      const { x } = runtime.getWorld().findActor("guard")!.transform.position;
      expect(Math.abs(x - stands * M)).toBeLessThan(0.9 * M);
      // It has no reason to wait longer than half a second after it stands.
      expect(ticks).toBeLessThan(150);
      expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.code] : [])).toEqual(["nav.unreachable"]);
    });
  });

  describe("when something else ends the walk of a running task", () => {
    const statuses = (commands: CommandMessage[]) => commands.flatMap((command) => command.type === "btState" ? [command.status] : []);
    const x = (runtime: ReturnType<typeof createInProcessRuntime>) => runtime.getWorld().findActor("guard")!.transform.position.x;

    it.each(["Stop Movement", "a graph Move to"] as const)("fails on %s, so the tree goes on and can send the actor again", async (what) => {
      const { runtime, commands } = await setup({ x: 4 * M, y: 0, z: 0 });
      for (let i = 0; i < 20; i += 1) runtime.tick();
      // The control: undisturbed, it has only been running.
      expect(new Set(statuses(commands))).toEqual(new Set(["running"]));
      if (what === "Stop Movement") runtime.stopNavAgent("guard");
      else expect(runtime.setNavAgentTarget("guard", { x: -7 * M, y: 0, z: 0 })).toBe(true);
      runtime.tick();
      expect(statuses(commands).at(-1)).toBe("failure");
      for (let i = 0; i < 150; i += 1) runtime.tick();
      expect(statuses(commands)).toContain("success");
      expect(x(runtime)).toBeGreaterThan(3.2 * M);
    });

    it("leaves a graph's Move to alone when the branch of the task it replaced is aborted", async () => {
      const { runtime } = await setup({ x: 4 * M, y: 0, z: 0 });
      const plain = { children: [], decorators: [], services: [], properties: {} };
      const tree: BehaviourTreeDocument = {
        name: "Alert", rootId: "root", blackboardGuid: "board",
        nodes: [
          { ...plain, id: "root", kind: "selector", classId: "bt.composite.selector", children: ["alert", "move"] },
          { ...plain, id: "alert", kind: "task", classId: "bt.task.succeed", decorators: [{
            id: "watch", classId: "bt.decorator.blackboardIsSet", abortMode: "lowerPriority", properties: { key: "alert" },
          }] },
          { ...plain, id: "move", kind: "task", classId: "BTTask_MoveToBlackboardKey", properties: { key: "target", acceptRadius: 0.7 * M } },
        ],
      };
      runtime.registerBehaviourTree("tree", tree);
      for (let i = 0; i < 24; i += 1) runtime.tick();
      expect(x(runtime)).toBeGreaterThan(-3.5 * M);
      expect(runtime.setNavAgentTarget("guard", { x: -7 * M, y: 0, z: 0 })).toBe(true);
      // The alert aborts the task.
      writeRunningBlackboards(runtime, "alert", true);
      for (let i = 0; i < 120; i += 1) runtime.tick();
      expect(x(runtime)).toBeLessThan(-6 * M);
    });
  });
});
