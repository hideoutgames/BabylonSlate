import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE,
  ANIM_POSE_BLEND_SPACE_PLAYER_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  ANIM_POSE_SLOT_TYPE,
  animExitTimeReached,
  animRootMotionDelta,
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  evaluateAnimGraph,
  type AnimClipEvent,
  type AnimEvalState,
  type AnimGraphDimension,
  type AnimGraphDocument,
  type AnimGraphInputs,
  type AnimSlotRequest,
} from "./index";

/** A Play Rate below 0 plays a clip from its end to its start, as Unreal's players and montages do. */

type Node = SerializedGraph["nodes"][number];
const event = (name: string, timeMs: number, durationMs = 0): AnimClipEvent => ({ name, timeMs, durationMs, triggerWeight: 0, action: null });
/** Walks 2 along Z in a second, evenly. */
const WALK = { bone: "hips", track: { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 1, 2], yaw: [0, 0, 0] } };
const clip = { assetGuid: "walk", clipName: "walk", durationMs: 1000, loop: true, rootMotion: WALK, events: [event("Early", 250), event("Late", 750), event("Swish", 400, 200)] };

const BLEND_SPACE = { eventMode: "highestWeight", axes: [{ min: 0, max: 2, wrap: false, smoothingSeconds: 0 }], samples: [
  { animationGuid: "walk", clipName: "walk", durationMs: 1000, x: 0, y: 0, rateScale: 1, events: clip.events, rootMotion: WALK }, { animationGuid: "run", clipName: "run", durationMs: 1000, x: 2, y: 0, rateScale: 1 },
] };

/** One state of one player into the output. */
function graph(data: Record<string, unknown>, type?: string, dimension: AnimGraphDimension = "3d"): AnimGraphDocument {
  const frame = dimension === "2d", output = { id: ANIM_POSE_OUTPUT_NODE_ID, type: frame ? "anim.frame.output" : "anim.pose.output", position: { x: 0, y: 0 }, data: { __protected: true } };
  const player: Node = { id: "player", type: type ?? (frame ? "anim.frame.spritePlayer" : "anim.pose.sequencePlayer"), position: { x: 0, y: 0 }, data };
  return { ...createDefaultAnimGraph("Back", { dimension }), stateMachine: { entryStateId: "main", transitions: [], states: [{ id: "main", name: "Main", position: { x: 0, y: 0 },
    stateGraph: { nodes: [player, output], edges: [{ id: "e", source: "player", sourceHandle: frame ? "frame" : "pose", target: output.id, targetHandle: frame ? "frame" : "pose" }] } }] } };
}

/** Ticks of `dt` seconds, each with where the clip is, what fired and how far it moved. */
function run(doc: AnimGraphDocument, ticks: number, dt = 0.2, inputs: (tick: number) => AnimGraphInputs = () => ({})) {
  let state: AnimEvalState | null = null;
  return Array.from({ length: ticks }, (_, tick) => {
    state = evaluateAnimGraph(doc, state, dt, inputs(tick));
    return state;
  });
}
const at = (states: AnimEvalState[], guid = "walk") => states.map((state) => Number((state.layers.find((layer) => layer.clipAssetGuid === guid)?.normalisedTime ?? Number.NaN).toFixed(6)));
const fired = (states: AnimEvalState[]) => states.flatMap((state) => (state.events ?? []).map((entry) => (entry.phase === "event" ? entry.name : `${entry.name} ${entry.phase}`)));

describe("a Play Rate below 0", () => {
  it.each(["3d", "2d"] as const)("plays a %s clip from its end to its start, at that speed, and holds its first frame once through", (dimension) => {
    const states = run(graph({ ...clip, loop: false, "default:playRate": -2 }, undefined, dimension), 4);
    expect(at(states)).toEqual([0.6, 0.2, 0, 0]);
    expect(states.map((state) => state.facts.justFinished)).toEqual([false, false, true, false]);
    // How far it has played, and what is left, count the way it plays; the normalized time is the place in the clip.
    expect([states[1]!.facts.normalisedTime, states[1]!.facts.remainingRatio, states[1]!.facts.remainingSeconds, states[1]!.facts.elapsedSeconds].map((value) => Number(value.toFixed(6)))).toEqual([0.2, 0.2, 0.1, 0.4]);
    expect(states.map((state) => animExitTimeReached(state.facts, 0.75))).toEqual([false, true, true, true]);
  });

  it("starts over at the end in a loop, and counts each pass", () => {
    const states = run(graph({ ...clip, "default:playRate": -1 }), 11);
    expect(at(states)).toEqual([0.8, 0.6, 0.4, 0.2, 1, 0.8, 0.6, 0.4, 0.2, 1, 0.8]);
    expect(states.at(-1)!.facts.loopCount).toBe(2);
    expect(states.map((state) => state.facts.justLooped)).toEqual([false, false, false, false, true, false, false, false, false, true, false]);
    expect(states.flatMap((state, tick) => (animExitTimeReached(state.facts, 0.5) ? [tick] : []))).toEqual([2, 7]);
  });

  it("starts at a Start Position given to it, and turns around where it is when the rate changes", () => {
    expect(at(run(graph({ ...clip, loop: false, "default:playRate": -1, "default:startPosition": 0.5 }), 3))).toEqual([0.3, 0.1, 0]);
    const rate = (tick: number): AnimGraphInputs => ({ poseData: () => ({ player: { playRate: tick < 3 ? 1 : tick < 5 ? -1 : 0 } }) });
    expect(at(run(graph(clip), 7, 0.2, rate))).toEqual([0.2, 0.4, 0.6, 0.4, 0.2, 0.2, 0.2]);
  });

  it("fires its Animation Events in the order it passes them, a window from its end to its begin", () => {
    expect(fired(run(graph({ ...clip, loop: false, "default:playRate": -1 }), 6))).toEqual(["Late", "Swish begin", "Swish end", "Early"]);
    expect(fired(run(graph({ ...clip, "default:playRate": -1 }), 1, 1.5))).toEqual(["Late", "Swish begin", "Swish end", "Early", "Late", "Swish begin"]);
    // As it does forwards.
    expect(fired(run(graph(clip), 1, 1.5))).toEqual(["Early", "Swish begin", "Swish end", "Late", "Early", "Swish begin"]);
  });

  it("moves the actor back by its root motion, through a loop's start and along a curve it came", () => {
    const states = run(graph({ ...clip, "default:playRate": -1 }), 12, 0.15);
    expect(states.reduce((sum, state) => sum + (state.rootMotion?.z ?? 0), 0)).toBeCloseTo(-12 * 0.15 * 2, 6);
    // A clip that turns as it walks: back and forth is where it was.
    const track = { durationMs: 1000, stepMs: 500, x: [0, 0.5, 2], z: [0, 1.5, 2], yaw: [0, 45, 90] };
    const there = animRootMotionDelta(track, { from: 0.4, to: 1.7, inclusive: false, loop: true });
    const back = animRootMotionDelta(track, { from: 0.7, to: -0.6, inclusive: false, loop: true, backwards: true });
    const turned = (there.yaw * Math.PI) / 180;
    expect(back.yaw).toBeCloseTo(-there.yaw, 9);
    expect(there.x + back.x * Math.cos(turned) + back.z * Math.sin(turned)).toBeCloseTo(0, 9);
    expect(there.z + back.z * Math.cos(turned) - back.x * Math.sin(turned)).toBeCloseTo(0, 9);
  });

  it("plays Blend Spaces backwards from the end of their cycle, in 3D and as sprites", () => {
    for (const [type, dimension] of [[ANIM_POSE_BLEND_SPACE_PLAYER_TYPE, "3d"], [ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE, "2d"]] as const) {
      const states = run(graph({ assetGuid: "space", blendSpace: BLEND_SPACE, "default:playRate": -1, "default:x": 0 }, type, dimension), 7);
      expect(at(states)).toEqual([0.8, 0.6, 0.4, 0.2, 1, 0.8, 0.6]);
      expect(fired(states)).toEqual(["Late", "Swish begin", "Swish end", "Early", "Late", "Swish begin"]);
      if (dimension === "3d") expect(states.reduce((sum, state) => sum + (state.rootMotion?.z ?? 0), 0)).toBeCloseTo(-2.8, 6);
    }
  });

  it("takes its Sync Group along backwards while it leads", () => {
    const doc = graph({ ...clip, syncGroup: "feet", "default:playRate": -1 });
    const states = run(doc, 7);
    expect(at(states)).toEqual([0.8, 0.6, 0.4, 0.2, expect.closeTo(0, 6), 0.8, 0.6]);
    expect(fired(states)).toEqual(["Late", "Swish begin", "Swish end", "Early", "Late", "Swish begin"]);
    expect(states.at(-1)!.facts.loopCount).toBe(1);
  });

  it.each([500, 1000, 2000])("counts each pass of a Sync Group of %s ms clips that lands exactly on its start", (durationMs) => {
    const doc = graph({ ...clip, durationMs, events: [event("Start", 0)], syncGroup: "feet", "default:playRate": -1 });
    // The event is at the clip's start and end, which are one place: it also fires as the clip begins.
    for (const ticks of [32, 64]) {
      const passes = 4, states = run(doc, (ticks * durationMs * passes) / 1000 + 1, 1 / ticks), loops = states.filter((state) => state.facts.justLooped).length;
      expect([loops, states.at(-1)!.facts.loopCount, fired(states).length]).toEqual([passes, passes, passes + 1]);
      expect(states.filter((state) => animExitTimeReached(state.facts, 1))).toHaveLength(passes);
    }
  });

  it("holds the frame it is at when the rate becomes 0 at the end of its loop, and counts no pass", () => {
    const rate = (value: number): AnimGraphInputs => ({ poseData: () => ({ player: { playRate: value } }) });
    // Backwards by 0.25 a tick: the fourth lands on the clip's start, which is the end of the next pass.
    const states = run(graph(clip), 7, 0.25, (tick) => rate(tick < 4 ? -1 : tick < 6 ? 0 : -1));
    expect(at(states)).toEqual([0.75, 0.5, 0.25, 1, 1, 1, 0.75]);
    expect(states.map((state) => [state.facts.loopCount, state.facts.justLooped])).toEqual([[0, false], [0, false], [0, false], [1, true], [1, false], [1, false], [1, false]]);
  });

  it.each<[string, number, Record<string, unknown>, string?]>([
    ["a clip", 0.4, { ...clip, loop: false }],
    // A group turns a tick after its leader.
    ["a looping clip that leads a Sync Group", 0.3, { ...clip, syncGroup: "feet" }],
    ["a Blend Space", 0.4, { assetGuid: "space", blendSpace: BLEND_SPACE, "default:x": 0 }, ANIM_POSE_BLEND_SPACE_PLAYER_TYPE],
  ])("keeps counting the way %s last played while its rate is 0, as on a ladder whose climber rests", (_what, played, data, type) => {
    // Up for eight ticks, two back down, then at rest near the top.
    const rate = (tick: number) => (tick < 8 ? 1 : tick < 10 ? -1 : 0);
    const states = run(graph(data, type), 14, 0.1, (tick) => ({ poseData: () => ({ player: { playRate: rate(tick) } }) }));
    const facts = states.slice(10).map((state) => [state.facts.elapsedSeconds / state.facts.durationSeconds, state.facts.remainingRatio].map((value) => Number(value.toFixed(2))));
    expect(facts).toEqual(Array.from({ length: 4 }, () => [played, 1 - played]));
    expect(states.slice(10).map((state) => animExitTimeReached(state.facts, 0.55))).toEqual([false, false, false, false]);
  });

  it("leaves a state by its exit rules when it has played through", () => {
    const doc = graph({ ...clip, loop: false, "default:playRate": -1 }), rest = graph({ assetGuid: "idle", clipName: "idle", durationMs: 1000, loop: true }).stateMachine.states[0]!;
    doc.stateMachine.states.push({ ...rest, id: "idle" });
    doc.stateMachine.transitions.push({ id: "t", fromStateId: "main", toStateId: "idle", blendSeconds: 0, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() });
    const states = run(doc, 7, 0.2, () => ({ decideTransition: (_row, facts) => ({ enter: true, exit: animExitTimeReached(facts, 1) }) }));
    expect(states.map((state) => state.stateId)).toEqual(["main", "main", "main", "main", "idle", "idle", "idle"]);
  });
});

describe("a slot animation at a Play Rate below 0", () => {
  const slots = graph({}, ANIM_POSE_SLOT_TYPE);
  const play = (extra: Partial<Extract<AnimSlotRequest, { kind: "play" }>> = {}): AnimSlotRequest => ({
    kind: "play", id: 1, slot: "DefaultSlot", clip: { assetGuid: "walk", clipName: "walk", clipKind: "animation", durationMs: 1000, events: clip.events, rootMotion: WALK },
    blendInSeconds: 0, blendOutSeconds: 0, playRate: -1, loopCount: 1, startSeconds: 0, ...extra,
  });
  const played = (request: AnimSlotRequest, ticks: number) => run(slots, ticks, 0.2, (tick) => (tick === 0 ? { slotRequests: [request] } : {}));
  const phases = (states: AnimEvalState[]) => states.flatMap((state, tick) => (state.slotEvents ?? []).map((entry) => `${tick} ${entry.phase}`));

  it("plays from the clip's end and ends at its start, with its events in reverse order and its root motion back", () => {
    const states = played(play(), 6);
    expect(at(states).slice(0, 4)).toEqual([0.8, 0.6, 0.4, 0.2]);
    expect(phases(states)).toEqual(["4 blendOut", "4 completed"]);
    expect(fired(states)).toEqual(["Late", "Swish begin", "Swish end", "Early"]);
    expect(states.reduce((sum, state) => sum + (state.rootMotion?.z ?? 0), 0)).toBeCloseTo(-2, 6);
  });

  it.each([1, 3, 4])("fires every pass's events once and moves back by each, when a tick goes through the last %s of its passes", (passes) => {
    const loops = 4, first = (loops - passes + 0.5) * 1000;
    const play4 = play({ loopCount: loops, blendOutSeconds: 0 });
    // Half a pass into the last ones, then all the rest in one tick: nothing is left for a later one.
    let state = evaluateAnimGraph(slots, null, 0, { slotRequests: [play4] });
    const states = [state];
    for (const dt of [first / 1000, 10, 0.1]) states.push(state = evaluateAnimGraph(slots, state, dt, {}));
    expect(fired(states).filter((name) => name === "Early")).toHaveLength(loops);
    expect(fired(states).filter((name) => name === "Late")).toHaveLength(loops);
    expect(states.reduce((sum, entry) => sum + (entry.rootMotion?.z ?? 0), 0)).toBeCloseTo(-2 * loops, 6);
  });

  it("blends out before its start, plays its Loop Count, and from a Start Time back to the start", () => {
    expect(phases(played(play({ blendOutSeconds: 0.4 }), 6))).toEqual(["2 blendOut", "4 completed"]);
    const twice = played(play({ loopCount: 2 }), 11);
    expect(phases(twice)).toEqual(["9 blendOut", "9 completed"]);
    expect(fired(twice).filter((name) => name === "Early")).toHaveLength(2);
    const partly = played(play({ startSeconds: 0.6 }), 4);
    expect([at(partly).slice(0, 2), phases(partly)]).toEqual([[0.4, 0.2], ["2 blendOut", "2 completed"]]);
  });
});
