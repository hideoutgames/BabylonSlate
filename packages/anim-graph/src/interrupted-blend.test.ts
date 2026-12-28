import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  ANIM_CONTROL_LOOK_AT_TYPE,
  ANIM_MAX_MIXED_STATES,
  ANIM_POSE_BLEND_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  ANIM_POSE_SEQUENCE_PLAYER_TYPE,
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  evaluateAnimGraph,
  resolveAnimGraphClips,
  type AnimClipCatalogEntry,
  type AnimEvalState,
  type AnimGraphDocument,
} from "./index";

type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const wire = (source: string, target: string, targetHandle: string) => ({ id: `${source}->${target}:${targetHandle}`, source, sourceHandle: "pose", target, targetHandle });
const output = node(ANIM_POSE_OUTPUT_NODE_ID, "anim.pose.output", { __protected: true });

/** A 2 s clip that travels 200 along Z a pass, with an event at `eventMs` and a window from 0.1 s to 1.9 s. */
const clip = (id: string, eventMs: number): AnimClipCatalogEntry => ({
  guid: id, type: "Animation", name: id, clipName: id, durationMs: 2000,
  events: [
    { name: `${id}Window`, timeMs: 100, durationMs: 1800, triggerWeight: 0.01, action: null },
    { name: `${id}Step`, timeMs: eventMs, durationMs: 0, triggerWeight: 0.3, action: null },
  ],
  rootMotion: { bone: "hips", track: { durationMs: 2000, stepMs: 1000, x: [0, 0, 0], z: [0, 100, 200], yaw: [0, 0, 0] } },
});

/** Looks at (`x`, 0, 0) over the state's clip. */
const looking = (id: string, x: number): SerializedGraph => ({
  nodes: [node("player", ANIM_POSE_SEQUENCE_PLAYER_TYPE, { assetGuid: id, clipName: id, loop: true }), node("look", ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", "default:target": { x, y: 0, z: 0 } }), output],
  edges: [wire("player", "look", "sourcePose"), wire("look", output.id, "pose")],
});

const ids = ["a", "b", "c", "d", "e"];
/** Five states, each a transition of `blendSeconds` from every other. */
function machine(graphs: Partial<Record<string, SerializedGraph>> = {}, blendSeconds = 1): AnimGraphDocument {
  return resolveAnimGraphClips({
    ...createDefaultAnimGraph("Mix"),
    stateMachine: {
      entryStateId: "a",
      states: ids.map((id, i) => ({ id, name: id, position: { x: 0, y: 0 }, stateGraph: graphs[id] ?? looking(id, i), events: { enter: `Enter ${id}`, exit: `Exit ${id}`, fullyBlended: `Alone ${id}` } })),
      transitions: ids.flatMap((from) => ids.filter((to) => to !== from).map((to) => ({ id: `${from}-${to}`, fromStateId: from, toStateId: to, blendSeconds, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() }))),
    },
  }, ids.map((id, i) => clip(id, 300 + i * 100)));
}

/** Ticks of 0.1 s; `to[tick]` names the state to go to in that tick. */
function run(doc: AnimGraphDocument, ticks: number, to: Record<number, string>, start: AnimEvalState | null = null): AnimEvalState[] {
  const states: AnimEvalState[] = [];
  let current = start;
  for (let tick = 0; tick < ticks; tick++) {
    current = evaluateAnimGraph(doc, current, 0.1, { decideTransition: (row) => ({ enter: row.toStateId === to[tick], exit: true }) });
    states.push(current);
  }
  return states;
}

const weights = (state: AnimEvalState) => ids.map((id) => Number((state.blendWeights[id] ?? 0).toFixed(6)));
const names = (state: AnimEvalState) => (state.events ?? []).map((event) => (event.phase === "event" ? event.name : `${event.name} ${event.phase}`));
/** The largest change of one state's weight between two ticks. */
const largestStep = (states: AnimEvalState[]) => Math.max(...states.slice(1).flatMap((state, i) => ids.map((id) => Math.abs((state.blendWeights[id] ?? 0) - (states[i]!.blendWeights[id] ?? 0)))));

describe("A transition that starts while another still blends", () => {
  it("blends over the mix it finds, which goes on, with no jump in any state's weight", () => {
    // A to B at tick 1 and B to C at tick 3, both 1 s.
    const states = run(machine(), 14, { 1: "b", 3: "c" });
    expect(states.slice(1, 5).map(weights)).toEqual([
      [0.9, 0.1, 0, 0, 0], [0.8, 0.2, 0, 0, 0],
      // blend(blend(A, B, 0.3), C, 0.1), then blend(blend(A, B, 0.4), C, 0.2).
      [0.63, 0.27, 0.1, 0, 0], [0.48, 0.32, 0.2, 0, 0],
    ]);
    for (const state of states) expect(weights(state).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 6);
    // Each blend moves a state by at most 0.1 a tick: together 0.2.
    expect(largestStep(states)).toBeLessThanOrEqual(0.2);
    expect(largestStep(run(machine(), 14, { 1: "b" }))).toBeCloseTo(0.1, 9);
    // A leaves as its own blend ends (tick 10), B as the last one does (tick 12).
    expect(states.slice(9, 13).map((state) => state.leaving.map((row) => row.stateId))).toEqual([["a", "b"], ["b"], ["b"], []]);
  });

  it("keeps every state in the mix playing: its clock, its facts and its root motion, at its share", () => {
    const states = run(machine(), 6, { 1: "b", 3: "c" });
    const last = states.at(-1)!;
    const time = (id: string) => last.layers.find((layer) => layer.stateId === id)!.normalisedTime;
    // A has played every tick; B since the tick after it was entered; C likewise.
    expect([time("a"), time("b"), time("c")]).toEqual([expect.closeTo(0.3, 9), expect.closeTo(0.2, 9), expect.closeTo(0.1, 9)]);
    expect(last.leaving.map((row) => row.facts.normalisedTime)).toEqual([expect.closeTo(0.3, 9), expect.closeTo(0.2, 9)]);
    // Every clip travels 10 a tick, so the mix does.
    expect(last.rootMotion?.z).toBeCloseTo(10, 6);
  });

  it("fires Exit and Enter once each, the crossings oldest state first, and only the newest state's Fully Blended", () => {
    const states = run(machine(), 14, { 1: "b", 3: "c" });
    const fired = states.map(names);
    expect(fired[0]).toEqual(["Enter a", "aWindow begin", "Alone a"]);
    // Entering C: A's crossing (0.3 s in, at its share), B's window, then B is left and C entered.
    expect(fired[1]).toEqual(["Exit a", "Enter b"]);
    expect(fired[2]).toEqual(["aStep", "bWindow begin"]);
    expect(fired[3]).toEqual(["Exit b", "Enter c"]);
    expect(fired[4]).toEqual(["cWindow begin"]);
    // A's window ends as A leaves the mix, and B's as B does. A clip that stopped playing ends its windows last.
    expect(fired[10]).toEqual(["aWindow end"]);
    expect(fired[12]).toEqual(["Alone c", "bWindow end"]);
    const all = fired.flat();
    for (const name of ["Exit a", "Enter b", "Exit b", "Enter c", "Alone c"]) expect(all.filter((entry) => entry === name)).toHaveLength(1);
    expect(all).not.toContain("Alone b");
  });

  it("makes each state that changes bones a side of the crossfade, and leaves a blend inside one as it is", () => {
    const nested: SerializedGraph = {
      nodes: [node("one", ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", "default:target": { x: 10, y: 0, z: 0 } }), node("two", ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", "default:target": { x: 20, y: 0, z: 0 } }), node("mix", ANIM_POSE_BLEND_TYPE, { "default:alpha": 0.25 }), output],
      edges: [wire("one", "mix", "a"), wire("two", "mix", "b"), wire("mix", output.id, "pose")],
    };
    const last = run(machine({ b: nested }), 5, { 1: "b", 3: "c" }).at(-1)!;
    expect(last.boneModifiers?.map((change) => [(change as { target: number[] }).target[0], change.alpha, change.sides?.map((side) => [side.side, Number(side.weight.toFixed(6))])])).toEqual([
      [0, 1, [[0, 0.48]]],
      [10, 1, [[1, 0.32], [0, 0.75]]], [20, 1, [[1, 0.32], [1, 0.25]]],
      [2, 1, [[2, 0.2]]],
    ]);
  });

  it("starts a state over that is entered while it still blends out, beside the one that leaves", () => {
    const states = run(machine(), 14, { 1: "b", 3: "a" });
    const [before, after] = [states[2]!, states[3]!];
    const layers = (state: AnimEvalState) => state.layers.map((layer) => [layer.stateId, Number(layer.normalisedTime.toFixed(6)), Number(layer.weight.toFixed(6))]);
    expect(layers(before)).toEqual([["a", 0.15, 0.8], ["b", 0.05, 0.2]]);
    // The leaving A goes on from 0.15, so nothing jumps; the entered one starts at 0.
    expect(layers(after)).toEqual([["a", 0.2, 0.63], ["b", 0.1, 0.27], ["a", 0, 0.1]]);
    expect(after.blendWeights.a).toBeCloseTo(0.73, 9);
    expect(layers(states[4]!)[0]).toEqual(["a", 0.25, 0.48]);
    expect(states[4]!.normalisedTime).toBeCloseTo(0.05, 9);
    // The first A's window goes on over the restart and ends with it; the second A opens its own.
    expect(names(after)).not.toContain("aWindow end");
    expect(names(states[10]!)).toEqual(["aWindow end"]);
    expect(states.at(-1)!.leaving).toEqual([]);
  });

  it(`keeps at most ${ANIM_MAX_MIXED_STATES} states, dropping the oldest for a fifth`, () => {
    const states = run(machine(), 5, { 1: "b", 2: "c", 3: "d", 4: "e" });
    expect(weights(states[3]!).filter((weight) => weight > 0)).toHaveLength(4);
    const last = states[4]!;
    expect(last.leaving.map((row) => row.stateId)).toEqual(["b", "c", "d"]);
    // B takes A's share of the mix.
    expect(weights(last)).toEqual([0, Number((0.7 * 0.8 * 0.9).toFixed(6)), Number((0.3 * 0.8 * 0.9).toFixed(6)), 0.18, 0.1]);
    expect(weights(last).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 6);
  });

  it("ends every blend at once when the new transition has none", () => {
    const doc = machine();
    doc.stateMachine.transitions = doc.stateMachine.transitions.map((row) => (row.id === "b-c" ? { ...row, blendSeconds: 0 } : row));
    const last = run(doc, 4, { 1: "b", 3: "c" }).at(-1)!;
    expect([last.blendWeights, last.leaving]).toEqual([{ c: 1 }, []]);
    expect(names(last)).toEqual(["Exit b", "Enter c", "Alone c", "aWindow end", "bWindow end"]);
  });

  it("is, once the older blend is through, the uninterrupted blend to the last bit", () => {
    const doc = machine();
    // B to C begun while A still leaves the mix, for 0.3 s more; and the same B to C with no A there.
    const both = run(doc, 25, { 0: "b", 7: "c" });
    const plain = run(doc, 25 - 7, { 0: "c" }, { ...run(doc, 7, { 0: "b" }).at(-1)!, leaving: [], blendWeights: { b: 1 } });
    for (let tick = 12; tick < 25; tick++) {
      const { openWindows: _a, events: _b, ...mixed } = both[tick]!;
      const { openWindows: _c, events: _d, ...expected } = plain[tick - 7]!;
      void [_a, _b, _c, _d];
      expect(mixed).toEqual(expected);
    }
  });
});
