import { appendFileSync } from "node:fs";
import { it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SerializedGraph } from "@haptic/core";
import {
  ANIM_CONTROL_TRANSFORM_BONE_TYPE, ANIM_POSE_OUTPUT_NODE_ID, ANIM_POSE_SEQUENCE_PLAYER_TYPE, createDefaultAnimGraph, createDefaultTransitionRuleGraph, evaluateAnimGraph,
  type AnimEvalState, type AnimGraphDocument,
} from "../../anim-graph/src/index";
import { applyPose, bindPoseClip, poseRigFor, type PoseLayering } from "./anim-pose";

const out = (name: string, value: number, unit = "ms") => appendFileSync(process.env.SWEEP_OUT!, JSON.stringify({ name, value, unit }) + "\n");
type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
const player = (id: string) => node(id, ANIM_POSE_SEQUENCE_PLAYER_TYPE, { assetGuid: id, clipName: id, durationMs: 1000, loop: true });
const bend = (id: string, bone: string, y: number) => node(id, ANIM_CONTROL_TRANSFORM_BONE_TYPE, { bone, translationMode: "add", rotationMode: "add", "default:translation": { x: 0, y, z: 0 }, "default:rotation": { x: 0, y: 10 * y, z: 0 } });
const wire = (source: string, target: string, targetHandle: string) => ({ id: `${source}->${target}:${targetHandle}`, source, sourceHandle: "pose", target, targetHandle });
const graph = (nodes: Node[], edges: ReturnType<typeof wire>[]): SerializedGraph => ({ nodes: [...nodes, node(ANIM_POSE_OUTPUT_NODE_ID, "anim.pose.output", { __protected: true })], edges });
const doc = (stateGraph: SerializedGraph): AnimGraphDocument => ({ ...createDefaultAnimGraph("Bench"),
  stateMachine: { entryStateId: "main", states: [{ id: "main", name: "Main", position: { x: 0, y: 0 }, stateGraph }], transitions: [] } });

const O = ANIM_POSE_OUTPUT_NODE_ID;
const GRAPHS: Record<string, AnimGraphDocument> = {
  "steady clip": doc(graph([player("walk")], [wire("walk", O, "pose")])),
  "blend of two clips": doc(graph([player("walk"), player("run"), node("blend", "anim.pose.blend", { "default:alpha": 0.4 })], [wire("walk", "blend", "a"), wire("run", "blend", "b"), wire("blend", O, "pose")])),
  "steady clip, one control": doc(graph([player("walk"), bend("c1", "bone-10", 1)], [wire("walk", "c1", "sourcePose"), wire("c1", O, "pose")])),
  "blend, a control on one side": doc(graph([player("walk"), player("run"), bend("c1", "bone-10", 1), node("blend", "anim.pose.blend", { "default:alpha": 0.4 })],
    [wire("walk", "c1", "sourcePose"), wire("c1", "blend", "a"), wire("run", "blend", "b"), wire("blend", O, "pose")])),
  "blend, controls on both sides": doc(graph([player("walk"), player("run"), bend("c1", "bone-10", 1), bend("c2", "bone-10", 2), bend("c3", "bone-20", 1), node("blend", "anim.pose.blend", { "default:alpha": 0.4 })],
    [wire("walk", "c1", "sourcePose"), wire("c1", "c3", "sourcePose"), wire("c3", "blend", "a"), wire("run", "c2", "sourcePose"), wire("c2", "blend", "b"), wire("blend", O, "pose")])),
  // A crossfade that never ends within the window: 10,000 seconds long.
  "crossfade, controls in both states": { ...doc(graph([], [])), stateMachine: { entryStateId: "one", states: [
    { id: "one", name: "One", position: { x: 0, y: 0 }, stateGraph: graph([player("walk"), bend("c1", "bone-10", 1)], [wire("walk", "c1", "sourcePose"), wire("c1", O, "pose")]) },
    { id: "two", name: "Two", position: { x: 0, y: 0 }, stateGraph: graph([player("run"), bend("c2", "bone-10", 2)], [wire("run", "c2", "sourcePose"), wire("c2", O, "pose")]) },
  ], transitions: [{ id: "t", fromStateId: "one", toStateId: "two", priority: 0, blendSeconds: 10_000, ruleGraph: createDefaultTransitionRuleGraph() }] } } as unknown as AnimGraphDocument,
};

/** Six states in a ring; a transition of a second starts every ten ticks, so each interrupts the blends before it. */
const RING = ["r0", "r1", "r2", "r3", "r4", "r5"];
const ring = (controls: boolean): AnimGraphDocument => ({ ...doc(graph([], [])), stateMachine: { entryStateId: "r0", states: RING.map((id, at) => ({ id, name: id, position: { x: 0, y: 0 },
  stateGraph: controls ? graph([player(at % 2 ? "walk" : "run"), bend("c", "bone-10", at)], [wire(at % 2 ? "walk" : "run", "c", "sourcePose"), wire("c", O, "pose")]) : graph([player(at % 2 ? "walk" : "run")], [wire(at % 2 ? "walk" : "run", O, "pose")]) })),
  transitions: RING.map((id, at) => ({ id: "t" + at, fromStateId: id, toStateId: RING[(at + 1) % 6]!, blendSeconds: 1, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() })) } } as unknown as AnimGraphDocument);
GRAPHS["ring of interrupted blends"] = ring(false);
GRAPHS["ring of interrupted blends, controls"] = ring(true);

it("animation graphs and poses of 100 characters", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const characters = Array.from({ length: 100 }, (_, c) => {
    const nodes: TransformNode[] = [];
    for (let b = 0; b < 60; b++) {
      const bone = new TransformNode(`bone-${b}`, scene);
      bone.parent = nodes[b < 30 ? b - 1 : Math.floor(b / 2)] ?? null; bone.position.set(0, 1, 0); bone.rotationQuaternion = Quaternion.Identity(); nodes.push(bone);
    }
    const clips = ["walk", "run"].map((name, k) => {
      const group = new AnimationGroup(name, scene);
      nodes.forEach((bone, b) => {
        const turn = new Animation(`${name}-${b}`, "rotationQuaternion", 30, Animation.ANIMATIONTYPE_QUATERNION);
        turn.setKeys([0, 10, 20, 30].map((frame) => ({ frame, value: Quaternion.RotationYawPitchRoll(Math.sin(frame + b + k) * 0.4, 0.1 * k, 0) })));
        group.addTargetedAnimation(turn, bone);
        const move = new Animation(`${name}-p${b}`, "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
        move.setKeys([0, 15, 30].map((frame) => ({ frame, value: new Vector3(0, 1 + Math.sin(frame + b) * 0.05, 0) })));
        group.addTargetedAnimation(move, bone);
      });
      return bindPoseClip(group, name);
    });
    return { clips, rig: poseRigFor(clips), phase: c };
  });
  const pass = { enter: true, exit: true }, hold = { enter: false, exit: true };
  const rules = (tick: number) => ({ transitionRules: { t: pass, ...Object.fromEntries(RING.map((_, at) => ["t" + at, tick % 10 === 0 ? pass : hold])) } });
  const index: Record<string, number> = { walk: 0, run: 1 };
  for (const [name, document] of Object.entries(GRAPHS)) {
    const states: Array<AnimEvalState | null> = characters.map(() => null);
    const evaluate: number[] = [], pose: number[] = [];
    let changes = 0, layers = 0;
    for (let tick = 0; tick < 200; tick++) {
      let start = performance.now();
      for (let c = 0; c < 100; c++) states[c] = evaluateAnimGraph(document, states[c]!, 1 / 60 + c * 1e-5, rules(tick) as never);
      const evaluated = performance.now() - start;
      start = performance.now();
      for (let c = 0; c < 100; c++) {
        const state = states[c]!, { clips, rig } = characters[c]!;
        const playing = state.layers.map((layer) => index[layer.clipAssetGuid!]!);
        const layering = state.boneModifiers?.length ? { masks: state.layers.map((layer) => layer.masks), blends: state.layerBlends ?? [], modifiers: state.boneModifiers } as unknown as PoseLayering : null;
        applyPose(rig, playing.length, playing.map((at) => clips[at]!), state.layers.map((layer) => (layer as unknown as { normalisedTime?: number }).normalisedTime! * 30), state.layers.map((layer) => layer.weight), layering);
      }
      if (tick >= 60) { evaluate.push(evaluated); pose.push(performance.now() - start); }
      changes = states[0]!.boneModifiers?.length ?? 0; layers = states[0]!.layers.length;
    }
    const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
    out(`evaluate 100, ${name}`, median(evaluate));
    out(`pose 100, ${name}`, median(pose)); out(`layers, ${name}`, layers, "count"); out(`changes, ${name}`, changes, "count");
  }
  scene.dispose(); engine.dispose();
}, 300_000);
