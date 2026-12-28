import { describe, expect, it } from "vitest";
import {
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  createStateGraph,
  evaluateAnimGraph,
  resolveAnimGraphClips,
  type AnimClipCatalogEntry,
  type AnimEvalState,
  type AnimGraphDocument,
  type AnimGraphInputs,
  type AnimState,
} from "./index";

/** A state playing one looping clip of `durationMs`, its player in `syncGroup` when given. */
function state(id: string, durationMs: number, syncGroup?: string, loop = true): AnimState {
  const stateGraph = createStateGraph("3d", { assetGuid: id, clipName: id, durationMs, loop });
  if (syncGroup) {
    stateGraph.nodes = stateGraph.nodes.map((node) => (node.id === "player" ? { ...node, data: { ...node.data, syncGroup } } : node));
  }
  return { id, name: id, position: { x: 0, y: 0 }, stateGraph };
}

/** Walk (1 s) → Run (0.5 s) with a 0.4 s blend while Go is set. */
function walkRun(group: string | undefined, runLoops = true): AnimGraphDocument {
  return {
    ...createDefaultAnimGraph("Loco"),
    stateMachine: {
      entryStateId: "walk",
      states: [state("walk", 1000, group), state("run", 500, group, runLoops)],
      transitions: [{ id: "walk-to-run", fromStateId: "walk", toStateId: "run", blendSeconds: 0.4, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() }],
    },
  };
}

/** The clip `id` with a footstep a quarter in, travelling 100 a pass. */
const stride = (id: string, durationMs: number): AnimClipCatalogEntry => ({
  guid: id, type: "Animation", name: id, clipName: id, durationMs,
  events: [{ name: `${id}Step`, timeMs: durationMs / 4, durationMs: 0, triggerWeight: 0, action: null }],
  rootMotion: { bone: "hips", track: { durationMs, stepMs: durationMs, x: [0, 0], z: [0, 100], yaw: [0, 0] } },
} as unknown as AnimClipCatalogEntry);

/** What `seconds` at 60 Hz fires by event name, its travel, and the furthest one tick moves. */
function play(doc: AnimGraphDocument, seconds: number, enterAt = -1) {
  let current: AnimEvalState | null = null;
  const fired: Record<string, number> = {};
  let travel = 0, furthest = 0;
  for (let tick = 0; tick < Math.round(seconds * 60); tick += 1) {
    current = evaluateAnimGraph(doc, current, 1 / 60, go(tick === enterAt));
    for (const event of current.events ?? []) fired[event.name] = (fired[event.name] ?? 0) + 1;
    travel += current.rootMotion?.z ?? 0;
    furthest = Math.max(furthest, current.rootMotion?.z ?? 0);
  }
  return { fired, travel, furthest };
}

const go = (on: boolean): AnimGraphInputs => ({ decideTransition: () => ({ enter: on, exit: true }) });
const timeOf = (state: AnimEvalState, guid: string) => state.layers.find((layer) => layer.clipAssetGuid === guid)?.normalisedTime;

function walkThenRun(doc: AnimGraphDocument) {
  let current = evaluateAnimGraph(doc, null, 0, go(false));
  for (let i = 0; i < 4; i += 1) current = evaluateAnimGraph(doc, current, 0.1, go(false));
  const entered = evaluateAnimGraph(doc, current, 0.1, go(true));
  return { walked: current, entered, blending: evaluateAnimGraph(doc, entered, 0.1, go(false)) };
}

describe("Sync Groups", () => {
  it("starts a state entered with a blend at the group's phase, so the stride carries on", () => {
    const { walked, entered } = walkThenRun(walkRun("Locomotion"));
    expect(timeOf(walked, "walk")).toBeCloseTo(0.4, 6);
    // The tick that enters Run advances the group by Walk's cycle to 0.5; Run joins there instead of at 0.
    expect(entered.stateId).toBe("run");
    expect(timeOf(entered, "run")).toBeCloseTo(0.5, 6);
    expect(timeOf(entered, "walk")).toBeCloseTo(0.5, 6);
    expect(entered.normalisedTime).toBeCloseTo(0.5, 6);
  });

  it("is led by the state blended into once it has played a tick", () => {
    const { entered, blending } = walkThenRun(walkRun("Locomotion"));
    // Walk led the entering tick (1 s cycle): +0.1. Run leads from here, a 0.5 s cycle: +0.2 a tenth of a second.
    expect(timeOf(blending, "run")).toBeCloseTo(0.6, 6);
    expect(timeOf(blending, "walk")).toBeCloseTo(0.6, 6);
    const later = evaluateAnimGraph(walkRun("Locomotion"), blending, 0.1, go(false));
    expect(timeOf(later, "run")).toBeCloseTo(0.8, 6);
    expect(later.normalisedTime).toBeCloseTo(0.8, 6);
    expect(entered.syncGroups?.Locomotion).toEqual({ phase: expect.closeTo(0.5, 6), cycleMs: 1000 });
  });

  it("keeps two states of one Animation at one time through their blend, which without a group each start their own", () => {
    const times = (syncGroup?: string) => {
      const doc = { ...createDefaultAnimGraph("Loco"), stateMachine: { ...walkRun(syncGroup).stateMachine, states: [state("walk", 1000, syncGroup), { ...state("run", 1000, syncGroup), stateGraph: state("walk", 1000, syncGroup).stateGraph }] } };
      return walkThenRun(doc).blending.layers.map((layer) => [layer.stateId, layer.clipAssetGuid, Number(layer.normalisedTime.toFixed(6))]);
    };
    expect(times("Locomotion")).toEqual([["walk", "walk", 0.6], ["run", "walk", 0.6]]);
    expect(times()).toEqual([["walk", "walk", 0.6], ["run", "walk", 0.1]]);
  });

  it("leaves players without a group, and players that do not loop, on their own time", () => {
    const { entered } = walkThenRun(walkRun(undefined));
    expect(timeOf(entered, "run")).toBe(0);
    expect(entered.syncGroups).toBeUndefined();
    const { entered: oneShot } = walkThenRun(walkRun("Locomotion", false));
    expect(timeOf(oneShot, "run")).toBe(0);
  });

  it.each([[1, 4, 400], [0.5, 2, 200], [2, 8, 800]])("at Play Rate %s fires a member's event %i times and travels %i in four passes' time", (playRate, steps, travel) => {
    const walk = state("walk", 1000, "Locomotion");
    walk.stateGraph.nodes = walk.stateGraph.nodes.map((node) => (node.id === "player" ? { ...node, data: { ...node.data, "default:playRate": playRate } } : node));
    const doc = { ...createDefaultAnimGraph("Loco"), stateMachine: { entryStateId: "walk", states: [walk], transitions: [] } };
    const played = play(resolveAnimGraphClips(doc, [stride("walk", 1000)]), 4);
    expect(played.fired).toEqual({ walkStep: steps });
    expect(played.travel).toBeCloseTo(travel, 0);
  });

  it("carries the stride through a crossfade between clips of different lengths, wherever it starts", () => {
    const doc = resolveAnimGraphClips(walkRun("Locomotion"), [stride("walk", 1000), stride("run", 500)]);
    // Run, the faster clip, passes in 30 ticks: 100 / 30 a tick, whichever leads.
    for (let enterAt = 1; enterAt <= 60; enterAt += 1) expect(play(doc, 2, enterAt).furthest).toBeCloseTo(3.333, 2);
  });

  it("plays nothing from before the phase of a group that another member starts in the same tick", () => {
    // Walk starts half a pass in and starts the group there; Run, blended with it, has no Start Position of its own.
    const walk = state("walk", 1000, "Locomotion"), [run] = state("run", 1000, "Locomotion").stateGraph.nodes;
    walk.stateGraph.nodes = [...walk.stateGraph.nodes.map((node) => (node.id === "player" ? { ...node, data: { ...node.data, "default:startPosition": 0.5 } } : node)),
      { ...run!, id: "run" }, { id: "blend", type: "anim.pose.blend", position: { x: 0, y: 0 }, data: { "default:alpha": 0.5 } }];
    const [output] = walk.stateGraph.edges;
    walk.stateGraph.edges = [{ ...output!, target: "blend", targetHandle: "a" }, { ...output!, id: "b", source: "run", target: "blend", targetHandle: "b" }, { ...output!, id: "out", source: "blend" }];
    const doc = { ...createDefaultAnimGraph("Loco"), stateMachine: { entryStateId: "walk", states: [walk], transitions: [] } };
    const first = evaluateAnimGraph(resolveAnimGraphClips(doc, [stride("walk", 1000), stride("run", 1000)]), null, 1 / 60, go(false));
    expect([timeOf(first, "walk"), timeOf(first, "run")]).toEqual([expect.closeTo(0.5167, 4), expect.closeTo(0.5167, 4)]);
    expect(first.events ?? []).toEqual([]);
    // One tick of a pass that travels 100, not the half pass before it.
    expect(first.rootMotion?.z ?? 0).toBeLessThan(1.7);
  });

  it("plays nothing from before the phase a member joins at", () => {
    // Half a cycle in, past both footsteps.
    const { entered } = walkThenRun(resolveAnimGraphClips(walkRun("Locomotion"), [stride("walk", 1000), stride("run", 500)]));
    expect(entered.stateId).toBe("run");
    expect(entered.events ?? []).toEqual([]);
    // Walk's tenth of a pass alone.
    expect(entered.rootMotion?.z ?? 0).toBeLessThanOrEqual(10.001);
  });
});
