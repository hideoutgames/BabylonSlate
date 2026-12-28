import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { animBranchFilterKey, type AnimBoneModifier, type AnimLookAtChange, type AnimTransformBoneChange, type AnimTwoBoneIkChange } from "@haptic/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modifiedLocalTrs, readNodeTrs, TRS_LENGTH, turnAbout } from "./anim-bone-modifiers";
import { applyPose, bindPoseClip, poseRigFor, type PoseClip, type PoseLayering } from "./anim-pose";
import { attachSkeletalControlPreview } from "./skeletal-control-preview";

let engine: NullEngine;
let scene: Scene;
let nodes: Record<"actor" | "hips" | "spine" | "arm" | "hand" | "leg", TransformNode>;

/** actor → hips → spine → arm → hand, and hips → leg; each a unit step along +Y from its parent. */
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  const make = (name: string, parent: TransformNode | null) => {
    const node = new TransformNode(name, scene);
    node.parent = parent;
    node.position.set(0, parent ? 1 : 0, 0);
    node.rotationQuaternion = Quaternion.Identity();
    return node;
  };
  const actor = make("actor-1", null);
  const hips = make("hips", actor);
  const spine = make("spine", hips);
  const arm = make("arm", spine);
  nodes = { actor, hips, spine, arm, hand: make("hand", arm), leg: make("leg", hips) };
});

afterEach(() => {
  rig = null;
  scene.dispose();
  engine.dispose();
});

/** A clip that only holds the leg still, so the arm chain's channels start from rest. */
function legClip(): PoseClip {
  const group = new AnimationGroup("idle", scene);
  const animation = new Animation("idle-leg", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
  animation.setKeys([{ frame: 0, value: new Vector3(0, 1, 0) }, { frame: 10, value: new Vector3(0, 1, 0) }]);
  group.addTargetedAnimation(animation, nodes.leg);
  return bindPoseClip(group, "idle");
}

let rig: { clips: PoseClip[]; rig: ReturnType<typeof poseRigFor> } | null = null;
let frame = 0;

/** Poses the test's one rig (as a slot keeps it across poses) with the changes. */
function pose(...modifiers: PoseLayering["modifiers"]): void {
  if (!rig) {
    const clips = [legClip()];
    rig = { clips, rig: poseRigFor(clips) };
  }
  applyPose(rig.rig, 1, rig.clips, [frame++ % 10], [1], modifiers.length > 0 ? { masks: [], blends: [], modifiers } : null);
}

/** A node's transform relative to the actor's root. */
function actorMatrix(node: TransformNode): Matrix {
  const inverseRoot = nodes.actor.computeWorldMatrix(true).clone().invert();
  return node.computeWorldMatrix(true).multiply(inverseRoot);
}

const rounded = (vector: Vector3) => [vector.x, vector.y, vector.z].map((value) => Number(value.toFixed(5)) + 0);
const actorAt = (node: TransformNode) => rounded(actorMatrix(node).getTranslation());
const actorAxis = (node: TransformNode, axis: Vector3) => rounded(Vector3.TransformNormal(axis, actorMatrix(node)).normalize());

const ik = (change: Partial<AnimTwoBoneIkChange>): AnimTwoBoneIkChange => ({
  kind: "twoBoneIk", bone: "hand", alpha: 1, effector: [0, 0, 0], effectorSpace: "actor", jointTargetSpace: "actor",
  maxStretch: 1, keepEffectorRotation: false, ...change,
});

const lookAt = (change: Partial<AnimLookAtChange>): AnimLookAtChange => ({
  kind: "lookAt", bone: "hand", alpha: 1, target: [0, 0, 0], targetSpace: "actor", aimAxis: [0, 1, 0], limitDegrees: 180, ...change,
});

describe("Two Bone IK", () => {
  it("puts the end bone on a reachable effector, turning its grandparent and parent", () => {
    pose(ik({ effector: [1, 2, 0] }));
    // The spine (the root) sits at (0, 2, 0), the arm and hand one unit on.
    expect(actorAt(nodes.hand)).toEqual([1, 2, 0]);
    expect(actorAt(nodes.spine)).toEqual([0, 2, 0]);
    // A straight chain bends toward where its joint is: up.
    expect(actorAt(nodes.arm)).toEqual([0.5, Number((2 + Math.sqrt(0.75)).toFixed(5)), 0]);
  });

  it("bends toward the Joint Target", () => {
    pose(ik({ effector: [1, 2, 0], jointTarget: [0.5, 2, 5] }));
    expect(actorAt(nodes.hand)).toEqual([1, 2, 0]);
    expect(actorAt(nodes.arm)).toEqual([0.5, 2, Number(Math.sqrt(0.75).toFixed(5))]);
  });

  it("reaches as far as the chain allows, and stretches up to Max Stretch", () => {
    pose(ik({ effector: [0, 10, 0] }));
    expect(actorAt(nodes.hand)[1]).toBeCloseTo(4, 4);
    pose(ik({ effector: [0, 10, 0], maxStretch: 2 }));
    expect(actorAt(nodes.hand)).toEqual([0, 6, 0]);
    expect(nodes.arm.position.y).toBeCloseTo(2, 6);
  });

  it("takes a world-space effector through the actor's placement", () => {
    nodes.actor.position.set(10, 0, 0);
    nodes.actor.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    // Actor-space (1, 2, 0) in the world: a quarter turn about Y takes +X to -Z.
    pose(ik({ effector: [10, 2, -1], effectorSpace: "world" }));
    expect(actorAt(nodes.hand)).toEqual([1, 2, 0]);
  });

  it("keeps the end bone's actor rotation with Keep Effector Rotation", () => {
    pose(ik({ effector: [1, 2, 0], keepEffectorRotation: true }));
    expect(actorAxis(nodes.hand, Vector3.Up())).toEqual([0, 1, 0]);
    pose(ik({ effector: [1, 2, 0] }));
    expect(actorAxis(nodes.hand, Vector3.Up())).not.toEqual([0, 1, 0]);
  });

  it("solves the same under a mirrored parent", () => {
    nodes.hips.scaling.set(1, 1, -1);
    pose(ik({ effector: [0.6, 2.2, 0.5] }));
    expect(actorAt(nodes.hand)).toEqual([0.6, 2.2, 0.5]);
  });

  it("blends each bone by Alpha, and returns the chain to rest once it stops", () => {
    pose(ik({ effector: [1, 2, 0] }));
    const full = nodes.arm.rotationQuaternion!.clone();
    pose(ik({ effector: [1, 2, 0], alpha: 0.5 }));
    const half = Quaternion.Slerp(Quaternion.Identity(), full, 0.5);
    expect(Math.abs(Quaternion.Dot(nodes.arm.rotationQuaternion!, half))).toBeCloseTo(1, 6);
    pose();
    expect(actorAt(nodes.hand)).toEqual([0, 4, 0]);
    expect(actorAt(nodes.arm)).toEqual([0, 3, 0]);
  });
});

describe("Look at", () => {
  it("turns the Aim Axis onto the target", () => {
    pose(lookAt({ target: [5, 4, 0] }));
    expect(actorAxis(nodes.hand, Vector3.Up())).toEqual([1, 0, 0]);
    // It turns about its own origin.
    expect(actorAt(nodes.hand)).toEqual([0, 4, 0]);
  });

  it("turns no further than the limit", () => {
    pose(lookAt({ target: [5, 4, 0], limitDegrees: 45 }));
    const aim = actorAxis(nodes.hand, Vector3.Up());
    expect(aim[0]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(aim[1]).toBeCloseTo(Math.SQRT1_2, 4);
  });

  it("rolls the Up Axis toward the actor's up", () => {
    // Rolled half a turn about its aim (+Z), its +Y points down until Look at rolls it back.
    nodes.hand.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.PI);
    pose(lookAt({ target: [0, 4, 5], aimAxis: [0, 0, 1], upAxis: [0, 1, 0] }));
    expect(actorAxis(nodes.hand, Vector3.Forward())).toEqual([0, 0, 1]);
    expect(actorAxis(nodes.hand, Vector3.Up())).toEqual([0, 1, 0]);
  });

  it("takes a world-space target through the actor's placement", () => {
    nodes.actor.position.set(0, 0, 3);
    pose(lookAt({ target: [5, 4, 3], targetSpace: "world" }));
    expect(actorAxis(nodes.hand, Vector3.Up())).toEqual([1, 0, 0]);
  });
});

describe("Changes from both states of a crossfade", () => {
  type Change = PoseLayering["modifiers"][number];
  /** `left` and `right` as the states of a crossfade `t` through send them. */
  const crossfade = (t: number, left: Change[], right: Change[]) => pose(
    ...[left, right].flatMap((changes, side) => changes.map((change): AnimBoneModifier => ({ ...change, sides: [{ blend: 0, side, weight: side === 0 ? 1 - t : t }] }))),
  );
  /** Degrees the hand's aim is turned from the pose, toward +X. */
  const aim = () => {
    const [x, y] = actorAxis(nodes.hand, Vector3.Up());
    return Number(((Math.atan2(x!, y!) * 180) / Math.PI).toFixed(2)) + 0;
  };
  const times = [0.25, 0.5, 0.75];

  it("hold a Look at both states have, and turn from one target to the other", () => {
    const [left, right] = [lookAt({ target: [-5, 4, 0] }), lookAt({ target: [5, 4, 0] })];
    expect(times.map((t) => { crossfade(t, [right], [right]); return aim(); })).toEqual([90, 90, 90]);
    expect(times.map((t) => { crossfade(t, [left], [right]); return aim(); })).toEqual([-45, 0, 45]);
    // Each state's own Alpha still counts: a quarter of the way from the pose's 0 and 90 degrees' half.
    crossfade(0.5, [{ ...right, alpha: 0.5 }], [right]);
    expect(aim()).toBe(67.5);
  });

  it("keep a hand on the effector both states reach for", () => {
    const reach = ik({ effector: [1, 2, 0] });
    expect(times.map((t) => { crossfade(t, [reach], [reach]); return actorAt(nodes.hand); })).toEqual([[1, 2, 0], [1, 2, 0], [1, 2, 0]]);
  });

  it("add what both states add once", () => {
    const lift = (y: number): AnimTransformBoneChange => ({ kind: "transform", bone: "hand", alpha: 1, translation: { value: [0, y, 0], mode: "add", space: "parent" } });
    expect(times.map((t) => { crossfade(t, [lift(1)], [lift(1)]); return nodes.hand.position.y; })).toEqual([2, 2, 2]);
    expect(times.map((t) => { crossfade(t, [lift(1)], [lift(3)]); return nodes.hand.position.y; })).toEqual([2.5, 3, 3.5]);
    // A bone only one state changes mixes with the pose.
    expect(times.map((t) => { crossfade(t, [{ ...lift(2), bone: "arm" }], [lift(1)]); return [nodes.arm.position.y, nodes.hand.position.y]; }))
      .toEqual([[2.5, 1.25], [2, 1.5], [1.5, 1.75]]);
  });

  it("apply one state's controls on each other, never on the other state's", () => {
    // The arm turns, then the hand looks at the target from where the arm took it.
    const turned = (angle: number): Change[] => [
      { kind: "transform", bone: "arm", alpha: 1, rotation: { value: Quaternion.RotationAxis(Vector3.Forward(), angle).asArray(), mode: "add", space: "actor" } },
      lookAt({ target: [5, 4, 0] }),
    ];
    const rotations = () => [nodes.arm, nodes.hand].map((node) => node.rotationQuaternion!.clone());
    pose(...turned(0.4));
    const from = rotations();
    pose(...turned(-0.8));
    const to = rotations();
    for (const t of times) {
      crossfade(t, turned(0.4), turned(-0.8));
      rotations().forEach((rotation, i) => expect(Math.abs(Quaternion.Dot(rotation, Quaternion.Slerp(from[i]!, to[i]!, t)))).toBeCloseTo(1, 6));
    }
  });

  it("mix a blend inside each state before the states", () => {
    const at = (x: number, ...sides: [number, number, number][]) => ({ ...lookAt({ target: [x, 4, 0] }), sides: sides.map(([blend, side, weight]) => ({ blend, side, weight })) });
    // Both states blend the same Look at with itself: the hand holds its aim (0.68 of it when each change took its turn).
    pose(at(5, [0, 0, 0.5], [1, 0, 0.5]), at(5, [0, 0, 0.5], [1, 1, 0.5]), at(5, [0, 1, 0.5], [2, 0, 0.5]), at(5, [0, 1, 0.5], [2, 1, 0.5]));
    expect(aim()).toBe(90);
    // One state halfway between left and right, the other right: a quarter of the way to the first.
    pose(at(-5, [0, 0, 0.25], [1, 0, 0.5]), at(5, [0, 0, 0.25], [1, 1, 0.5]), at(5, [0, 1, 0.75]));
    expect(aim()).toBe(67.5);
  });

  it("mix a Layered Blend's inputs by each bone's own weight", () => {
    if (!rig) pose();
    const blends = [{ filters: [animBranchFilterKey([{ bone: "hand", blendDepth: 0 }])], weights: [0.5] }];
    const lift = (bone: string, y: number, input: number): AnimBoneModifier => ({ kind: "transform", bone, alpha: 1, translation: { value: [0, y, 0], mode: "add", space: "parent" },
      sides: [{ blend: 1, side: input + 1, weight: input < 0 ? 1 : 0.5, masks: [{ blend: 0, input }] }] });
    // The hand is half the layer's; the arm, outside its branch, is the Base Pose's alone.
    applyPose(rig!.rig, 1, rig!.clips, [frame++ % 10], [1], { masks: [], blends, modifiers: [lift("arm", 1, -1), lift("hand", 1, -1), lift("arm", 5, 0), lift("hand", 3, 0)] });
    expect([nodes.arm.position.y, nodes.hand.position.y]).toEqual([2, 3]);
  });

  it("change nothing, to the last bit, when one state alone changes bones", () => {
    const changes = [lookAt({ target: [5, 4, 1], alpha: 0.3 }), ik({ effector: [0.6, 2.2, 0.5], alpha: 0.7 }), lookAt({ target: [-1, 4, 0], alpha: 0.45, limitDegrees: 40 })];
    const bits = () => [nodes.spine, nodes.arm, nodes.hand].flatMap((node) => [...node.position.asArray(), ...node.rotationQuaternion!.asArray(), ...node.scaling.asArray()]);
    pose(...changes);
    const alone = bits();
    crossfade(0, changes, []);
    expect(bits()).toEqual(alone);
  });
});

describe("IK target markers", () => {
  it("marks each target in the world, through the actor's placement for actor space, and hides the rest", () => {
    nodes.actor.position.set(0, 0, 3);
    const markers = attachSkeletalControlPreview(nodes.actor, scene);
    markers.update([lookAt({ target: [1, 2, 0] }), ik({ effector: [0, 1, 0], effectorSpace: "world", jointTarget: [0, 0, 1] })]);
    expect(markers.targetCount).toBe(3);
    const shown = scene.meshes.filter((mesh) => mesh.name.startsWith("ik_target_") && mesh.isEnabled());
    expect(shown.map((mesh) => rounded(mesh.position))).toEqual([[1, 2, 3], [0, 1, 0], [0, 0, 4]]);
    markers.update([]);
    expect(markers.targetCount).toBe(0);
    expect(scene.meshes.some((mesh) => mesh.name.startsWith("ik_target_") && mesh.isEnabled())).toBe(false);
    markers.dispose();
  });
});

describe("turnAbout and multi-channel actor-space parity", () => {
  it("matches T(-p) * R * T(p) across 100 rotations, pivots, and mirrored negative-scale matrices", () => {
    const out = new Matrix();
    const expected = new Matrix();
    for (let i = 0; i < 100; i++) {
      const s = i % 3 === 0 ? -1 : 1;
      const base = Matrix.Compose(
        new Vector3(1 + (i % 5) * 0.25, 1 + ((i + 1) % 4) * 0.2, s * (1 + (i % 3) * 0.3)),
        Quaternion.RotationYawPitchRoll(i * 0.31, i * 0.19 - 0.5, i * 0.47),
        new Vector3((i % 7) - 3, ((i * 3) % 11) - 5, ((i * 5) % 9) - 4),
      );
      const axis = new Vector3(Math.sin(i * 1.1 + 0.2), Math.cos(i * 0.7 + 0.5), Math.sin(i * 0.3 - 0.4)).normalize();
      const rot = Quaternion.RotationAxis(axis, (i * 0.23) % (Math.PI * 2));
      const point = new Vector3((i % 5) * 0.7 - 1.4, ((i * 2) % 7) * 0.6 - 2.1, ((i * 3) % 5) * 0.8 - 1.6);

      turnAbout(base, rot, point, out);
      const refPivot = Matrix.Translation(-point.x, -point.y, -point.z)
        .multiply(Matrix.FromQuaternionToRef(rot, new Matrix()))
        .multiply(Matrix.Translation(point.x, point.y, point.z));
      base.multiplyToRef(refPivot, expected);

      for (let k = 0; k < 16; k++) {
        expect(out.m[k]).toBeCloseTo(expected.m[k]!, 5);
      }
    }
  });

  it("batches actor-space scale, rotation, and translation identically under a rotated scaled parent", () => {
    nodes.hips.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.4, -0.3, 0.2);
    nodes.hips.scaling.set(1.5, 1.5, -1.5);
    nodes.spine.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), 0.5);
    const base = new Float64Array(TRS_LENGTH);
    const out = new Float64Array(TRS_LENGTH);
    readNodeTrs(nodes.arm, base);
    const rot = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 4);
    modifiedLocalTrs(nodes.arm, {
      kind: "transform",
      bone: "arm",
      alpha: 1,
      scale: { mode: "replace", space: "actor", value: [2, 2, 2] },
      rotation: { mode: "add", space: "actor", value: [rot.x, rot.y, rot.z, rot.w] },
      translation: { mode: "replace", space: "actor", value: [1, 3, -2] },
    }, base, out);
    // Applying the result and computing arm's actor matrix should land at actor translation (1, 3, -2).
    nodes.arm.position.set(out[0]!, out[1]!, out[2]!);
    nodes.arm.rotationQuaternion!.set(out[3]!, out[4]!, out[5]!, out[6]!);
    nodes.arm.scaling.set(out[7]!, out[8]!, out[9]!);
    expect(actorAt(nodes.arm)).toEqual([1, 3, -2]);
  });
});
