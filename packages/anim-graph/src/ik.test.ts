import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  ANIM_CONTROL_FOOT_PLACEMENT_TYPE,
  ANIM_CONTROL_LOOK_AT_TYPE,
  ANIM_CONTROL_SPRING_BONES_TYPE,
  ANIM_CONTROL_TWO_BONE_IK_TYPE,
  ANIM_POSE_BLEND_BY_BOOL_TYPE,
  ANIM_POSE_BLEND_BY_INT_TYPE,
  ANIM_POSE_BLEND_TYPE,
  ANIM_POSE_LAYERED_BLEND_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  ANIM_POSE_SEQUENCE_PLAYER_TYPE,
  animGraphMembersFromVariables,
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  defaultAnimVariableValue,
  evaluateAnimGraph,
  parseAnimGraphDocument,
  validateAnimGraph,
  type AnimGraphDocument,
} from "./index";

type Node = SerializedGraph["nodes"][number];

const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const player = (id: string): Node => node(id, ANIM_POSE_SEQUENCE_PLAYER_TYPE, { assetGuid: id, clipName: id, durationMs: 1000, loop: true });
const wire = (source: string, target: string, targetHandle: string) => ({
  id: `${source}->${target}:${targetHandle}`, source, sourceHandle: "pose", target, targetHandle,
});

/** Idle through one skeletal control into the output. */
function controlled(type: string, data: Record<string, unknown>): AnimGraphDocument {
  const stateGraph: SerializedGraph = {
    nodes: [player("idle"), node("control", type, data), node(ANIM_POSE_OUTPUT_NODE_ID, "anim.pose.output", { __protected: true })],
    edges: [wire("idle", "control", "sourcePose"), wire("control", ANIM_POSE_OUTPUT_NODE_ID, "pose")],
  };
  return {
    ...createDefaultAnimGraph("IK"),
    stateMachine: { entryStateId: "main", states: [{ id: "main", name: "Main", position: { x: 0, y: 0 }, stateGraph }], transitions: [] },
  };
}

describe("Look at", () => {
  it("sends its bone, target, axes and limit, at Alpha", () => {
    const state = evaluateAnimGraph(controlled(ANIM_CONTROL_LOOK_AT_TYPE, {
      bone: "head", targetSpace: "world", aimAxis: "-y", upAxis: "z", limitDegrees: 60,
      "default:target": { x: 1, y: 2, z: 3 }, "default:alpha": 0.5,
    }), null, 0.1, {});
    expect(state.boneModifiers).toEqual([{
      kind: "lookAt", bone: "head", alpha: 0.5, target: [1, 2, 3], targetSpace: "world",
      aimAxis: [0, -1, 0], upAxis: [0, 0, 1], limitDegrees: 60,
    }]);
  });

  it("aims along Z with no Up Axis and no limit by default", () => {
    const state = evaluateAnimGraph(controlled(ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head" }), null, 0, {});
    expect(state.boneModifiers?.[0]).toMatchObject({ aimAxis: [0, 0, 1], limitDegrees: 180, targetSpace: "actor" });
    expect(state.boneModifiers?.[0]).not.toHaveProperty("upAxis");
  });

  it("eases its target over Interpolation Time, from where it was last tick", () => {
    const doc = (x: number) => controlled(ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", interpSeconds: 1, "default:target": { x, y: 0, z: 0 } });
    const first = evaluateAnimGraph(doc(0), null, 0.1, {});
    expect(first.boneModifiers?.[0]).toMatchObject({ target: [0, 0, 0] });
    const next = evaluateAnimGraph(doc(10), first, 0.1, {});
    const x = (next.boneModifiers?.[0] as { target: number[] }).target[0]!;
    expect(x).toBeCloseTo(10 * (1 - Math.exp(-0.3)), 6);
    expect(next.lookAtTargets?.["main#control"]?.[0]).toBeCloseTo(x, 9);
  });
});

describe("Two Bone IK", () => {
  const ik = (data: Record<string, unknown>) => evaluateAnimGraph(controlled(ANIM_CONTROL_TWO_BONE_IK_TYPE, { bone: "hand_r", ...data }), null, 0, {});

  it("sends its effector, and its Joint Target only when used", () => {
    expect(ik({ "default:effector": { x: 1, y: 2, z: 3 }, "default:jointTarget": { x: 0, y: 0, z: 5 } }).boneModifiers).toEqual([{
      kind: "twoBoneIk", bone: "hand_r", alpha: 1, effector: [1, 2, 3], effectorSpace: "actor", jointTargetSpace: "actor",
      maxStretch: 1, keepEffectorRotation: false,
    }]);
    expect(ik({ useJointTarget: true, jointTargetSpace: "world", "default:jointTarget": { x: 0, y: 0, z: 5 }, maxStretch: 1.2, keepEffectorRotation: true }).boneModifiers?.[0])
      .toMatchObject({ jointTarget: [0, 0, 5], jointTargetSpace: "world", maxStretch: 1.2, keepEffectorRotation: true });
  });

  it("reports a control that names no bone", () => {
    const diagnostics = validateAnimGraph(controlled(ANIM_CONTROL_TWO_BONE_IK_TYPE, {}), [], { dimension: "3d" });
    expect(diagnostics.filter((row) => row.code === "anim.missingBone").map((row) => row.message)).toEqual(["Two Bone IK changes no bone until it names one. Choose a bone in the Inspector."]);
  });
});

describe("Spring Bones", () => {
  it("sends its Root Bone, cleaned settings, the tick's time step and the game's time, at Alpha", () => {
    const state = evaluateAnimGraph(controlled(ANIM_CONTROL_SPRING_BONES_TYPE, {
      bone: "Tail1", stiffness: 2, gravity: [0, -9.8], excludeBones: ["Tail5", "", "Tail5"],
      colliders: [{ kind: "capsule", bone: "Hips", length: 0.5 }, { kind: "sphere" }],
      stiffnessCurve: [{ t: 1, value: 0.5 }, { t: 0, value: 1 }], "default:alpha": 0.5,
    }), null, 1 / 60, { timeSeconds: 12 });
    const change = state.boneModifiers?.[0];
    expect(change).toMatchObject({ kind: "springBones", bone: "Tail1", alpha: 0.5, dtSeconds: 1 / 60, timeSeconds: 12 });
    if (change?.kind !== "springBones") throw new Error("expected Spring Bones");
    expect(change.settings).toMatchObject({
      stiffness: 1, damping: 0.1, gravity: [0, -9.8, 0], excludeBones: ["Tail5"], tipLength: 0, planarConstraint: "none",
      curves: { stiffness: [{ t: 0, value: 1 }, { t: 1, value: 0.5 }], damping: [] },
    });
    // A collider with no bone is dropped.
    // An unset radius takes the 10 cm default, in centimetres.
    expect(change.settings.colliders).toEqual([{ kind: "capsule", bone: "Hips", offset: [0, 0, 0], radius: 10, length: 0.5, axis: "y" }]);
  });

  it("reports a Spring Bones with no Root Bone", () => {
    const diagnostics = validateAnimGraph(controlled(ANIM_CONTROL_SPRING_BONES_TYPE, {}), [], { dimension: "3d" });
    expect(diagnostics.find((row) => row.code === "anim.missingBone")?.message).toBe("Spring Bones changes no bone until it names one. Choose a bone in the Inspector.");
  });
});

describe("Foot Placement", () => {
  it("sends its feet, pelvis and traces, its first foot as its bone", () => {
    const state = evaluateAnimGraph(controlled(ANIM_CONTROL_FOOT_PLACEMENT_TYPE, {
      feet: ["foot.l", "foot.r", "foot.l", ""], pelvisBone: "hips", traceDown: 0.8,
    }), null, 0, {});
    expect(state.boneModifiers).toEqual([{
      kind: "footPlacement", bone: "foot.l", alpha: 1, feet: ["foot.l", "foot.r"], pelvisBone: "hips", traceUp: 50, traceDown: 0.8, alignToGround: true,
    }]);
  });

  it("reports a Foot Placement with no feet, and sends nothing", () => {
    const doc = controlled(ANIM_CONTROL_FOOT_PLACEMENT_TYPE, {});
    expect(validateAnimGraph(doc, [], { dimension: "3d" }).find((row) => row.code === "anim.missingBone")?.message)
      .toBe("Foot Placement places no foot until it names one. Add a foot under Feet in the Inspector.");
    expect(evaluateAnimGraph(doc, null, 0, {}).boneModifiers).toBeUndefined();
  });
});

describe("Vector and Rotator variables", () => {
  it("default to zero and keep their components as numbers", () => {
    expect(defaultAnimVariableValue("vec3")).toEqual({ x: 0, y: 0, z: 0 });
    expect(defaultAnimVariableValue("rotator")).toEqual({ pitch: 0, yaw: 0, roll: 0 });
    const doc = parseAnimGraphDocument({
      ...createDefaultAnimGraph("Vars"),
      variables: [
        { id: "a", name: "LookTarget", typeId: "vec3", defaultValue: { x: 1, y: "2" } },
        { id: "b", name: "HeadTurn", typeId: "rotator", defaultValue: { yaw: 25 } },
      ],
    });
    expect(doc?.variables.map((variable) => [variable.typeId, variable.defaultValue])).toEqual([
      ["vec3", { x: 1, y: 0, z: 0 }],
      ["rotator", { pitch: 0, yaw: 25, roll: 0 }],
    ]);
    expect(animGraphMembersFromVariables(doc?.variables ?? []).map((member) => member.typeId)).toEqual(["vec3", "rotator"]);
  });
});

describe("A crossfade between states that change bones", () => {
  const look = (x: number, alpha = 1) => controlled(ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", "default:target": { x, y: 0, z: 0 }, "default:alpha": alpha }).stateMachine.states[0]!;
  /** 0.25 seconds into a one-second blend from `from` to `to`. */
  const changes = (from: ReturnType<typeof look>, to: ReturnType<typeof look>) => {
    const doc = { ...createDefaultAnimGraph("Blend"), stateMachine: { entryStateId: "a", states: [{ ...from, id: "a" }, { ...to, id: "b" }],
      transitions: [{ id: "a-b", fromStateId: "a", toStateId: "b", blendSeconds: 1, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() }] } };
    const inputs = { decideTransition: () => ({ enter: true, exit: true }) };
    return evaluateAnimGraph(doc, evaluateAnimGraph(doc, null, 0, {}), 0.25, inputs).boneModifiers
      ?.map((change) => [(change as { target: number[] }).target[0], change.alpha, change.sides]);
  };
  const still = { ...look(0), stateGraph: { nodes: [player("idle"), node(ANIM_POSE_OUTPUT_NODE_ID, "anim.pose.output", { __protected: true })], edges: [wire("idle", ANIM_POSE_OUTPUT_NODE_ID, "pose")] } };

  it("marks each change with its state's share, and keeps its own Alpha", () => {
    expect(changes(look(1, 0.5), look(2))).toEqual([
      [1, 0.5, [{ blend: 0, side: 0, weight: 0.75 }]],
      [2, 1, [{ blend: 0, side: 1, weight: 0.25 }]],
    ]);
  });

  it("weighs a change only one state makes by its Alpha", () => {
    expect(changes(look(1, 0.5), still)).toEqual([[1, 0.375, undefined]]);
    expect(changes(still, look(2, 0.5))).toEqual([[2, 0.125, undefined]]);
  });
});

describe("A blend node whose inputs change bones", () => {
  const output = node(ANIM_POSE_OUTPUT_NODE_ID, "anim.pose.output", { __protected: true });
  const look = (id: string, x: number, alpha = 1) => node(id, ANIM_CONTROL_LOOK_AT_TYPE, { bone: "head", "default:target": { x, y: 0, z: 0 }, "default:alpha": alpha });
  const machine = (graphs: SerializedGraph[]): AnimGraphDocument => ({
    ...createDefaultAnimGraph("Blend"),
    stateMachine: {
      entryStateId: "s0",
      states: graphs.map((stateGraph, i) => ({ id: `s${i}`, name: `S${i}`, position: { x: 0, y: 0 }, stateGraph })),
      transitions: graphs.length < 2 ? [] : [{ id: "go", fromStateId: "s0", toStateId: "s1", blendSeconds: 1, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() }],
    },
  });
  const rows = (state: ReturnType<typeof evaluateAnimGraph>) => state.boneModifiers?.map((change) => [
    (change as { target: number[] }).target[0], change.alpha, change.masks, change.sides?.map((side) => [side.blend, side.side, side.weight, side.masks]),
  ]);
  /** Look at 1 and Look at 2 (at Alpha 0.5) into a Blend at Alpha 0.25, into the output. */
  const blend = (alpha: unknown = 0.25): SerializedGraph => ({
    nodes: [look("one", 1), look("two", 2, 0.5), node("mix", ANIM_POSE_BLEND_TYPE, { "default:alpha": alpha }), output],
    edges: [wire("one", "mix", "a"), wire("two", "mix", "b"), wire("mix", ANIM_POSE_OUTPUT_NODE_ID, "pose")],
  });

  it("marks each change with its input's share", () => {
    expect(rows(evaluateAnimGraph(machine([blend()]), null, 0, {}))).toEqual([
      [1, 1, undefined, [[1, 0, 0.75, undefined]]],
      [2, 0.5, undefined, [[1, 1, 0.25, undefined]]],
    ]);
    // An input at no weight adds nothing, so the other plays as it would alone.
    expect(rows(evaluateAnimGraph(machine([blend(1)]), null, 0, {}))).toEqual([[2, 0.5, undefined, undefined]]);
  });

  it.each([[ANIM_POSE_BLEND_BY_BOOL_TYPE, "truePose", "falsePose", { "default:active": true }, { "default:active": false }, { trueBlendSeconds: 1, falseBlendSeconds: 1 }],
    [ANIM_POSE_BLEND_BY_INT_TYPE, "pose0", "pose1", { "default:activeIndex": 0 }, { "default:activeIndex": 1 }, { blendSeconds: 1, count: 2 }]])(
    "marks the inputs %s blends between", (type, first, second, before, after, data) => {
      const graph = (selected: Record<string, unknown>) => machine([{
        nodes: [look("one", 1), look("two", 2), node("mix", type, { ...data, ...selected }), output],
        edges: [wire("one", "mix", first), wire("two", "mix", second), wire("mix", ANIM_POSE_OUTPUT_NODE_ID, "pose")],
      }]);
      const start = evaluateAnimGraph(graph(before), null, 0, {});
      expect(rows(start)).toEqual([[1, 1, undefined, undefined]]);
      expect(rows(evaluateAnimGraph(graph(after), start, 0.25, {}))).toEqual([
        [1, 1, undefined, [[1, 0, 0.75, undefined]]],
        [2, 1, undefined, [[1, 1, 0.25, undefined]]],
      ]);
    });

  it("leaves a Layered Blend's per-bone weight to its sides", () => {
    const layered = (base: boolean): SerializedGraph => ({
      nodes: [look("one", 1), look("two", 2), node("layers", ANIM_POSE_LAYERED_BLEND_TYPE, { count: 1, branches0: [{ bone: "spine", blendDepth: 0 }], "default:blendWeight0": 0.5 }), output],
      edges: [...(base ? [wire("one", "layers", "basePose")] : []), wire("two", "layers", "blendPose0"), wire("layers", ANIM_POSE_OUTPUT_NODE_ID, "pose")],
    });
    expect(rows(evaluateAnimGraph(machine([layered(true)]), null, 0, {}))).toEqual([
      [1, 1, undefined, [[1, 0, 1, [{ blend: 0, input: -1 }]]]],
      [2, 1, undefined, [[1, 1, 0.5, [{ blend: 0, input: 0 }]]]],
    ]);
    expect(rows(evaluateAnimGraph(machine([layered(false)]), null, 0, {}))).toEqual([[2, 0.5, [{ blend: 0, input: 0 }], undefined]]);
  });

  it("nests in a crossfade: the states' share outside, the inputs' share inside", () => {
    const doc = machine([blend(), blend(0.5)]);
    const go = { decideTransition: () => ({ enter: true, exit: true }) };
    expect(rows(evaluateAnimGraph(doc, evaluateAnimGraph(doc, null, 0, {}), 0.25, go))?.map(([target, alpha, , sides]) => [target, alpha, (sides as unknown[][]).map((side) => side.slice(1, 3))])).toEqual([
      [1, 1, [[0, 0.75], [0, 0.75]]], [2, 0.5, [[0, 0.75], [1, 0.25]]],
      [1, 1, [[1, 0.25], [0, 0.5]]], [2, 0.5, [[1, 0.25], [1, 0.5]]],
    ]);
  });
});
