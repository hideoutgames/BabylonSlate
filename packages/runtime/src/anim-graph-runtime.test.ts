import { describe, expect, it, vi } from "vitest";
import {
  ANIM_CONTROL_LOOK_AT_TYPE,
  ANIM_CONTROL_SPRING_BONES_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  ANIM_POSE_SEQUENCE_PLAYER_TYPE,
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  evaluateAnimGraph,
  resolveAnimGraphClips,
  type AnimClipCatalogEntry,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import { ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, type CommandMessage } from "@haptic/bridge";
import { Actor, ActorComponent, ClassRegistry, World } from "@haptic/object-model";
import { addClipState, addTransition, setStateClip } from "./anim-graph-test-fixtures";
import { AnimGraphRuntime } from "./anim-graph-runtime";
import { ScriptBreakpoints, type BreakpointHit } from "./script-breakpoints";
import type { SlotClipLoad, SlotClipLoader } from "./script-host";
import { tableDrops } from "@haptic/test-kit";

const ENUM_MEMBERS: Record<string, string[]> = { stance: ["Standing", "Crouched"], "engine:EasingCurve": ["Linear"] };

type Control = NonNullable<ReturnType<AnimGraphRuntime["control"]>>;

function setup(document: AnimGraphDocument, count = 1, breakpoints = new ScriptBreakpoints(() => {})) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actors = Array.from({ length: count }, () => {
    const actor = new Actor({ classId: "Hero" });
    actor.attachComponent(new ActorComponent({ classId: "AnimationGraphComponent", variables: { graphGuid: "graph" } }));
    return world.spawnActorNow(actor);
  });
  const gate = { canTick: true, playAnimationOwns: false };
  const invokeAnimEvent = vi.fn();
  const invokeAnimRule = vi.fn();
  const setSpriteClip = vi.fn();
  const playEventSound = vi.fn();
  const spawnEventParticles = vi.fn();
  const applyRootMotion = vi.fn();
  const warnActor = vi.fn();
  const emitted: CommandMessage[] = [];
  const runtime = new AnimGraphRuntime({
    world: () => world,
    stopped: () => false,
    canTick: () => gate.canTick,
    slot: (actor) => actors.indexOf(actor),
    hasRenderSlot: () => true,
    playAnimationOwns: () => gate.playAnimationOwns,
    scripts: () => ({ invokeAnimEvent, invokeAnimRule, invokeAnimPose: vi.fn() }),
    setSpriteClip,
    breakpoints: () => breakpoints,
    frameTrace: () => null,
    emit: (command) => emitted.push(command),
    playEventSound,
    spawnEventParticles,
    applyRootMotion,
    enumMembers: (guid) => ENUM_MEMBERS[guid],
    warnActor,
  });
  runtime.register("graph", document);
  /** One tick of the world, with its animation tick. */
  const tick = (dtSeconds = 0.1) => { world.tick(); runtime.tick(dtSeconds); };
  return { tick, world, actors, applyRootMotion, emitted, gate, invokeAnimEvent, invokeAnimRule, playEventSound, runtime, setSpriteClip, spawnEventParticles, warnActor };
}

describe("AnimGraphRuntime", () => {
  it("moves each actor by its graph's root motion every tick", () => {
    const document = createDefaultAnimGraph();
    const idle = document.stateMachine.states[0]!;
    idle.stateGraph.nodes = idle.stateGraph.nodes.map((node) =>
      node.id === "player"
        ? {
            ...node,
            data: {
              ...node.data,
              assetGuid: "walk",
              durationMs: 1000,
              rootMotion: { bone: "hips", track: { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 1, 2], yaw: [0, 0, 0] } },
            },
          }
        : node);
    const { actors, applyRootMotion, emitted, runtime } = setup(document);
    runtime.tick(0.1);
    runtime.tick(0.1);
    expect(applyRootMotion).toHaveBeenLastCalledWith(actors[0], expect.objectContaining({ x: 0, yaw: 0 }), 0.1);
    expect(applyRootMotion.mock.lastCall?.[1].z).toBeCloseTo(0.2, 9);
    // Render holds the bone in place.
    const state = [...emitted].reverse().find((command: CommandMessage) => command.type === "animState");
    expect(state?.type === "animState" ? state.layers?.[0]?.rootMotionBone : undefined).toBe("hips");
  });

  it("moves an actor as far as the Model it shows is large, whichever Model's file the clip is from", () => {
    const document: AnimGraphDocument = { ...createDefaultAnimGraph(), skeletonGuid: "rig" };
    const player = document.stateMachine.states[0]!.stateGraph.nodes.find((node) => node.id === "player")!;
    player.data = { ...player.data, assetGuid: "walk" };
    const model = (guid: string, importScale: number, skeletonGuid = "rig") => ({ guid, type: "Model", name: guid, skeletonGuid, importScale });
    // The clip is of a file that holds animations alone, and nobody set the scale of its Model.
    const catalog: AnimClipCatalogEntry[] = [
      { guid: "walk", type: "Animation", name: "Walk", clipName: "walk", durationMs: 1000, skeletonGuid: "rig", modelGuid: "clips", rootMotion: { bone: "hips", track: { durationMs: 1000, stepMs: 1000, x: [0, 0.5], z: [0, 1], yaw: [0, 90] } } },
      model("clips", 100), model("hero", 100), model("child", 50), model("hat", 7, "hatRig"),
    ];
    const { actors, applyRootMotion, runtime } = setup(resolveAnimGraphClips(document, catalog), 3);
    runtime.replaceAnimClipCatalog(catalog);
    const show = (actor: number, ...guids: string[]) => { for (const assetGuid of guids) actors[actor]!.attachComponent(new ActorComponent({ classId: "MeshComponent", variables: { assetGuid } })); };
    show(0, "hero");
    show(1, "child");
    // What it wears is on a Skeleton of its own.
    show(2, "hat", "child");
    runtime.tick(0.5);
    expect(applyRootMotion.mock.calls.map(([actor, motion]) => [actors.indexOf(actor as Actor), ...[motion.x, motion.z, motion.yaw].map((value: number) => Math.round(value * 100) / 100)]))
      .toEqual([[0, 25, 50, 45], [1, 12.5, 25, 45], [2, 12.5, 25, 45]]);
  });

  it("gives the Spring Bones of every actor the game's time, by which their wind gusts, whenever the graph began", () => {
    const document = createDefaultAnimGraph();
    const graph = document.stateMachine.states[0]!.stateGraph, output = graph.edges.find((edge) => edge.target === ANIM_POSE_OUTPUT_NODE_ID)!;
    graph.nodes.push({ id: "tail", type: ANIM_CONTROL_SPRING_BONES_TYPE, position: { x: 0, y: 0 }, data: { bone: "Tail1", windStrength: 100 } });
    graph.edges.push({ ...output, id: "tail-in", target: "tail", targetHandle: "sourcePose" });
    Object.assign(output, { source: "tail" });
    const { actors, emitted, runtime } = setup(document, 2);
    actors[1]!.components[0]!.setVariable("tickMode", "never");
    for (let i = 0; i < 3; i++) runtime.tick(0.5);
    actors[1]!.components[0]!.setVariable("tickMode", "always");
    emitted.length = 0;
    runtime.tick(0.5);
    const times = emitted.flatMap((command) => command.type === "animState" ? command.boneModifiers ?? [] : [])
      .map((change) => change.kind === "springBones" ? change.timeSeconds : null);
    expect(times).toEqual([2, 2]);
  });

  it("shows the last of an actor's graphs that plays, whatever state the others enter, and moves the actor by that one alone", () => {
    const walk = createDefaultAnimGraph(), wave = createDefaultAnimGraph();
    const idle = walk.stateMachine.states[0]!.id;
    setStateClip(walk, idle, { assetGuid: "walk", clipName: "walk", durationMs: 1000 });
    addClipState(walk, "hop", "Hop", { assetGuid: "hop", clipName: "hop", durationMs: 1000 });
    walk.stateMachine.states[1]!.events = { enter: "Hop Started" };
    const player = walk.stateMachine.states[1]!.stateGraph.nodes.find((node) => node.id === "player")!;
    player.data = { ...player.data, rootMotion: { bone: "hips", track: { durationMs: 1000, stepMs: 1000, x: [0, 0], z: [0, 1], yaw: [0, 0] } } };
    setStateClip(wave, wave.stateMachine.states[0]!.id, { assetGuid: "wave", clipName: "wave", durationMs: 1000 });
    const { actors, applyRootMotion, emitted, invokeAnimEvent, runtime } = setup(walk);
    runtime.register("wave", wave);
    const [first] = actors[0]!.components, last = new ActorComponent({ classId: "AnimationGraphComponent", variables: { graphGuid: "wave" } });
    actors[0]!.attachComponent(last);
    /** The clips render shows after a tick: its last full state, whose clocks the later ticks move on. */
    let shown: Array<string | undefined> = [], sent = 0;
    const tick = () => {
      runtime.tick(0.1);
      sent = 0;
      for (const command of emitted.splice(0)) {
        if (command.type === "animState") { shown = (command.layers ?? []).map((layer) => layer.clipAssetGuid); sent++; }
        else if (command.type === "animClocks") sent++;
      }
      return shown;
    };
    expect(tick()).toEqual(["wave"]);
    expect(tick()).toEqual(["wave"]);
    runtime.jumpToState(first!, "hop");
    expect(tick()).toEqual(["wave"]);
    expect(tick()).toEqual(["wave"]);
    expect(sent).toBe(1);
    expect(applyRootMotion).not.toHaveBeenCalled();
    // Unseen, it still fires its events.
    expect(invokeAnimEvent.mock.calls.filter(([classId, event]) => classId === "AnimGraph:graph" && event === "onAnimNotify").map((call) => call[5]))
      .toEqual([{ name: "Hop Started", phase: "event", animation: "" }]);
    // Stopped, it leaves the actor to the graph before it, in the state that one is in by now.
    last.setVariable("tickMode", "never");
    expect(tick()).toEqual(["hop"]);
    expect(tick()).toEqual(["hop"]);
    expect(applyRootMotion).toHaveBeenCalledTimes(2);
    last.setVariable("tickMode", "always");
    expect(tick()).toEqual(["wave"]);
  });

  it("empties no Map of the graphs it runs at each tick", () => {
    const { runtime, emitted } = setup(createDefaultAnimGraph(), 3);
    runtime.tick(0.1);
    const count = emitted.length;
    expect(tableDrops("anim-graph-runtime.ts", () => { for (let tick = 0; tick < 5; tick++) runtime.tick(0.1); }).clears).toBe(0);
    expect(emitted.length).toBeGreaterThan(count);
  });

  it("runs each fired Animation Event in the graph's Animation Object, after its own action", () => {
    const document = createDefaultAnimGraph();
    const idle = document.stateMachine.states[0]!;
    idle.events = { enter: "Idle Started" };
    idle.stateGraph.nodes = idle.stateGraph.nodes.map((node) =>
      node.id === "player"
        ? {
            ...node,
            data: {
              ...node.data,
              assetGuid: "walk",
              durationMs: 1000,
              events: [
                { name: "Footstep", timeMs: 50, durationMs: 0, triggerWeight: 0.5, action: { kind: "playSound", assetGuid: "step", volume: 0.7 } },
                { name: "Dust", timeMs: 80, durationMs: 0, triggerWeight: 0.5, action: { kind: "spawnParticles", assetGuid: "dust", bone: "foot_l" } },
              ],
            },
          }
        : node);
    const { actors, invokeAnimEvent, playEventSound, runtime, spawnEventParticles } = setup(document);
    runtime.tick(0.1);
    const notifies = invokeAnimEvent.mock.calls.filter(([, event]) => event === "onAnimNotify");
    expect(notifies.map(([classId, , self, , , args]) => [classId, self, args])).toEqual([
      ["AnimGraph:graph", actors[0], { name: "Idle Started", phase: "event", animation: "" }],
      ["AnimGraph:graph", actors[0], { name: "Footstep", phase: "event", animation: "walk" }],
      ["AnimGraph:graph", actors[0], { name: "Dust", phase: "event", animation: "walk" }],
    ]);
    expect(playEventSound).toHaveBeenCalledWith(actors[0], "step", 0.7);
    expect(spawnEventParticles).toHaveBeenCalledWith(actors[0], "dust", "foot_l");
    // Nothing is crossed again until the next pass.
    invokeAnimEvent.mockClear();
    runtime.tick(0.1);
    expect(invokeAnimEvent.mock.calls.filter(([, event]) => event === "onAnimNotify")).toEqual([]);
  });

  it("follows its Tick Mode: Never stops the graph where it is, When Visible runs it and asks render to pose only in view", () => {
    const document = createDefaultAnimGraph();
    document.stateMachine.states[0]!.events = { enter: "Idle Started" };
    const { actors, emitted, invokeAnimEvent, runtime } = setup(document);
    const component = actors[0]!.components[0]!;
    const notifies = () => invokeAnimEvent.mock.calls.filter(([, event]) => event === "onAnimNotify").length;
    component.setVariable("tickMode", "never");
    runtime.tick(0.1);
    expect(emitted).toEqual([]);
    expect(notifies()).toBe(0);
    expect(invokeAnimEvent).not.toHaveBeenCalled();
    component.setVariable("tickMode", "whenVisible");
    runtime.tick(0.1);
    expect(notifies()).toBe(1);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ type: "animState", slotId: 0, normalisedTime: expect.any(Number), whenVisible: true });
    component.setVariable("tickMode", "always");
    runtime.tick(0.1);
    expect(emitted[1]).not.toHaveProperty("whenVisible");
  });

  it("keeps a graph variable named tickMode apart from the component's Tick Mode", () => {
    const document = createDefaultAnimGraph();
    document.variables = [{ id: "v", name: "tickMode", typeId: "string", defaultValue: "never" }];
    const { actors, emitted, runtime } = setup(document);
    const component = actors[0]!.components[0]!;
    component.setVariable("tickMode", "always");
    runtime.tick(0.1);
    expect(emitted).toHaveLength(1);
    expect([runtime.readVariable(component, "tickMode"), component.getVariable("tickMode")]).toEqual(["never", "always"]);
  });

  it("stops on a state when the graph starts in it, jumps to it or enters it, and on a transition it takes", () => {
    const document = createDefaultAnimGraph();
    const machine = document.stateMachine;
    machine.states.push({ ...machine.states[0]!, id: "run", name: "Run" });
    machine.transitions.push({
      id: "go", fromStateId: "idle", toStateId: "run", blendSeconds: 0, priority: 0, ruleGraph: createDefaultTransitionRuleGraph(),
    });
    const hits: BreakpointHit[] = [];
    const breakpoints = new ScriptBreakpoints((hit) => hits.push(hit));
    breakpoints.set(["idle", "go", "run"].map((nodeId) => ({ assetGuid: "graph", graphId: ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, nodeId })));
    const { actors, invokeAnimRule, runtime } = setup(document, 1, breakpoints);
    invokeAnimRule.mockReturnValue({ enter: true, exit: true });
    const component = actors[0]!.components[0]!;
    const stops = () => hits.map(({ nodeId, event }) => `${nodeId} ${event}`);

    runtime.tick(0.1);
    expect(stops()).toEqual(["idle entered", "go taken", "run entered"]);
    expect(hits[0]).toMatchObject({ assetGuid: "graph", graphId: ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, instance: component, owner: actors[0] });

    hits.length = 0;
    runtime.tick(0.1);
    expect(stops()).toEqual([]);

    runtime.control(component)!.jumpToState("Idle");
    runtime.tick(0.1);
    expect(stops()).toEqual(["idle entered", "go taken", "run entered"]);
  });

  it("keeps a transition shut while its rule is missing or fails, and says so once, naming its states", () => {
    const document = createDefaultAnimGraph();
    const machine = document.stateMachine;
    machine.states.push({ ...machine.states[0]!, id: "run", name: "Run" });
    machine.transitions.push({
      id: "go", fromStateId: "idle", toStateId: "run", blendSeconds: 0, priority: 0, ruleGraph: createDefaultTransitionRuleGraph(),
    });
    const { actors, invokeAnimRule, runtime, warnActor } = setup(document, 2);
    const state = () => runtime.control(actors[0]!.components[0]!)!.getCurrentState()?.name;
    // The script host answers nothing for a rule it lacks and for one that threw.
    invokeAnimRule.mockReturnValue(undefined);
    for (let i = 0; i < 3; i += 1) runtime.tick(0.1);
    expect(state()).toBe("Idle");
    expect(warnActor.mock.calls.map(([, code]) => code)).toEqual(["anim.rule_failed"]);
    expect(warnActor.mock.calls[0]![2]).toContain("Idle to Run");
    invokeAnimRule.mockReturnValue({ enter: true, exit: true });
    runtime.tick(0.1);
    expect(state()).toBe("Run");
  });

  it.each(["canTick", "playAnimationOwns"] as const)("resumes a graph skipped for one tick (%s) without initializing it again", (skip) => {
    const { gate, invokeAnimEvent, runtime } = setup(createDefaultAnimGraph());
    runtime.tick(0.1);
    if (skip === "canTick") gate.canTick = false;
    else gate.playAnimationOwns = true;
    runtime.tick(0.1);
    gate.canTick = true;
    gate.playAnimationOwns = false;
    runtime.tick(0.1);

    expect(invokeAnimEvent.mock.calls.filter(([, event]) => event === "onInitializeAnimation")).toHaveLength(1);
    const state = runtime.traceStates()[0]?.state as { timeMs?: number } | undefined;
    expect(state?.timeMs).toBeCloseTo(200);
  });

  it("starts a component switched to another graph at that graph's entry state without the old graph's jump", () => {
    const withRun = (name: string) => {
      const document = createDefaultAnimGraph(name);
      const machine = document.stateMachine;
      machine.states.push({ ...machine.states[0]!, id: "run", name: "Run" });
      return document;
    };
    const { actors, invokeAnimEvent, runtime } = setup(withRun("First"));
    runtime.register("second", withRun("Second"));
    const component = actors[0]!.components[0]!;
    runtime.tick(0.1);
    runtime.tick(0.1);
    runtime.control(component)!.jumpToState("Run");
    component.setVariable("graphGuid", "second");
    runtime.tick(0.1);

    expect(runtime.traceStates()).toEqual([{
      componentGuid: component.guid,
      graphGuid: "second",
      state: expect.objectContaining({ stateId: "idle", timeMs: expect.closeTo(100) }),
    }]);
    expect(invokeAnimEvent.mock.calls.filter(([, event]) => event === "onInitializeAnimation")).toHaveLength(2);
  });

  it("refuses a value that is no member of an Enum variable's Enum, and only there", () => {
    const document = createDefaultAnimGraph("Loco");
    document.variables = [
      { id: "stance", name: "Stance", typeId: "enum", typeClassId: "stance", defaultValue: "Standing" },
      { id: "ease", name: "Ease", typeId: "enum", typeClassId: "engine:EasingCurve", defaultValue: "Linear" },
      { id: "gone", name: "Gone", typeId: "enum", typeClassId: "deleted", defaultValue: "" },
      { id: "speed", name: "Speed", typeId: "float", defaultValue: 0 },
    ];
    const { actors, runtime } = setup(document);
    const component = actors[0]!.components[0]!;
    const refused = { graph: "Loco", members: ["Standing", "Crouched"] };
    expect(runtime.refusedEnumValue(component, "Stance", "Crouched")).toBeUndefined();
    expect(runtime.refusedEnumValue(component, "Stance", "Prone")).toEqual(refused);
    expect(runtime.refusedEnumValue(component, "Stance", 1)).toEqual(refused);
    // A custom easing curve is no member but a value of its Enum; an unknown Enum has nothing to check against.
    expect(runtime.refusedEnumValue(component, "Ease", "class:Bounce")).toBeUndefined();
    expect(runtime.refusedEnumValue(component, "Ease", "Wobble")).toEqual({ graph: "Loco", members: ["Linear"] });
    expect(runtime.refusedEnumValue(component, "Gone", "x")).toBeUndefined();
    expect(runtime.refusedEnumValue(component, "Speed", "fast")).toBeUndefined();
    // Asked at every variable a script sets: the graph's names are listed once.
    expect(runtime.variableNames(component)).toEqual({ graph: "Loco", names: ["Stance", "Ease", "Gone", "Speed"] });
    expect(runtime.variableNames(component)).toBe(runtime.variableNames(component));
  });

  it("reads a variable's default before the graph first runs, and what a script set before then", () => {
    const document = createDefaultAnimGraph();
    document.variables = [
      { id: "speed", name: "Speed", typeId: "float", defaultValue: 3 },
      { id: "armed", name: "Armed", typeId: "bool" },
    ];
    const { actors, runtime } = setup(document);
    const component = actors[0]!.components[0]!;
    component.setVariable("$Armed", true);
    expect([runtime.readVariable(component, "Speed"), runtime.readVariable(component, "Armed"), runtime.readVariable(component, "Other")])
      .toEqual([3, true, undefined]);
  });

  it("gives each component its own copy of an object variable default", () => {
    const document = createDefaultAnimGraph();
    const tags = { Tags: ["Idle"] };
    document.variables.push(
      { id: "tags", name: "Tags", typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: tags },
      { id: "custom", name: "Custom", typeId: "struct", typeClassId: "project:Stats" },
    );
    const { actors, runtime } = setup(document, 2);
    runtime.tick(0.1);

    const [first, second] = actors.map((actor) => actor.components[0]!);
    expect(first!.getVariable("$Tags")).toEqual(tags);
    expect(first!.getVariable("$Tags")).not.toBe(tags);
    expect(second!.getVariable("$Tags")).not.toBe(first!.getVariable("$Tags"));
    expect(first!.getVariable("$Custom")).toEqual({});
  });

  it("hands the sprite collider the frame a 2D graph shows, mirrored by Flip Frame", () => {
    const document = createDefaultAnimGraph("Robot", { dimension: "2d" });
    document.stateMachine.states[0]!.stateGraph = {
      nodes: [
        { id: "flip", type: "anim.frame.flip", position: { x: 0, y: 0 }, data: { "default:flipX": true } },
        { id: "walk", type: "anim.frame.spritePlayer", position: { x: 0, y: 0 }, data: { assetGuid: "walk", durationMs: 400 } },
        { id: ANIM_POSE_OUTPUT_NODE_ID, type: "anim.frame.output", position: { x: 0, y: 0 }, data: { __protected: true } },
      ],
      edges: [
        { id: "a", source: "walk", sourceHandle: "pose", target: "flip", targetHandle: "frame" },
        { id: "b", source: "flip", sourceHandle: "pose", target: ANIM_POSE_OUTPUT_NODE_ID, targetHandle: "frame" },
      ],
    };
    const { actors, runtime, setSpriteClip } = setup(document);
    runtime.tick(0.1);
    expect(setSpriteClip).toHaveBeenLastCalledWith(actors[0], {
      assetGuid: "walk", clipName: "", normalisedTime: expect.closeTo(0.25), stateId: "idle", flipX: true,
    });
  });
});

describe("AnimGraphRuntime slots", () => {
  /** The default graph with its player wired through a Slot into the output. */
  function slottedGraph(): AnimGraphDocument {
    const document = createDefaultAnimGraph();
    const graph = document.stateMachine.states[0]!.stateGraph;
    graph.nodes.push({ id: "slot", type: "anim.pose.slot", position: { x: 0, y: 0 }, data: {} });
    graph.edges = [
      { id: "player->slot", source: "player", sourceHandle: "pose", target: "slot", targetHandle: "source" },
      { id: "slot->output", source: "slot", sourceHandle: "pose", target: ANIM_POSE_OUTPUT_NODE_ID, targetHandle: "pose" },
    ];
    return document;
  }
  const catalog = [{ guid: "swing", type: "Animation", name: "Swing", clipName: "swing", durationMs: 300 }];
  /** Records a wait's answer as it settles: at once for a plain answer, else inside the tick that settles it. */
  const settle = (wait: PromiseLike<boolean> | boolean, record: (value: boolean) => void) => {
    if (typeof wait === "boolean") record(wait);
    else wait.then(record);
  };
  const request = { animation: "swing", slot: "", blendInSeconds: 0, blendOutSeconds: 0.1, playRate: 1, loopCount: 1, startSeconds: 0 };

  it("forgets a play that ended long ago in a pause too, but not while the pause holds its actor", () => {
    for (const held of [false, true]) {
      const { actors, runtime } = setup(slottedGraph());
      runtime.replaceAnimClipCatalog(catalog);
      const control = runtime.control(actors[0]!.components[0]!)!;
      const play = () => {
        const handle = control.playSlotAnimation(request);
        for (let tick = 0; tick < 5; tick++) runtime.tick(0.1);
        return handle;
      };
      const handles = [play(), play()];
      const pause = (ticks: number) => { for (let tick = 0; tick < ticks; tick++) runtime.tick(0.01, () => !held); };
      pause(300);
      expect(runtime.waitSlot(handles[0]!, "completed")).toBe(true);
      pause(301);
      expect(runtime.waitSlot(handles[1]!, "completed")).toBe(held);
    }
  });

  it("plays a slot Animation through the Slot node, and resolves its blend out, then its completion", () => {
    const { actors, emitted, runtime } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog(catalog);
    const control = runtime.control(actors[0]!.components[0]!)!;
    const handle = control.playSlotAnimation(request);
    expect(handle).toBeGreaterThan(0);
    // Queued, it already counts as active.
    expect(control.isSlotActive("DefaultSlot")).toBe(true);
    const order: string[] = [];
    settle(runtime.waitSlot(handle, "blendOut"), (value) => order.push(`blendOut:${value}`));
    runtime.tick(0.1);
    const layers = (emitted.at(-1) as Extract<CommandMessage, { type: "animState" }>).layers ?? [];
    expect(layers.map((layer) => [layer.clipAssetGuid, layer.weight])).toEqual([["swing", 1]]);
    runtime.tick(0.1);
    expect(order).toEqual(["blendOut:true"]);
    settle(runtime.waitSlot(handle, "completed"), (value) => order.push(`completed:${value}`));
    runtime.tick(0.1);
    runtime.tick(0.1);
    expect(order).toEqual(["blendOut:true", "completed:true"]);
    expect(control.isSlotActive("DefaultSlot")).toBe(false);
  });

  it("counts a slot as active from Stop Slot Animation until its blend out has run", () => {
    const { actors, runtime } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog(catalog);
    const control = runtime.control(actors[0]!.components[0]!)!;
    control.playSlotAnimation({ ...request, loopCount: 0 });
    runtime.tick(0.1);
    control.stopSlotAnimation("DefaultSlot", 0.2);
    expect(control.isSlotActive("DefaultSlot")).toBe(true);
    runtime.tick(0.1);
    expect(control.isSlotActive("DefaultSlot")).toBe(true);
    runtime.tick(0.1);
    expect(control.isSlotActive("DefaultSlot")).toBe(false);
    control.stopSlotAnimation("DefaultSlot", 0.2);
    expect(control.isSlotActive("DefaultSlot")).toBe(false);
    control.playSlotAnimation({ ...request, loopCount: 0 });
    control.stopSlotAnimation("DefaultSlot", 0);
    expect(control.isSlotActive("DefaultSlot")).toBe(false);
  });

  it("moves the actor by a slot Animation's root motion track from the catalog, and holds the bone of one without a track", () => {
    const track = { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 1, 2], yaw: [0, 0, 0] };
    const { actors, applyRootMotion, emitted, runtime } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog([
      { guid: "dodge", type: "Animation", name: "Dodge", clipName: "dodge", durationMs: 1000, rootMotion: { bone: "hips", track } },
      { guid: "lunge", type: "Animation", name: "Lunge", clipName: "lunge", durationMs: 1000, rootMotion: { bone: "hips" } },
    ]);
    const control = runtime.control(actors[0]!.components[0]!)!;
    control.playSlotAnimation({ ...request, animation: "dodge", loopCount: 0 });
    runtime.tick(0.1);
    runtime.tick(0.1);
    expect(applyRootMotion.mock.lastCall?.[1].z).toBeCloseTo(0.2, 9);
    control.stopSlotAnimation("DefaultSlot", 0);
    runtime.tick(0.1);
    applyRootMotion.mockClear();
    control.playSlotAnimation({ ...request, animation: "lunge", loopCount: 0 });
    runtime.tick(0.1);
    runtime.tick(0.1);
    expect(applyRootMotion).not.toHaveBeenCalled();
    const state = [...emitted].reverse().find((command: CommandMessage) => command.type === "animState");
    expect(state?.type === "animState" ? state.layers?.find((layer) => layer.clipAssetGuid === "lunge")?.rootMotionBone : undefined).toBe("hips");
  });

  it.each([
    ["restPose", undefined],
    ["firstFrame", { clipAssetGuid: "flinch", clipName: "flinch-clip", normalisedTime: 0 }],
    ["animation", { clipAssetGuid: "stance", clipName: "stance-clip", normalisedTime: 0.25 }],
  ] as const)("adds an additive Animation a slot plays under Apply Additive from its own base (%s), as a clip node does", (base, additiveBase) => {
    const flinch = {
      guid: "flinch", type: "Animation", name: "Flinch", clipName: "flinch-clip", durationMs: 1000,
      additive: { base, ...(base === "animation" ? { animationGuid: "stance", timeMs: 500 } : {}) },
    };
    const clips = [flinch, { guid: "stance", type: "Animation", name: "Stance", clipName: "stance-clip", durationMs: 2000 }];
    /** The default player as the Base Pose, `node` on the Additive input. */
    const applied = (node: { id: string; type: string; data: Record<string, unknown> }) => {
      const document = createDefaultAnimGraph();
      const graph = document.stateMachine.states[0]!.stateGraph;
      graph.nodes.push({ ...node, position: { x: 0, y: 0 } }, { id: "apply", type: "anim.pose.applyAdditive", position: { x: 0, y: 0 }, data: {} });
      graph.edges = ([["player", "apply", "base"], [node.id, "apply", "additive"], ["apply", ANIM_POSE_OUTPUT_NODE_ID, "pose"]] as const)
        .map(([source, target, targetHandle]) => ({ id: `${source}->${target}`, source, sourceHandle: "pose", target, targetHandle }));
      return document;
    };
    const flinchOf = (layers: ReadonlyArray<{ clipAssetGuid?: string }> | undefined) => {
      const layer = layers?.find(({ clipAssetGuid }) => clipAssetGuid === "flinch") as Record<string, unknown> | undefined;
      return { additive: layer?.additive, additiveBase: layer?.additiveBase, clipName: layer?.clipName, normalisedTime: layer?.normalisedTime, weight: layer?.weight };
    };
    const played = resolveAnimGraphClips(applied({ id: "flinch", type: ANIM_POSE_SEQUENCE_PLAYER_TYPE, data: { assetGuid: "flinch", loop: false } }), clips);
    const node = flinchOf(evaluateAnimGraph(played, evaluateAnimGraph(played, null, 0, {}), 0.1, {}).layers);
    const { actors, emitted, runtime } = setup(applied({ id: "slot", type: "anim.pose.slot", data: {} }));
    runtime.replaceAnimClipCatalog(clips);
    runtime.control(actors[0]!.components[0]!)!.playSlotAnimation({ ...request, animation: "flinch" });
    runtime.tick(0.1);
    const slot = flinchOf((emitted.at(-1) as Extract<CommandMessage, { type: "animState" }>).layers);
    expect(slot).toEqual({ additive: true, additiveBase, clipName: "flinch-clip", normalisedTime: 0.1, weight: 1 });
    expect(slot).toEqual(node);
  });

  it("answers false for an Animation it cannot play, in a later tick than it was asked, also when that asks again at once", () => {
    const { actors, runtime, tick } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog(catalog);
    const control = runtime.control(actors[0]!.components[0]!)!, results: boolean[] = [];
    const again = (): void => {
      const handle = control.playSlotAnimation({ ...request, animation: "missing" });
      expect([handle, runtime.waitSlot(handle, "blendOut")]).toEqual([0, false]);
      settle(runtime.waitSlot(handle, "completed"), (value) => { results.push(value); if (results.length < 50) again(); });
    };
    again();
    // The animation tick of the same world tick.
    runtime.tick(0.1);
    expect(results).toEqual([]);
    for (let count = 1; count <= 3; count++) {
      tick();
      expect(results).toEqual(Array(count).fill(false));
    }
  });

  it.each([
    ["a stop", 0, (control: Control): void => control.stopSlotAnimation("DefaultSlot", 0.3)],
    ["another play on its slot", 0, (control: Control): void => void control.playSlotAnimation({ ...request, blendInSeconds: 0.3, loopCount: 0 })],
    ["a stop once it blends out by itself", 0.5, (control: Control): void => control.stopSlotAnimation("DefaultSlot", 0.3)],
    ["another play once it blends out by itself", 0.5, (control: Control): void => void control.playSlotAnimation({ ...request, blendInSeconds: 0.3, loopCount: 0 })],
  ] as const)("answers a play's completion as soon as %s ends it, before its blend out has run", (_what, blendOutSeconds, end) => {
    const { actors, runtime, tick } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog([{ ...catalog[0]!, durationMs: 1000 }]);
    const control = runtime.control(actors[0]!.components[0]!)!, order: string[] = [];
    const handle = control.playSlotAnimation({ ...request, blendOutSeconds });
    settle(runtime.waitSlot(handle, "blendOut"), (value) => order.push(`blendOut:${value}`));
    settle(runtime.waitSlot(handle, "completed"), (value) => order.push(`completed:${value}`));
    for (let count = 0; count < 7; count++) tick();
    expect(order).toEqual(blendOutSeconds ? ["blendOut:true"] : []);
    end(control);
    tick();
    expect(order).toEqual(["blendOut:true", "completed:false"]);
    for (let count = 0; count < 9; count++) tick();
    expect(order).toHaveLength(2);
  });

  it("holds the end of a play that runs on pause for an object that does not, until the game goes on", () => {
    const { actors, runtime, tick, world } = setup(slottedGraph(), 2);
    runtime.replaceAnimClipCatalog(catalog);
    const [dancer, waiter] = actors as [Actor, Actor], control = runtime.control(dancer.components[0]!)!, order: string[] = [];
    dancer.tickOnPause = true;
    const handle = control.playSlotAnimation({ ...request, loopCount: 0 });
    tick();
    for (const actor of [dancer, waiter]) settle(runtime.waitSlot(handle, "completed", actor), (value) => order.push(`${actor === dancer ? "dancer" : "waiter"}:${value}`));
    world.gamePaused = true;
    control.stopSlotAnimation("DefaultSlot", 0.1);
    const onPause = (actor: Actor) => world.ticksWhilePaused(actor);
    for (let count = 0; count < 4; count++) { world.tick(); runtime.tick(0.1, onPause); }
    expect(order).toEqual(["dancer:false"]);
    world.gamePaused = false;
    tick();
    expect(order).toEqual(["dancer:false", "waiter:false"]);
  });

  it("ends a destroyed actor's plays, so their waits answer false in the next tick", () => {
    const { actors, runtime, tick } = setup(slottedGraph());
    runtime.replaceAnimClipCatalog(catalog);
    const handle = runtime.control(actors[0]!.components[0]!)!.playSlotAnimation({ ...request, loopCount: 0 });
    runtime.tick(0.1);
    const results: boolean[] = [];
    settle(runtime.waitSlot(handle, "completed"), (value) => results.push(value));
    runtime.retireActor(actors[0]!);
    expect(results).toEqual([]);
    tick();
    expect(results).toEqual([false]);
  });

  it("ends every play when the session stops, and forgets the session's graphs and clips", () => {
    const { actors, runtime } = setup(slottedGraph(), 2);
    runtime.replaceAnimClipCatalog(catalog);
    const handles = actors.map((actor) => runtime.control(actor.components[0]!)!.playSlotAnimation({ ...request, loopCount: 0 }));
    runtime.tick(0.1);
    const results: boolean[] = [];
    for (const handle of handles) settle(runtime.waitSlot(handle, "completed"), (value) => results.push(value));
    runtime.cancelPending();
    // The latent continuations resume (and go) at stop, not never.
    expect(results).toEqual([false, false]);
    expect(runtime.waitSlot(handles[0]!, "completed")).toBe(false);
    runtime.dispose();
    expect(runtime.traceStates()).toEqual([]);
    // Neither the graph nor its clips outlive the session.
    expect(runtime.control(actors[0]!.components[0]!)?.playSlotAnimation(request) ?? 0).toBe(0);
  });

  describe("a clip its owner did not load", () => {
    const clips = [...catalog, { guid: "kick", type: "Animation", name: "Kick", clipName: "kick", durationMs: 300 }];
    /** Loads clips not in `loaded`: each waits until the test settles it, as the host's load would. */
    function clipLoader(loaded: readonly string[] = []) {
      const loads: Array<{ guid: string; play: SlotClipLoad }> = [];
      const loader: SlotClipLoader = {
        needsLoad: (guid) => !loaded.includes(guid),
        loadSlotClip: (_component, guid, play) => { loads.push({ guid, play }); },
      };
      return { loader, loads };
    }
    /** The clips the last evaluation showed (structural `animState`, which `animClocks` keeps unchanged). */
    const shown = (emitted: readonly CommandMessage[]) => {
      const latest = [...emitted].reverse().find((command): command is Extract<CommandMessage, { type: "animState" }> => command.type === "animState");
      return (latest?.layers ?? []).map((layer) => layer.clipAssetGuid).filter(Boolean);
    };
    /** Records how each of a play's waits answers. */
    function outcome(runtime: AnimGraphRuntime, handle: number): string[] {
      const answers: string[] = [];
      settle(runtime.waitSlot(handle, "blendOut"), (value) => answers.push(`blendOut:${value}`));
      settle(runtime.waitSlot(handle, "completed"), (value) => answers.push(`completed:${value}`));
      return answers;
    }
    function slotted() {
      const context = setup(slottedGraph());
      context.runtime.replaceAnimClipCatalog(clips);
      return { ...context, control: context.runtime.control(context.actors[0]!.components[0]!)! };
    }

    it("starts the play once the clip loads, and runs On Blend Out and On Completed from that start", () => {
      const { emitted, runtime, control } = slotted();
      const { loader, loads } = clipLoader();
      const handle = control.playSlotAnimation(request, loader);
      expect(handle).toBeGreaterThan(0);
      expect(loads.map((load) => load.guid)).toEqual(["swing"]);
      expect(control.isSlotActive("DefaultSlot")).toBe(true);
      const answers = outcome(runtime, handle);
      // However long the load takes, nothing plays and neither output runs meanwhile.
      for (let tick = 0; tick < 5; tick++) runtime.tick(0.1);
      expect(shown(emitted)).toEqual([]);
      expect(answers).toEqual([]);
      loads[0]!.play.ready();
      runtime.tick(0.1);
      expect(shown(emitted)).toEqual(["swing"]);
      runtime.tick(0.1);
      expect(answers).toEqual(["blendOut:true"]);
      runtime.tick(0.1);
      runtime.tick(0.1);
      expect(answers).toEqual(["blendOut:true", "completed:true"]);
      expect(control.isSlotActive("DefaultSlot")).toBe(false);
    });

    it("lets a later Play Slot Animation on the slot win: the earlier play ends unstarted and its late load plays nothing", () => {
      const { emitted, runtime, control, tick } = slotted();
      const { loader, loads } = clipLoader();
      const first = control.playSlotAnimation(request, loader);
      const firstAnswers = outcome(runtime, first);
      // A loaded clip supersedes the waiting one at once.
      control.playSlotAnimation({ ...request, animation: "kick", loopCount: 0 }, clipLoader(["kick"]).loader);
      expect(firstAnswers).toEqual(["blendOut:false"]);
      expect(loads[0]!.play.current()).toBe(false);
      loads[0]!.play.ready();
      tick();
      tick();
      expect(firstAnswers).toEqual(["blendOut:false", "completed:false"]);
      expect(shown(emitted)).toEqual(["kick"]);

      // Two loading plays: the later one plays, whichever load arrives first.
      const second = control.playSlotAnimation(request, loader);
      const third = control.playSlotAnimation({ ...request, animation: "kick" }, clipLoader().loader);
      const secondAnswers = outcome(runtime, second);
      expect(secondAnswers).toEqual(["blendOut:false"]);
      expect(third).toBeGreaterThan(second);
      loads[1]!.play.ready();
      tick();
      expect(secondAnswers).toEqual(["blendOut:false", "completed:false"]);
      // The slot keeps what it played until its latest request starts.
      expect(shown(emitted)).toEqual(["kick"]);
    });

    it("ends a waiting play on Stop Slot Animation: it is interrupted in the next tick, and its late load plays nothing", () => {
      const { emitted, runtime, control, tick } = slotted();
      const { loader, loads } = clipLoader();
      const handle = control.playSlotAnimation(request, loader);
      const answers = outcome(runtime, handle);
      control.stopSlotAnimation("", 0.2);
      expect(answers).toEqual(["blendOut:false"]);
      expect(control.isSlotActive("DefaultSlot")).toBe(false);
      expect(loads[0]!.play.current()).toBe(false);
      loads[0]!.play.ready();
      tick();
      tick();
      expect(answers).toEqual(["blendOut:false", "completed:false"]);
      expect(shown(emitted)).toEqual([]);
      // Another slot's waiting play is not stopped.
      const other = control.playSlotAnimation({ ...request, slot: "UpperBody" }, loader);
      control.stopSlotAnimation("DefaultSlot", 0);
      expect(loads[1]!.play.current()).toBe(true);
      expect(outcome(runtime, other)).toEqual([]);
    });

    it.each([["later", false], ["at once, in the step that plays it", true]])("ends a waiting play when its load fails %s", (_when, atOnce) => {
      const { emitted, runtime, control, tick } = slotted();
      const { loader, loads } = clipLoader();
      const handle = control.playSlotAnimation(request, atOnce ? { ...loader, loadSlotClip: (_component, _guid, play) => play.failed() } : loader);
      const answers = outcome(runtime, handle);
      if (!atOnce) loads[0]!.play.failed();
      expect(answers).toEqual(["blendOut:false"]);
      expect(control.isSlotActive("DefaultSlot")).toBe(false);
      tick();
      expect(answers).toEqual(["blendOut:false", "completed:false"]);
      expect(shown(emitted)).toEqual([]);
    });

    it("ends a waiting play when its actor is destroyed or the session stops, and never starts it later", () => {
      const { emitted, runtime, control, actors, tick } = slotted();
      const { loader, loads } = clipLoader();
      const destroyed = outcome(runtime, control.playSlotAnimation(request, loader));
      runtime.retireActor(actors[0]!);
      expect(destroyed).toEqual(["blendOut:false"]);
      expect(loads[0]!.play.current()).toBe(false);
      loads[0]!.play.ready();
      tick();
      expect(destroyed).toEqual(["blendOut:false", "completed:false"]);
      expect(shown(emitted)).toEqual([]);

      const { runtime: session, control: live, emitted: sessionEmitted } = slotted();
      const stopped = outcome(session, live.playSlotAnimation(request, loader));
      session.cancelPending();
      expect(stopped).toEqual(["blendOut:false", "completed:false"]);
      expect(loads[1]!.play.current()).toBe(false);
      loads[1]!.play.ready();
      session.tick(0.1);
      expect(shown(sessionEmitted)).toEqual([]);
    });
  });

  it("emits compact binary animClocks on steady-state ticks after the initial structural animState", () => {
    const document = slottedGraph();
    const { actors, emitted, runtime } = setup(document);
    runtime.replaceAnimClipCatalog(catalog);
    runtime.control(actors[0]!.components[0]!)!.playSlotAnimation({ ...request, loopCount: 0 });
    runtime.tick(0.05);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.type).toBe("animState");

    runtime.tick(0.05);
    expect(emitted).toHaveLength(2);
    const clocks = emitted[1];
    expect(clocks?.type).toBe("animClocks");
    if (clocks?.type !== "animClocks") throw new Error("expected animClocks");
    // [slotId, stateNormalisedTime, layerCount, layer0Time, layer0Weight]
    expect(clocks.data[0]).toBe(0);
    expect(clocks.data[1]).toBeCloseTo(0.1, 5);
    expect(clocks.data[2]).toBe(1);
    expect(clocks.data[3]).toBeCloseTo(100 / 300, 5);
    expect(clocks.data[4]).toBeCloseTo(1, 5);
  });

  it("sends no off-screen whenVisible clocks for side-effect-free graphs, and the current ones on re-entry", () => {
    const document = createDefaultAnimGraph();
    const { actors, emitted, runtime } = setup(document);
    actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
    // Initial tick runs while visible (default).
    runtime.tick(0.1);
    expect(emitted).toHaveLength(1);

    // Mark slot 0 off-screen: steady-state ticks emit nothing while invisible.
    runtime.setVisibility(new Uint32Array([0]), 0);
    runtime.tick(0.1);
    runtime.tick(0.1);
    expect(emitted).toHaveLength(1);

    // Return slot 0 to view: 0.1 s seen, 0.2 s unseen and this tick are 0.4 s.
    runtime.setVisibility(new Uint32Array([1]), 0);
    runtime.tick(0.1);
    expect(emitted).toHaveLength(2);
    const clocks = emitted[1];
    expect(clocks?.type).toBe("animClocks");
    if (clocks?.type === "animClocks") expect(clocks.data[1]).toBeCloseTo(0.4, 5);

    // A graph with state/clip events keeps sending its clocks off-screen.
    const withEvents = createDefaultAnimGraph();
    withEvents.stateMachine.states[0]!.events = { enter: "Started" };
    const ev = setup(withEvents);
    ev.actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
    ev.runtime.tick(0.1);
    ev.runtime.setVisibility(new Uint32Array([0]), 0);
    ev.runtime.tick(0.1);
    expect(ev.emitted).toHaveLength(2);

    // A Blend Space whose sample carries clip events or root motion keeps sending its clocks off-screen too.
    const makeBlendSpaceDoc = (sampleExtra: Record<string, unknown>) => {
      const doc = createDefaultAnimGraph();
      doc.stateMachine.states[0]!.stateGraph.nodes.push({
        id: "bs-1",
        type: "blendSpacePlayer",
        position: { x: 0, y: 0 },
        data: {
          blendSpace: {
            axes: [{ name: "Speed", min: 0, max: 1 }],
            samples: [{ x: 0, clipAssetGuid: "clip-1", clipName: "Walk", durationMs: 1000, ...sampleExtra }],
          },
        },
      });
      return doc;
    };

    const bsEvents = setup(makeBlendSpaceDoc({ events: [{ name: "Step", time: 0.5 }] }));
    bsEvents.actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
    bsEvents.runtime.tick(0.1);
    bsEvents.runtime.setVisibility(new Uint32Array([0]), 0);
    bsEvents.runtime.tick(0.1);
    expect(bsEvents.emitted).toHaveLength(2);

    const bsRootMotion = setup(makeBlendSpaceDoc({ rootMotion: { bone: "Hips", durationMs: 1000, frames: [], positions: [], yaws: [] } }));
    bsRootMotion.actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
    bsRootMotion.runtime.tick(0.1);
    bsRootMotion.runtime.setVisibility(new Uint32Array([0]), 0);
    bsRootMotion.runtime.tick(0.1);
    expect(bsRootMotion.emitted).toHaveLength(2);

    // A Blend Space without events or root motion sends none off-screen.
    const bsPlain = setup(makeBlendSpaceDoc({}));
    bsPlain.actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
    bsPlain.runtime.tick(0.1);
    bsPlain.runtime.setVisibility(new Uint32Array([0]), 0);
    bsPlain.runtime.tick(0.1);
    expect(bsPlain.emitted).toHaveLength(1);
  });

  it("runs an off-screen When Visible State Machine as Always does, sending no pose clocks until it is seen", () => {
    const document = createDefaultAnimGraph();
    const attackId = document.stateMachine.states[0]!.id;
    document.stateMachine.states[0]!.name = "Attack";
    setStateClip(document, attackId, { assetGuid: "slash", clipName: "slash", durationMs: 10_000, loop: true });
    addClipState(document, "rest", "Rest", { assetGuid: "rest", clipName: "rest", durationMs: 10_000, loop: true });
    addTransition(document, "attack-rest", attackId, "rest", 0.2);
    let attackOver = false;
    const start = (tickMode: string) => {
      const made = setup(document);
      made.invokeAnimRule.mockImplementation(() => ({ enter: attackOver, exit: true }));
      const component = made.actors[0]!.components[0]!;
      component.setVariable("tickMode", tickMode);
      return { ...made, stateName: () => made.runtime.getCurrentState(component)?.name };
    };
    const always = start("always");
    const unseen = start("whenVisible");
    /** Ticks both graphs, which must stay in the same state at the same time, and returns what the unseen one sent. */
    const tick = () => {
      const sent = unseen.emitted.length;
      always.runtime.tick(0.1);
      unseen.runtime.tick(0.1);
      expect(unseen.runtime.traceStates()[0]!.state).toEqual(always.runtime.traceStates()[0]!.state);
      return unseen.emitted.slice(sent);
    };
    tick();
    unseen.runtime.setVisibility(new Uint32Array([0]), 0);
    expect(tick()).toEqual([]);
    expect(unseen.stateName()).toBe("Attack");

    // The transition fires unseen. Only the change is sent, marked for render to hold; none of the ticks after it are.
    attackOver = true;
    const change = tick();
    expect(unseen.stateName()).toBe("Rest");
    expect(change).toEqual([expect.objectContaining({ type: "animState", stateId: "rest", whenVisible: true })]);
    for (let i = 0; i < 3; i++) tick();
    const settled = unseen.emitted.at(-1);
    expect(settled?.type === "animState" ? settled.layers?.map((layer) => layer.clipAssetGuid) : null).toEqual(["rest"]);
    for (let i = 0; i < 5; i++) expect(tick()).toEqual([]);

    // Seen again: the first tick sends exactly what Always sends, 0.9 s (the ticks since it entered) into Rest's 10 s clip.
    unseen.runtime.setVisibility(new Uint32Array([1]), 0);
    const [clocks] = tick();
    expect(clocks).toEqual(always.emitted.at(-1));
    expect(clocks?.type === "animClocks" ? clocks.data[3] : null).toBeCloseTo(0.09, 5);
  });

  it("starts a slot play or a jumped-to state at its start after off-screen time, which only what already played gets", () => {
    const offScreen = (document: AnimGraphDocument) => {
      const made = setup(document);
      made.actors[0]!.components[0]!.setVariable("tickMode", "whenVisible");
      made.runtime.tick(0.1);
      made.runtime.setVisibility(new Uint32Array([0]), 0);
      for (let i = 0; i < 5; i++) made.runtime.tick(0.1);
      return made;
    };
    const slot = offScreen(slottedGraph());
    slot.runtime.replaceAnimClipCatalog(catalog);
    const control = slot.runtime.control(slot.actors[0]!.components[0]!)!;
    const handle = control.playSlotAnimation(request);
    const order: string[] = [];
    settle(slot.runtime.waitSlot(handle, "blendOut"), (value) => order.push(`blendOut:${value}`));
    slot.runtime.tick(0.1);
    // 0.1 s into the 0.3 s clip, not 0.6 s and over.
    expect(order).toEqual([]);
    expect(control.isSlotActive("DefaultSlot")).toBe(true);
    const state = slot.emitted.at(-1) as Extract<CommandMessage, { type: "animState" }>;
    expect(state.layers?.map((layer) => [layer.clipAssetGuid, layer.normalisedTime])).toEqual([["swing", expect.closeTo(1 / 3, 5)]]);
    // The state under it got the time it missed: 0.1 s seen, 0.5 s unseen and this tick.
    expect((slot.runtime.traceStates()[0]?.state as { timeMs?: number }).timeMs).toBeCloseTo(700);

    const withRun = createDefaultAnimGraph();
    withRun.stateMachine.states.push({ ...withRun.stateMachine.states[0]!, id: "run", name: "Run" });
    const jump = offScreen(withRun);
    jump.runtime.control(jump.actors[0]!.components[0]!)!.jumpToState("Run");
    jump.runtime.tick(0.1);
    expect(jump.runtime.traceStates()[0]?.state).toMatchObject({ stateId: "run", timeMs: expect.closeTo(100) });
  });

  it("transitions animClocks compaction cleanly across loops, finishes, state changes, modifiers, and playAnimationOwns handovers", () => {
    const document = createDefaultAnimGraph();
    const idle = document.stateMachine.states[0]!;
    idle.stateGraph.nodes = idle.stateGraph.nodes.map((node) =>
      node.id === "player"
        ? { ...node, data: { ...node.data, assetGuid: "walk", durationMs: 200, loop: true } }
        : node);
    document.stateMachine.states.push({
      id: "attack",
      name: "Attack",
      position: { x: 240, y: 0 },
      stateGraph: {
        nodes: [
          {
            id: "atk-player",
            type: ANIM_POSE_SEQUENCE_PLAYER_TYPE,
            position: { x: 0, y: 0 },
            data: { assetGuid: "slash", clipName: "slash", durationMs: 100, loop: false },
          },
          {
            id: "atk-mod",
            type: ANIM_CONTROL_LOOK_AT_TYPE,
            position: { x: 120, y: 0 },
            data: { bone: "head", target: [0, 1, 2], alpha: 1 },
          },
          { id: ANIM_POSE_OUTPUT_NODE_ID, type: "anim.pose.output", position: { x: 260, y: 0 }, data: { __protected: true } },
        ],
        edges: [
          { id: "e1", source: "atk-player", sourceHandle: "pose", target: "atk-mod", targetHandle: "sourcePose" },
          { id: "e2", source: "atk-mod", sourceHandle: "pose", target: ANIM_POSE_OUTPUT_NODE_ID, targetHandle: "pose" },
        ],
      },
    });

    const { actors, emitted, gate, runtime } = setup(document);
    const component = actors[0]!.components[0]!;

    // Tick 1: initial full animState.
    runtime.tick(0.05);
    expect(emitted.at(-1)?.type).toBe("animState");

    // Tick 2: steady-state looping clip compacts to animClocks.
    runtime.tick(0.05);
    expect(emitted.at(-1)?.type).toBe("animClocks");

    // Tick 3: crossing the 200ms loop boundary sets justLooped -> full animState.
    runtime.tick(0.15);
    const looped = emitted.at(-1);
    expect(looped?.type).toBe("animState");
    expect(looped?.type === "animState" ? looped.justLooped : false).toBe(true);

    // Tick 4 clears justLooped back to false (emits animState), then Tick 5 compacts to animClocks.
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animState");
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animClocks");

    // Tick 5: jumping to a state with different clip + boneModifier emits full animState.
    runtime.jumpToState(component, "Attack");
    runtime.tick(0.04);
    const attackState = emitted.at(-1);
    expect(attackState?.type).toBe("animState");
    if (attackState?.type === "animState") {
      expect(attackState.stateId).toBe("attack");
      expect(attackState.boneModifiers).toHaveLength(1);
    }

    // Tick 6: states carrying boneModifiers cannot compact into animClocks and keep emitting full animState.
    runtime.tick(0.04);
    expect(emitted.at(-1)?.type).toBe("animState");

    // Tick 7: finishing the non-looping clip sets justFinished -> full animState.
    runtime.tick(0.05);
    const finished = emitted.at(-1);
    expect(finished?.type).toBe("animState");
    expect(finished?.type === "animState" ? finished.justFinished : false).toBe(true);

    // Tick 8..9: jumping back to Idle (no modifiers) re-emits animState then compacts to animClocks.
    runtime.jumpToState(component, idle.id);
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animState");
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animClocks");

    // Tick 10..12: playAnimationOwns handover suppresses output, then returning control emits full animState before compacting.
    const countBeforeOwn = emitted.length;
    gate.playAnimationOwns = true;
    runtime.tick(0.02);
    expect(emitted).toHaveLength(countBeforeOwn);
    gate.playAnimationOwns = false;
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animState");
    runtime.tick(0.02);
    expect(emitted.at(-1)?.type).toBe("animClocks");
  });
});
