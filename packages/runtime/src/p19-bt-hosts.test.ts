import { beforeAll, describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { eulerDegreesToQuaternion, quaternionToEulerDegrees } from "@haptic/core";
import {
  createActor,
  createDefaultSceneSettings,
  type SerializedScene,
} from "@haptic/core";
import type { BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { initNavigation } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { followBehaviourTree } from "./behaviour-tree-test-fixtures";
import { createInProcessRuntime } from "./driver";

function leafTree(
  id: string,
  classId: string,
  properties: Record<string, unknown>,
  extras?: Partial<BehaviourTreeDocument["nodes"][number]>,
): BehaviourTreeDocument {
  return {
    name: "Host",
    rootId: id,
    blackboardGuid: null,
    nodes: [
      {
        id,
        kind: "task",
        classId,
        children: [],
        decorators: extras?.decorators ?? [],
        services: [],
        properties,
      },
    ],
  };
}

function hostScene(): SerializedScene {
  return {
    name: "AI",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors: [
      createActor("guard", "Guard", {
        components: [
          {
            id: "bt-1",
            classId: "BehaviourTreeComponent",
            properties: { treeGuid: "tree-1" },
          },
        ],
      }),
    ],
  };
}

describe("P19 behaviour tree task hosts", () => {
  it("Rotate to Face yaws the actor toward the target", () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("face", "bt.task.rotateToFace", {
          target: { x: 1, y: 0, z: 0 },
        }),
      },
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    const actor = runtime.getWorld().findActor("guard");
    expect(actor).toBeTruthy();
    const rotation = actor!.transform.rotation;
    const euler = quaternionToEulerDegrees([
      rotation.x,
      rotation.y,
      rotation.z,
      rotation.w,
    ]);
    expect(euler[0]).toBeCloseTo(0, 4);
    expect(euler[1]).toBeCloseTo(90, 4);
    expect(euler[2]).toBeCloseTo(0, 4);
    runtime.stop();
  });

  it("Rotate to Face aims a parented actor from its world position", () => {
    const scene = hostScene();
    // The mount stands at x = 10 turned 90 degrees, so the guard's world heading differs from its local one.
    scene.actors = [
      createActor("mount", "Mount", {
        transform: { position: [10, 0, 0], rotation: eulerDegreesToQuaternion([0, 90, 0]), scale: [1, 1, 1] },
      }),
      { ...scene.actors[0]!, parentId: "mount" },
    ];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: scene,
      behaviourTrees: {
        "tree-1": leafTree("face", "bt.task.rotateToFace", {
          target: { x: 10, y: 0, z: 5 },
        }),
      },
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    const rotation = runtime.getWorld().findActor("guard")!.transform.rotation;
    // Facing world +Z under a parent turned +90 degrees is a local turn of -90 degrees.
    const euler = quaternionToEulerDegrees([rotation.x, rotation.y, rotation.z, rotation.w]);
    expect(euler[0]).toBeCloseTo(0, 4);
    expect(euler[1]).toBeCloseTo(-90, 4);
    expect(euler[2]).toBeCloseTo(0, 4);
    runtime.stop();
  });

  it("Rotate to Face keeps the heading of an actor that stands at, over or under the target", () => {
    const scene = hostScene();
    scene.actors[0]!.transform = { position: [3, 0, 4], rotation: eulerDegreesToQuaternion([0, 90, 0]), scale: [1, 1, 1] };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: scene,
      behaviourTrees: { "tree-1": leafTree("face", "bt.task.rotateToFace", { target: { x: 3, y: 50, z: 4 } }) },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    const { x, y, z, w } = runtime.getWorld().findActor("guard")!.transform.rotation;
    expect(quaternionToEulerDegrees([x, y, z, w])[1]).toBeCloseTo(90, 4);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({ status: "success" });
    runtime.stop();
  });

  it("Rotate to Face fails without a finite target", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("face", "bt.task.rotateToFace", {}),
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "failure" });
    runtime.stop();
  });

  it("Play Animation seeks a catalogued Animation clip through animState", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "walk-1",
        }),
      },
      animClipCatalog: [
        {
          guid: "walk-1",
          type: "Animation",
          name: "Walk",
          clipName: "Walk",
          durationMs: 200,
        },
      ],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    const mid = commands.filter((command) => command.type === "animState");
    expect(mid).toEqual([
      expect.objectContaining({
        type: "animState",
        clipName: "Walk",
        clipKind: "animation",
        clipAssetGuid: "walk-1",
        normalisedTime: 0.5,
        justFinished: false,
      }),
    ]);
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "running" });
    runtime.tick();
    const done = commands.filter((command) => command.type === "animState").at(-1);
    expect(done).toMatchObject({
      type: "animState",
      normalisedTime: 1,
      justFinished: true,
      layers: [
        expect.objectContaining({
          clipAssetGuid: "walk-1",
          clipName: "Walk",
          clipKind: "animation",
          normalisedTime: 1,
          weight: 1,
        }),
      ],
    });
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "success" });
    runtime.stop();
  });

  it("Play Animation counts the tick's step when slomo changes mid-tick", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "walk-1",
        }),
      },
      animClipCatalog: [
        { guid: "walk-1", type: "Animation", name: "Walk", clipName: "Walk", durationMs: 1000 },
      ],
      onCommand: (command) => commands.push(command),
    });
    const normalisedTime = () =>
      commands.filter((command) => command.type === "animState").at(-1)?.normalisedTime;
    try {
      runtime.start();
      runtime.realizePlayWorld();
      const world = runtime.getWorld();
      let changed = false;
      world.spawnActorNow(world.createActor({ guid: "slomo", classId: "Actor", hooks: { onTick: () => {
        if (!changed) changed = runtime.executeConsoleCommand("slomo 2").success;
      } } }));
      // Tick 1 keeps its 0.1 s step; the 0.2 s step slomo 2 sets starts with tick 2.
      runtime.tick();
      expect(changed).toBe(true);
      expect(normalisedTime()).toBeCloseTo(0.1);
      runtime.tick();
      expect(normalisedTime()).toBeCloseTo(0.3);
    } finally {
      runtime.stop();
    }
  });

  it.each([
    ["the clip guid is missing from the catalog", []],
    [
      "catalog durationMs is not positive",
      [{ guid: "missing", type: "Animation", name: "Walk", clipName: "Walk", durationMs: 0 }],
    ],
  ] as const)("Play Animation fails when %s", (_reason, animClipCatalog) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "missing",
        }),
      },
      animClipCatalog: [...animClipCatalog],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(commands.filter((command) => command.type === "animState")).toEqual([]);
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "failure" });
    runtime.stop();
  });

  it("Play Sound emits a stable voiceId without a loop flag", () => {
    const commands: CommandMessage[] = [];
    const tree = leafTree("sound", "bt.task.playSound", {
      audioAssetGuid: "audio-1",
      volume: 0.4,
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: hostScene(),
      behaviourTrees: { "tree-1": tree },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([
      expect.objectContaining({
        type: "playSound",
        assetGuid: "audio-1",
        volume: 0.4,
        emitterActorGuid: "guard",
        voiceId: "bt:guard:sound",
      }),
    ]);
    expect(
      commands.find((command) => command.type === "playSound"),
    ).not.toHaveProperty("loop");
    runtime.tick();
    const sounds = commands.filter((command) => command.type === "playSound");
    expect(sounds).toHaveLength(2);
    expect(sounds[1]).toMatchObject({ voiceId: "bt:guard:sound" });
    runtime.stop();
  });

  it("Play Animation abort stops emitting animState after TimeLimit", () => {
    const commands: CommandMessage[] = [];
    const tree = leafTree(
      "anim",
      "bt.task.playAnimation",
      { clipKind: "animation", clipAssetGuid: "walk-1" },
      {
        decorators: [
          {
            id: "limit",
            classId: "bt.decorator.timeLimit",
            abortMode: "none",
            observedKeys: [],
            properties: { durationMs: 150 },
          },
        ],
      },
    );
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: { "tree-1": tree },
      animClipCatalog: [
        {
          guid: "walk-1",
          type: "Animation",
          name: "Walk",
          clipName: "Walk",
          durationMs: 2000,
        },
      ],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(commands.some((command) => command.type === "animState")).toBe(true);
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "running" });
    commands.length = 0;
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "failure" });
    expect(commands.filter((command) => command.type === "animState")).toEqual([]);
    runtime.stop();
  });

  it("Play Animation seeks a catalogued Sprite Animation clip through animState", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "sprite",
          clipAssetGuid: "idle-1",
        }),
      },
      animClipCatalog: [
        {
          guid: "idle-1",
          type: "SpriteAnimation",
          name: "Idle",
          durationMs: 200,
        },
      ],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(commands.filter((command) => command.type === "animState")).toEqual([
      expect.objectContaining({
        type: "animState",
        clipKind: "sprite",
        clipAssetGuid: "idle-1",
        normalisedTime: 0.5,
        justFinished: false,
      }),
    ]);
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "animState").at(-1),
    ).toMatchObject({
      normalisedTime: 1,
      justFinished: true,
      clipKind: "sprite",
    });
    expect(
      commands.filter((command) => command.type === "btState").at(-1),
    ).toMatchObject({ status: "success" });
    runtime.stop();
  });

  it("Play Sound abort emits stopSound for the voiceId", () => {
    const commands: CommandMessage[] = [];
    const tree: BehaviourTreeDocument = {
      name: "Host",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        {
          id: "root",
          kind: "sequence",
          classId: "bt.composite.sequence",
          children: ["sound", "wait"],
          decorators: [
            {
              id: "limit",
              classId: "bt.decorator.timeLimit",
              abortMode: "none",
              observedKeys: [],
              properties: { durationMs: 150 },
            },
          ],
          services: [],
          properties: {},
        },
        {
          id: "sound",
          kind: "task",
          classId: "bt.task.playSound",
          children: [],
          decorators: [],
          services: [],
          properties: { audioAssetGuid: "audio-1", volume: 0.4 },
        },
        {
          id: "wait",
          kind: "task",
          classId: "bt.task.wait",
          children: [],
          decorators: [],
          services: [],
          properties: { durationMs: 2000 },
        },
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: { "tree-1": tree },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([
      expect.objectContaining({ voiceId: "bt:guard:sound" }),
    ]);
    commands.length = 0;
    runtime.tick();
    expect(commands.filter((command) => command.type === "stopSound")).toEqual([
      { type: "stopSound", voiceId: "bt:guard:sound" },
    ]);
    runtime.stop();
  });

  it.each([
    ["destroyed", (runtime: ReturnType<typeof createInProcessRuntime>) => {
      runtime.getWorld().destroyActor("guard");
      runtime.tick();
    }],
    ["removed by a Scene change", (runtime: ReturnType<typeof createInProcessRuntime>) => {
      runtime.executeConsoleCommand("changescene Other");
    }],
  ] as const)("Play Sound voice stops once when its actor is %s", (_how, remove) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("sound", "bt.task.playSound", { audioAssetGuid: "audio-1" }),
      },
      audioAssetGuids: ["audio-1"],
      sceneLibrary: {
        Other: { name: "Other", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [] },
      },
      sceneGuidByKey: { Other: "other-scene" },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([
      expect.objectContaining({ voiceId: "bt:guard:sound" }),
    ]);
    commands.length = 0;
    remove(runtime);
    expect(commands.filter((command) => command.type === "stopSound")).toEqual([
      { type: "stopSound", voiceId: "bt:guard:sound" },
    ]);
    runtime.stop();
  });

  it("Animation Graph drives an actor reusing the slot of an actor despawned mid Play Animation", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "walk-1",
        }),
      },
      animGraphs: { "graph-1": createDefaultAnimGraph("Hero") },
      animClipCatalog: [
        { guid: "walk-1", type: "Animation", name: "Walk", clipName: "Walk", durationMs: 2000 },
      ],
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{
      assetGuid: "replacement-script", classId: "Replacement", parentClassId: "Actor",
      source: "export function onTick() {}", anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    expect(commands.filter((command) => command.type === "animState")).toEqual([
      expect.objectContaining({ slotId: 0, stateId: "bt.playAnimation", justFinished: false }),
    ]);
    runtime.getWorld().destroyActor("guard");
    runtime.tick();
    const replacement = runtime.spawnScriptedActor({ classId: "Replacement" });
    replacement!.attachComponent(runtime.getWorld().createComponent({
      classId: "AnimationGraphComponent", variables: { graphGuid: "graph-1" },
    }));
    expect(commands.filter((command) => command.type === "spawn").at(-1)).toMatchObject({
      actorGuid: replacement!.guid,
      slotId: 0,
    });
    commands.length = 0;
    runtime.tick();
    const graphStates = commands.filter((command) => command.type === "animState");
    expect(graphStates).toEqual([expect.objectContaining({ slotId: 0 })]);
    expect(graphStates[0]).not.toMatchObject({ stateId: "bt.playAnimation" });
    runtime.stop();
  });

  it("Rotate to Face yaws around Z in a 2D scene", () => {
    const scene = hostScene();
    scene.viewportMode = "2d";
    scene.settings = createDefaultSceneSettings("2d");
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: scene,
      behaviourTrees: {
        "tree-1": leafTree("face", "bt.task.rotateToFace", {
          target: { x: 0, y: 1, z: 0 },
        }),
      },
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    const actor = runtime.getWorld().findActor("guard");
    expect(actor).toBeTruthy();
    const rotation = actor!.transform.rotation;
    const euler = quaternionToEulerDegrees([
      rotation.x,
      rotation.y,
      rotation.z,
      rotation.w,
    ]);
    expect(euler[0]).toBeCloseTo(0, 4);
    expect(euler[1]).toBeCloseTo(0, 4);
    expect(euler[2]).toBeCloseTo(90, 4);
    runtime.stop();
  });

  it("Play Animation last animState wins over Animation Graph and then skips the graph", () => {
    const commands: CommandMessage[] = [];
    const scene = hostScene();
    scene.actors[0]!.components.push({
      id: "anim-1",
      classId: "AnimationGraphComponent",
      properties: { graphGuid: "graph-1" },
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: scene,
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "walk-1",
        }),
      },
      animGraphs: { "graph-1": createDefaultAnimGraph("Hero") },
      animClipCatalog: [
        {
          guid: "walk-1",
          type: "Animation",
          name: "Walk",
          clipName: "Walk",
          durationMs: 2000,
        },
      ],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    const first = commands.filter((command) => command.type === "animState");
    expect(first.at(-1)).toMatchObject({
      type: "animState",
      stateId: "bt.playAnimation",
      clipAssetGuid: "walk-1",
    });
    commands.length = 0;
    runtime.tick();
    const second = commands.filter((command) => command.type === "animState");
    expect(second).toEqual([
      expect.objectContaining({
        type: "animState",
        stateId: "bt.playAnimation",
        clipAssetGuid: "walk-1",
      }),
    ]);
    runtime.stop();
  });

  function graphAndPlayAnimationRuntime(commands: CommandMessage[]) {
    const scene = hostScene();
    scene.actors[0]!.components.push({
      id: "anim-1",
      classId: "AnimationGraphComponent",
      properties: { graphGuid: "graph-1" },
    });
    return createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: scene,
      behaviourTrees: {
        "tree-1": leafTree("anim", "bt.task.playAnimation", {
          clipKind: "animation",
          clipAssetGuid: "walk-1",
        }),
      },
      animGraphs: { "graph-1": createDefaultAnimGraph("Hero") },
      animClipCatalog: [
        { guid: "walk-1", type: "Animation", name: "Walk", clipName: "Walk", durationMs: 2000 },
      ],
      onCommand: (command) => commands.push(command),
    });
  }

  it("Animation Graph drives the slot again once a running Play Animation's tree is switched to one that is not loaded", () => {
    const commands: CommandMessage[] = [];
    const runtime = graphAndPlayAnimationRuntime(commands);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    expect(commands.filter((command) => command.type === "animState").at(-1)).toMatchObject({ stateId: "bt.playAnimation" });
    runtime.getWorld().findActor("guard")!.components
      .find((component) => component.classId === "BehaviourTreeComponent")!
      .setVariable("treeGuid", "missing");
    // The Animation Graph ticks before the trees, so it takes the slot back on the tick after the switch.
    runtime.tick();
    commands.length = 0;
    runtime.tick();
    const states = commands.filter((command) => command.type === "animState");
    expect(states).toEqual([expect.objectContaining({ slotId: 0 })]);
    expect(states[0]).not.toMatchObject({ stateId: "bt.playAnimation" });
    runtime.stop();
  });
});

describe("Play Sound voices", () => {
  function task(id: string, classId: string, properties: Record<string, unknown>) {
    return { id, kind: "task" as const, classId, children: [], decorators: [], services: [], properties };
  }

  function soundRuntime(children: string[], timeLimitMs: number | null, commands: CommandMessage[]) {
    const tree: BehaviourTreeDocument = {
      name: "Host",
      rootId: "root",
      blackboardGuid: null,
      nodes: [
        {
          id: "root",
          kind: "sequence",
          classId: "bt.composite.sequence",
          children,
          decorators: timeLimitMs === null ? [] : [{
            id: "limit", classId: "bt.decorator.timeLimit", abortMode: "none", observedKeys: [],
            properties: { durationMs: timeLimitMs },
          }],
          services: [],
          properties: {},
        },
        task("sound", "bt.task.playSound", { audioAssetGuid: "audio-1", volume: 0.4 }),
        task("sound2", "bt.task.playSound", { audioAssetGuid: "audio-1", volume: 0.6 }),
        task("wait", "bt.task.wait", { durationMs: 2000 }),
        task("delay", "bt.task.wait", { durationMs: 200 }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      dt: 0.1,
      playScene: hostScene(),
      behaviourTrees: { "tree-1": tree },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    return runtime;
  }

  const audioCommands = (commands: CommandMessage[]) => commands.flatMap((command) =>
    command.type === "playSound" || command.type === "stopSound" ? [{ type: command.type, voiceId: command.voiceId }] : []);

  it("records every voice the tree started in trace frames, and an abort stops them all", () => {
    const commands: CommandMessage[] = [];
    const runtime = soundRuntime(["sound", "sound2", "wait"], 350, commands);
    runtime.executeConsoleCommand("snapshot start");
    for (let i = 0; i < 3; i += 1) runtime.tick();
    runtime.executeConsoleCommand("snapshot stop");
    const frame = runtime.stopTrace()!.frames.at(-1)!;
    expect(frame.bt?.[0]?.playSoundVoiceIds).toEqual(["bt:guard:sound", "bt:guard:sound2"]);
    commands.length = 0;
    runtime.tick();
    expect(audioCommands(commands)).toEqual([
      { type: "stopSound", voiceId: "bt:guard:sound" },
      { type: "stopSound", voiceId: "bt:guard:sound2" },
    ]);
    runtime.stop();
  });

  it("draws a voice's clip and pitch from the session seed and traces the draws", () => {
    const draws = (commands: CommandMessage[]) => commands.flatMap((command) =>
      command.type === "playSound" ? [[command.clipRoll, command.pitchRoll]] : []);
    const commands: CommandMessage[] = [];
    const recorded = soundRuntime(["sound", "wait"], null, commands);
    recorded.executeConsoleCommand("snapshot start");
    recorded.tick();
    recorded.executeConsoleCommand("snapshot stop");
    const frame = recorded.stopTrace()!.frames.at(-1)!;
    recorded.stop();
    const [played] = draws(commands);
    for (const draw of played!) expect(draw).toSatisfy((value: unknown) => typeof value === "number" && value >= 0 && value < 1);
    expect(frame.audio?.voices).toEqual([expect.objectContaining({ voiceId: "bt:guard:sound", clipRoll: played![0], pitchRoll: played![1] })]);

    // Another session with the seed draws the same.
    const replayCommands: CommandMessage[] = [];
    const replay = soundRuntime(["delay", "sound", "wait"], null, replayCommands);
    replay.tick();
    replay.tick();
    expect(draws(replayCommands)).toEqual([played]);
    replay.stop();
  });
});

describe("P19 Rotate to Face crowd yaw", () => {
  beforeAll(async () => {
    await initNavigation();
  });

  // On its navmesh's plane, not its Scene's physics plane: about Y on X/Z, about Z on X/Y.
  it.each([
    ["xz", { x: 100, y: 0, z: 0 }, 1],
    ["xy", { x: 0, y: 100, z: 0 }, 2],
  ] as const)("keeps the faced heading on a stationary crowd agent of an %s navmesh", async (plane, target, axis) => {
    const bytes = await generateNavMesh({
      // A 20 m floor, in centimetres.
      positions: [
        -1000, 0, -1000,
        1000, 0, -1000,
        1000, 0, 1000,
        -1000, 0, 1000,
      ],
      indices: [0, 3, 2, 0, 2, 1],
      settings: { plane },
    });
    const scene = hostScene();
    scene.actors[0]!.components.push({
      id: "nav",
      classId: "NavAgentComponent",
      properties: { radius: 50, height: 200, maxSpeed: 350 },
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: scene,
      behaviourTrees: {
        "tree-1": leafTree("face", "bt.task.rotateToFace", { target }),
      },
    });
    await runtime.loadNavMesh(bytes);
    runtime.start();
    runtime.realizePlayWorld();
    // The task turns the actor, and the next crowd tick keeps that heading.
    for (let tick = 0; tick < 2; tick++) runtime.tick();
    const actor = runtime.getWorld().findActor("guard");
    expect(actor).toBeTruthy();
    const rotation = actor!.transform.rotation;
    const euler = quaternionToEulerDegrees([
      rotation.x,
      rotation.y,
      rotation.z,
      rotation.w,
    ]);
    expect(euler).toEqual([0, 1, 2].map((index) => expect.closeTo(index === axis ? 90 : 0, 4)));
    runtime.stop();
  });
});
