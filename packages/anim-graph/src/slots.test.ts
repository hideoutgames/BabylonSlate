import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  ANIM_FRAME_SLOT_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  ANIM_POSE_SEQUENCE_PLAYER_TYPE,
  ANIM_POSE_SLOT_TYPE,
  createDefaultAnimGraph,
  evaluateAnimGraph,
  primaryPosePlayer,
  type AnimEvalState,
  type AnimGraphDocument,
  type AnimSlotClip,
  type AnimSlotRequest,
} from "./index";

type Node = SerializedGraph["nodes"][number];

const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const wire = (source: string, target: string, targetHandle: string) => ({
  id: `${source}->${target}:${targetHandle}`, source, sourceHandle: "pose", target, targetHandle,
});

/** Idle playing into a Slot named `slotName`, into the output. */
function slotted(slotName?: string, dimension: "3d" | "2d" = "3d"): AnimGraphDocument {
  const frame = dimension === "2d";
  const stateGraph: SerializedGraph = {
    nodes: [
      node("idle", frame ? "anim.frame.spritePlayer" : ANIM_POSE_SEQUENCE_PLAYER_TYPE, { assetGuid: "idle", clipName: frame ? "" : "idle", durationMs: 1000, loop: true }),
      node("slot", frame ? ANIM_FRAME_SLOT_TYPE : ANIM_POSE_SLOT_TYPE, slotName ? { slotName } : {}),
      node(ANIM_POSE_OUTPUT_NODE_ID, frame ? "anim.frame.output" : "anim.pose.output", { __protected: true }),
    ],
    edges: [wire("idle", "slot", "source"), wire("slot", ANIM_POSE_OUTPUT_NODE_ID, frame ? "frame" : "pose")],
  };
  return {
    ...createDefaultAnimGraph("Slots", { dimension }),
    stateMachine: { entryStateId: "main", states: [{ id: "main", name: "Main", position: { x: 0, y: 0 }, stateGraph }], transitions: [] },
  };
}

const swing: AnimSlotClip = {
  assetGuid: "swing", clipName: "swing", clipKind: "animation", durationMs: 1000,
  events: [{ name: "Hit", timeMs: 500, durationMs: 0, triggerWeight: 0.5, action: null }],
};

const play = (id: number, extra: Partial<Extract<AnimSlotRequest, { kind: "play" }>> = {}): AnimSlotRequest => ({
  kind: "play", id, slot: "DefaultSlot", clip: swing, blendInSeconds: 0.2, blendOutSeconds: 0.2, playRate: 1, loopCount: 1, startSeconds: 0, ...extra,
});

const weights = (state: AnimEvalState) => Object.fromEntries(state.layers.map((layer) => [layer.clipAssetGuid, Number(layer.weight.toFixed(6))]));

/** Runs `ticks` 0.1 s evaluations, the first one with `requests`, collecting every slot event and fired event. */
function run(doc: AnimGraphDocument, requests: AnimSlotRequest[], ticks: number, start: AnimEvalState | null = null) {
  let state = start ?? evaluateAnimGraph(doc, null, 0, {});
  const slotEvents: string[] = [];
  const fired: string[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    state = evaluateAnimGraph(doc, state, 0.1, tick === 0 ? { slotRequests: requests } : {});
    for (const event of state.slotEvents ?? []) slotEvents.push(`${tick}:${event.id}:${event.phase}`);
    for (const event of state.events ?? []) fired.push(`${tick}:${event.name}`);
  }
  return { state, slotEvents, fired };
}

describe("Slots", () => {
  it("blend a slot animation in over the Source, which keeps the state's time", () => {
    const doc = slotted();
    const { state } = run(doc, [play(1)], 1);
    expect(weights(state)).toEqual({ idle: 0.5, swing: 0.5 });
    expect(state.slots?.DefaultSlot?.active).toMatchObject({ id: 1, weight: 0.5 });
    expect(primaryPosePlayer(doc.stateMachine.states[0]!.stateGraph)?.id).toBe("idle");
  });

  it("blend out by themselves before the end, then complete, firing their clip events once", () => {
    const { state, slotEvents, fired } = run(slotted(), [play(1)], 12);
    // Blend Out 0.2 s before the 1 s clip ends; Completed when it has.
    expect(slotEvents).toEqual(["7:1:blendOut", "9:1:completed"]);
    expect(fired).toEqual(["4:Hit"]);
    expect(state.slots).toBeUndefined();
    expect(weights(state)).toEqual({ idle: 1 });
  });

  it("stop with a blend out and report the play interrupted", () => {
    const doc = slotted();
    const started = run(doc, [play(1)], 3).state;
    const { slotEvents, state } = run(doc, [{ kind: "stop", slot: "DefaultSlot", blendOutSeconds: 0.2 }], 3, started);
    expect(slotEvents).toEqual(["0:1:blendOut", "1:1:interrupted"]);
    expect(state.slots).toBeUndefined();
  });

  it("take a stop while they already blend out by themselves: it is interrupted, over the stop's own time", () => {
    // 0.2 s before its end, the play begins its blend out in the eighth tick.
    const blending = run(slotted(), [play(1)], 8);
    expect(blending.slotEvents).toEqual(["7:1:blendOut"]);
    const now = run(slotted(), [{ kind: "stop", slot: "DefaultSlot", blendOutSeconds: 0 }], 1, blending.state);
    expect(now.slotEvents).toEqual(["0:1:interrupted"]);
    expect(weights(now.state)).toEqual({ idle: 1 });
    const slow = run(slotted(), [{ kind: "stop", slot: "DefaultSlot", blendOutSeconds: 1 }], 1, blending.state);
    // From full weight, a tenth of the stop's second.
    expect(weights(slow.state).swing).toBeCloseTo(0.9, 6);
  });

  it("blend a replaced play out under the new one, which interrupts it", () => {
    const doc = slotted();
    const started = run(doc, [play(1)], 3).state;
    const replaced = run(doc, [play(2, { clip: { ...swing, assetGuid: "kick", clipName: "kick" } })], 1, started);
    expect(replaced.slotEvents).toEqual(["0:1:blendOut"]);
    expect(weights(replaced.state)).toEqual({ swing: 0.5, kick: 0.5 });
    const after = run(doc, [], 2, replaced.state);
    expect(after.slotEvents).toEqual(["0:1:interrupted"]);
  });

  it("put a replay of the same clip before the play it replaces, so the restart shows at once", () => {
    const doc = slotted();
    const first = run(doc, [play(1, { blendInSeconds: 0 })], 5);
    const { state } = run(doc, [play(2)], 1, first.state);
    // Render plays layers that share a clip once, at the first one's time.
    expect(state.layers.filter((layer) => layer.clipAssetGuid === "swing").map((layer) => [layer.normalisedTime, Number(layer.weight.toFixed(6))]))
      .toEqual([[expect.closeTo(0.1, 6), 0.5], [expect.closeTo(0.6, 6), 0.5]]);
  });

  describe("over a whole play, whatever the frame rate", () => {
    const mark = (name: string, timeMs: number, durationMs = 0) => ({ name, timeMs, durationMs, triggerWeight: 0.5, action: null });
    /** A 1 s lunge 2 forward, with events at its start, middle and end, and a window to its end. */
    const lunge: AnimSlotClip = {
      assetGuid: "lunge", clipName: "lunge", clipKind: "animation", durationMs: 1000,
      events: [mark("Start", 0), mark("Hit", 500), mark("End", 1000), mark("Trail", 700, 300)],
      rootMotion: { bone: "hips", track: { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 1, 2], yaw: [0, 0, 0] } },
    };
    /** Runs `seconds` at `dt`, asking `at(tick, completed)`'s requests, and sums the travel, events and completions. */
    function perform(dt: number, seconds: number, at: (tick: number, completed: number) => AnimSlotRequest[]) {
      const doc = slotted();
      let state = evaluateAnimGraph(doc, null, 0, {});
      let travel = 0;
      let completed = 0;
      const fired: Record<string, number> = {};
      for (let tick = 0; tick < Math.round(seconds / dt); tick++) {
        state = evaluateAnimGraph(doc, state, dt, { slotRequests: at(tick, completed) });
        travel += state.rootMotion?.z ?? 0;
        for (const { name, phase } of state.events ?? []) {
          const key = phase === "event" ? name : `${name} ${phase}`;
          fired[key] = (fired[key] ?? 0) + 1;
        }
        completed += (state.slotEvents ?? []).filter(({ phase }) => phase === "completed").length;
      }
      expect(state.slots).toBeUndefined();
      expect(state.openWindows).toBeUndefined();
      return { travel: Number(travel.toFixed(6)), fired, completed };
    }
    const cut = (id: number, extra = {}) => play(id, { clip: lunge, blendInSeconds: 0, blendOutSeconds: 0, ...extra });
    const once = { Start: 1, Hit: 1, End: 1, "Trail begin": 1, "Trail end": 1 };
    const times = (count: number) => Object.fromEntries(Object.keys(once).map((name) => [name, count]));

    describe.each([1 / 60, 1 / 30, 0.07, 0.1, 0.3, 1.5])("at %f s a tick", (dt) => {
      it("moves the full travel and fires every event once with no blend out", () => {
        expect(perform(dt, 3, (tick) => (tick === 0 ? [cut(1)] : []))).toEqual({ travel: 2, fired: once, completed: 1 });
      });

      it("counts each pass of a looping play, and starts none after the last", () => {
        expect(perform(dt, 6, (tick) => (tick === 0 ? [cut(1, { loopCount: 3 })] : []))).toEqual({ travel: 6, fired: times(3), completed: 1 });
      });

      it("counts chained plays in full, each asked for once the one before completed", () => {
        let asked = 0;
        expect(perform(dt, 9, (_, completed) => (asked === completed && asked < 3 ? [cut(++asked)] : [])))
          .toEqual({ travel: 6, fired: times(3), completed: 3 });
      });

      it("fades out what a blend out covers, firing no event twice", () => {
        const { travel, fired, completed } = perform(dt, 6, (tick) => (tick === 0 ? [cut(1, { loopCount: 2, blendOutSeconds: 0.2 })] : []));
        expect(completed).toBe(1);
        expect(fired.Start).toBe(2);
        expect(fired.Hit).toBe(2);
        for (const count of Object.values(fired)) expect(count).toBeLessThanOrEqual(2);
        expect(travel).toBeGreaterThan(3.4);
        expect(travel).toBeLessThanOrEqual(4);
      });
    });

    it("stops the travel and events where a stop or a new play without blends cuts in", () => {
      // Five 0.1 s ticks: half of the lunge, its window not yet begun.
      expect(perform(0.1, 3, (tick) => (tick === 0 ? [cut(1)] : tick === 5 ? [{ kind: "stop", slot: "", blendOutSeconds: 0 }] : [])))
        .toEqual({ travel: 1, fired: { Start: 1, Hit: 1 }, completed: 0 });
      expect(perform(0.1, 3, (tick) => (tick === 0 ? [cut(1)] : tick === 8 ? [cut(2)] : [])))
        .toEqual({ travel: 3.6, fired: { Start: 2, Hit: 2, End: 1, "Trail begin": 2, "Trail end": 2 }, completed: 1 });
    });
  });

  it("loop until stopped with Loop Count 0, and play on a named slot only", () => {
    const { slotEvents, state } = run(slotted("UpperBody"), [play(1, { loopCount: 0, slot: "UpperBody" })], 30);
    expect(slotEvents).toEqual([]);
    expect(weights(state)).toEqual({ swing: 1 });
    const other = run(slotted("UpperBody"), [play(2)], 3).state;
    // The default slot plays, but this graph shows no Slot of that name.
    expect(weights(other)).toEqual({ idle: 1 });
    expect(other.slots?.DefaultSlot?.active?.id).toBe(2);
  });

  it("show a 2D slot's frame alone while it has any weight", () => {
    const sprite: AnimSlotClip = { assetGuid: "hurt", clipName: "", clipKind: "sprite", durationMs: 600 };
    const { state } = run(slotted(undefined, "2d"), [play(1, { clip: sprite })], 1);
    expect(state.layers.map((layer) => [layer.clipAssetGuid, layer.weight, layer.clipKind])).toEqual([["hurt", 1, "sprite"]]);
  });
});
