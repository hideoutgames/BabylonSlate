import { BOOL, FLOAT, FRAME, INT, POSE, ROTATOR, VEC3, pin, type GraphPin, type NodeDefinition } from "@haptic/scripting";

/**
 * Animation Graph pose (3D) and frame (2D) nodes. Their pose and frame wires are structure the evaluator in
 * `@haptic/anim-graph` reads; only their data inputs compile, into one `evaluate(ctx)` module per graph
 * (`compilePoseDataGraph`). Each node's own settings (its Animation, Loop, blend times) live in its data.
 */

/** Inputs a Blend Poses By Int or Select Frame By Int node starts with, and the most it takes. */
export const ANIM_POSE_DEFAULT_INPUTS = 2;
export const ANIM_POSE_MAX_INPUTS = 16;

export function animPoseInputCount(properties: Record<string, unknown>): number {
  const value = Number(properties.count);
  return Number.isFinite(value) ? Math.max(2, Math.min(ANIM_POSE_MAX_INPUTS, Math.round(value))) : ANIM_POSE_DEFAULT_INPUTS;
}

/** A Layered Blend Per Bone's blend inputs: 1 to 16. */
export function animLayeredBlendInputCount(properties: Record<string, unknown>): number {
  const value = Number(properties.count);
  return Number.isFinite(value) ? Math.max(1, Math.min(ANIM_POSE_MAX_INPUTS, Math.round(value))) : 1;
}

/** Pose nodes compile to nothing themselves; the pose-data module reads their data inputs. */
const structural = (): undefined => undefined;

function poseNode(
  id: string,
  title: string,
  pins: (properties: Record<string, unknown>) => GraphPin[],
  searchAliases?: readonly string[],
): NodeDefinition {
  return {
    id, title, category: "animation", pure: true, declaredPinOrder: true, pins, codegen: structural,
    ...(searchAliases ? { searchAliases } : {}),
  };
}

const out = (type: typeof POSE) => pin("pose", type === FRAME ? "frame" : "pose", "out", type);

export const animPoseNodes: NodeDefinition[] = [
  // 3D pose graphs.
  poseNode("anim.pose.output", "Output Pose", () => [pin("pose", "pose", "in", POSE)]),
  poseNode("anim.pose.sequencePlayer", "Sequence Player", () => [
    pin("playRate", "playRate", "in", FLOAT, "data", true, 1),
    pin("startPosition", "startPosition", "in", FLOAT, "data", true, 0),
    out(POSE),
  ]),
  poseNode("anim.pose.sequenceEvaluator", "Sequence Evaluator", () => [
    pin("normalizedTime", "normalizedTime", "in", FLOAT, "data", true, 0),
    out(POSE),
  ]),
  poseNode("anim.pose.blendSpacePlayer", "Blend Space Player", () => [
    pin("x", "x", "in", FLOAT, "data", true, 0),
    pin("y", "y", "in", FLOAT, "data", true, 0),
    pin("playRate", "playRate", "in", FLOAT, "data", true, 1),
    out(POSE),
  ]),
  poseNode("anim.pose.restPose", "Rest Pose", () => [out(POSE)]),
  poseNode("anim.pose.blend", "Blend", () => [
    pin("a", "a", "in", POSE),
    pin("b", "b", "in", POSE),
    pin("alpha", "alpha", "in", FLOAT, "data", true, 0.5),
    out(POSE),
  ]),
  poseNode("anim.pose.blendByBool", "Blend Poses By Bool", () => [
    pin("truePose", "truePose", "in", POSE),
    pin("falsePose", "falsePose", "in", POSE),
    pin("active", "active", "in", BOOL, "data", true, true),
    out(POSE),
  ]),
  poseNode("anim.pose.blendByInt", "Blend Poses By Int", (properties) => [
    ...Array.from({ length: animPoseInputCount(properties) }, (_, index) => pin(`pose${index}`, `pose${index}`, "in", POSE)),
    pin("activeIndex", "activeIndex", "in", INT, "data", true, 0),
    out(POSE),
  ]),
  poseNode(
    "anim.pose.layeredBlendPerBone",
    "Layered Blend Per Bone",
    (properties) => [
      pin("basePose", "basePose", "in", POSE),
      ...Array.from({ length: animLayeredBlendInputCount(properties) }, (_, index) => [
        pin(`blendPose${index}`, `blendPose${index}`, "in", POSE),
        pin(`blendWeight${index}`, `blendWeight${index}`, "in", FLOAT, "data", true, 1),
      ]).flat(),
      out(POSE),
    ],
    ["Layer Blend", "Upper Body", "Bone Mask", "Avatar Mask"],
  ),
  poseNode(
    "anim.pose.slot",
    "Slot",
    () => [pin("source", "source", "in", POSE), out(POSE)],
    ["Montage", "One Shot"],
  ),
  poseNode(
    "anim.pose.applyAdditive",
    "Apply Additive",
    () => [
      pin("base", "base", "in", POSE),
      pin("additive", "additive", "in", POSE),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["Additive", "Aim Offset", "Lean"],
  ),
  poseNode(
    "anim.pose.saveCachedPose",
    "Save Cached Pose",
    () => [pin("pose", "pose", "in", POSE)],
    ["Cache Pose"],
  ),
  poseNode(
    "anim.pose.useCachedPose",
    "Use Cached Pose",
    () => [out(POSE)],
  ),
  // Skeletal controls (`anim.control.*`) change bones of the pose they take.
  poseNode(
    "anim.control.transformBone",
    "Transform Bone",
    () => [
      pin("sourcePose", "sourcePose", "in", POSE),
      pin("translation", "translation", "in", VEC3, "data", true, { x: 0, y: 0, z: 0 }),
      pin("rotation", "rotation", "in", ROTATOR, "data", true, { pitch: 0, yaw: 0, roll: 0 }),
      pin("scale", "scale", "in", VEC3, "data", true, { x: 1, y: 1, z: 1 }),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["Modify Bone", "Transform (Modify) Bone"],
  ),
  poseNode(
    "anim.control.lookAt",
    "Look At",
    () => [
      pin("sourcePose", "sourcePose", "in", POSE),
      pin("target", "target", "in", VEC3, "data", true, { x: 0, y: 0, z: 0 }),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["Aim", "Head Look", "Look At Target"],
  ),
  poseNode(
    "anim.control.twoBoneIk",
    "Two Bone IK",
    () => [
      pin("sourcePose", "sourcePose", "in", POSE),
      pin("effector", "effector", "in", VEC3, "data", true, { x: 0, y: 0, z: 0 }),
      pin("jointTarget", "jointTarget", "in", VEC3, "data", true, { x: 0, y: 0, z: 0 }),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["IK", "Inverse Kinematics", "Reach", "Limb IK"],
  ),
  poseNode(
    "anim.control.springBones",
    "Spring Bones",
    () => [
      pin("sourcePose", "sourcePose", "in", POSE),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["Kawaii Physics", "Dynamics", "Jiggle", "Tail", "Hair", "Cape"],
  ),
  poseNode(
    "anim.control.footPlacement",
    "Foot Placement",
    () => [
      pin("sourcePose", "sourcePose", "in", POSE),
      pin("alpha", "alpha", "in", FLOAT, "data", true, 1),
      out(POSE),
    ],
    ["Foot IK", "Leg IK", "Ground Alignment", "Feet On Ground"],
  ),
  // 2D frame graphs.
  poseNode("anim.frame.output", "Output Frame", () => [pin("frame", "frame", "in", FRAME)]),
  poseNode("anim.frame.spritePlayer", "Sprite Animation Player", () => [
    pin("playRate", "playRate", "in", FLOAT, "data", true, 1),
    pin("startFrame", "startFrame", "in", INT, "data", true, 0),
    out(FRAME),
  ]),
  poseNode("anim.frame.spriteBlendSpacePlayer", "Sprite Blend Space Player", () => [
    pin("x", "x", "in", FLOAT, "data", true, 0),
    pin("y", "y", "in", FLOAT, "data", true, 0),
    pin("playRate", "playRate", "in", FLOAT, "data", true, 1),
    out(FRAME),
  ]),
  poseNode("anim.frame.selectByBool", "Select Frame By Bool", () => [
    pin("trueFrame", "trueFrame", "in", FRAME),
    pin("falseFrame", "falseFrame", "in", FRAME),
    pin("active", "active", "in", BOOL, "data", true, true),
    out(FRAME),
  ]),
  poseNode("anim.frame.selectByInt", "Select Frame By Int", (properties) => [
    ...Array.from({ length: animPoseInputCount(properties) }, (_, index) => pin(`frame${index}`, `frame${index}`, "in", FRAME)),
    pin("activeIndex", "activeIndex", "in", INT, "data", true, 0),
    out(FRAME),
  ]),
  poseNode(
    "anim.frame.slot",
    "Frame Slot",
    () => [pin("source", "source", "in", FRAME), out(FRAME)],
    ["Montage", "One Shot"],
  ),
  poseNode("anim.frame.flip", "Flip Frame", () => [
    pin("frame", "frame", "in", FRAME),
    pin("flipX", "flipX", "in", BOOL, "data", true, false),
    pin("flipY", "flipY", "in", BOOL, "data", true, false),
    out(FRAME),
  ]),
];
