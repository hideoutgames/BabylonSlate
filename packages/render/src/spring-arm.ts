import { UNITS_PER_METRE } from "@haptic/core";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import {
  springArmSocketPosition,
  stepSpringArmLag,
  type SpringArmLag,
  type SpringArmPose,
  type SpringArmProperties,
  type Transform,
} from "@haptic/core";
import { RENDERING_GROUP } from "./sorting";
import { drawWhateverTheView } from "./play-view-culling";

/** Play part mesh kind the runtime emits for a `SpringArmComponent`. */
export const SPRING_ARM_MESH_KIND = "springarm";
export const SPRING_ARM_DEBUG_PREFIX = "springArmDebug:";
/** Samples kept for each debug socket trail. */
const SPRING_ARM_DEBUG_TRAIL_POINTS = 48;

const EDITOR_BOOM_COLOR = new Color3(0.92, 0.93, 0.96);
const TARGET_COLOR = new Color4(1, 0.85, 0.2, 1);
const LAGGED_COLOR = new Color4(0.25, 1, 0.45, 1);
const OFFSET_COLOR = new Color4(1, 0.3, 0.25, 1);
const MARKER_SIZE = 0.12 * UNITS_PER_METRE;

type SpringArmMetadata = { springArmSocket?: TransformNode };

/** Add the node that children attach to, `armLength` behind the arm pivot. */
function addSpringArmSocket(arm: Mesh, armLength: number): TransformNode {
  const socket = new TransformNode(`${arm.name}:socket`, arm.getScene());
  socket.parent = arm;
  socket.position.fromArray(springArmSocketPosition(armLength));
  arm.metadata = { ...(arm.metadata ?? {}), springArmSocket: socket };
  return socket;
}

function springArmSocketOf(node: Node | null | undefined): TransformNode | null {
  const socket = (node?.metadata as SpringArmMetadata | null | undefined)?.springArmSocket;
  return socket && !socket.isDisposed() ? socket : null;
}

/** Children of a spring arm attach at its socket; any other parent is used as is. */
export function attachmentParentFor(parent: TransformNode): TransformNode {
  return springArmSocketOf(parent) ?? parent;
}

function crossLines(center: Vector3): Vector3[][] {
  return [
    [center.add(new Vector3(-MARKER_SIZE, 0, 0)), center.add(new Vector3(MARKER_SIZE, 0, 0))],
    [center.add(new Vector3(0, -MARKER_SIZE, 0)), center.add(new Vector3(0, MARKER_SIZE, 0))],
    [center.add(new Vector3(0, 0, -MARKER_SIZE)), center.add(new Vector3(0, 0, MARKER_SIZE))],
  ];
}

/** Editor visual: pivot marker, the arm line, and a socket marker children attach to. */
export function createEditorSpringArmMesh(scene: Scene, name: string, armLength: number): Mesh {
  const end = Vector3.FromArray(springArmSocketPosition(armLength));
  const mesh = CreateLineSystem(
    name,
    { lines: [...crossLines(Vector3.Zero()), [Vector3.Zero(), end], ...crossLines(end)] },
    scene,
  );
  mesh.color = EDITOR_BOOM_COLOR;
  addSpringArmSocket(mesh, armLength);
  return mesh;
}

/** Last lagged arm pivot per `slotId|componentId`, kept across visual rebuilds. */
export type SpringArmLagStore = Map<string, SpringArmLag>;

export interface SpringArmRig {
  key: string;
  arm: Mesh;
  socket: TransformNode;
  properties: SpringArmProperties;
  authored: { position: Vector3; rotation: Quaternion; scaling: Vector3 };
  debug: SpringArmDebugLines | null;
}

const rigsByRoot = new WeakMap<Mesh, SpringArmRig[]>();
const cameraAnchors = new WeakMap<Mesh, Mesh>();

/**
 * Turn a Play part mesh (already posed at its authored local TRS) into a
 * spring arm. The lag writes the arm's local pose every frame; the authored
 * pose is kept as the lag target.
 */
export function createPlaySpringArmRig(
  root: Mesh,
  arm: Mesh,
  key: string,
  properties: SpringArmProperties,
): SpringArmRig {
  const socket = addSpringArmSocket(arm, properties.armLength);
  const rig: SpringArmRig = {
    key,
    arm,
    socket,
    properties,
    authored: {
      position: arm.position.clone(),
      rotation: arm.rotationQuaternion?.clone() ?? Quaternion.FromEulerVector(arm.rotation),
      scaling: arm.scaling.clone(),
    },
    debug: properties.drawDebugLag ? new SpringArmDebugLines(arm, key) : null,
  };
  arm.rotationQuaternion = rig.authored.rotation.clone();
  arm.onDisposeObservable.addOnce(() => rig.debug?.dispose());
  const rigs = rigsByRoot.get(root) ?? [];
  rigs.push(rig);
  rigsByRoot.set(root, rigs);
  return rig;
}

export function springArmRigsOf(root: Mesh): readonly SpringArmRig[] {
  return rigsByRoot.get(root) ?? [];
}

/**
 * Give a rig its component's properties as they are now (an Arm Length or lag write): the socket moves to the new
 * length and the lag steps with the new speeds from the next frame, its accumulated lag kept, and the debug lines are
 * drawn or removed.
 */
export function setSpringArmProperties(rig: SpringArmRig, properties: SpringArmProperties): void {
  rig.properties = properties;
  rig.socket.position.fromArray(springArmSocketPosition(properties.armLength));
  if (properties.drawDebugLag) rig.debug ??= new SpringArmDebugLines(rig.arm, rig.key);
  else {
    rig.debug?.dispose();
    rig.debug = null;
  }
}

/** Change the component's lag target without discarding its accumulated lag. */
export function setSpringArmAuthoredTransform(rig: SpringArmRig, transform: Transform): void {
  rig.authored.position.copyFromFloats(transform.position.x, transform.position.y, transform.position.z);
  rig.authored.rotation.copyFromFloats(transform.rotation.x, transform.rotation.y, transform.rotation.z, transform.rotation.w);
  rig.authored.scaling.copyFromFloats(transform.scale.x, transform.scale.y, transform.scale.z);
}

/** A slot's camera follows this part mesh instead of the actor pose. */
export function setSpringArmCameraAnchor(root: Mesh, anchor: Mesh): void {
  cameraAnchors.set(root, anchor);
}

export function springArmCameraAnchorOf(root: Mesh): Mesh | null {
  const anchor = cameraAnchors.get(root);
  return anchor && !anchor.isDisposed() ? anchor : null;
}

const scratchLocal = new Matrix();
const scratchTarget = new Matrix();
const scratchLagged = new Matrix();
const scratchInverse = new Matrix();
const scratchScale = new Vector3();
const scratchRotation = new Quaternion();
const scratchPosition = new Vector3();
const scratchLaggedRotation = new Quaternion();
const scratchLaggedPosition = new Vector3();

function restoreAuthored(rig: SpringArmRig): void {
  rig.arm.position.copyFrom(rig.authored.position);
  rig.arm.rotationQuaternion!.copyFrom(rig.authored.rotation);
  rig.arm.scaling.copyFrom(rig.authored.scaling);
}

/**
 * Move the arm pivot toward its authored world pose and write the lagged pose
 * back as a local transform, so the socket and every child follow it.
 * `socketLength` is the Camera Probe's length while one is on (the arm
 * shortened in front of what blocks it), else Arm Length.
 */
export function updateSpringArmRig(
  rig: SpringArmRig,
  store: SpringArmLagStore,
  dtSeconds: number,
  socketLength: number = rig.properties.armLength,
): void {
  const parent = rig.arm.parent as TransformNode | null;
  if (!parent || rig.arm.isDisposed()) return;
  rig.socket.position.z = springArmSocketPosition(socketLength)[2];
  const parentWorld = parent.computeWorldMatrix(true);
  const { properties } = rig;
  if (Math.abs(parentWorld.determinant()) < 1e-12) {
    restoreAuthored(rig);
    return;
  }
  Matrix.ComposeToRef(rig.authored.scaling, rig.authored.rotation, rig.authored.position, scratchLocal);
  scratchLocal.multiplyToRef(parentWorld, scratchTarget);
  if (!scratchTarget.decompose(scratchScale, scratchRotation, scratchPosition)) {
    restoreAuthored(rig);
    return;
  }
  const target: SpringArmPose = {
    position: [scratchPosition.x, scratchPosition.y, scratchPosition.z],
    rotation: [scratchRotation.x, scratchRotation.y, scratchRotation.z, scratchRotation.w],
  };
  const lagged = stepSpringArmLag(store.get(rig.key) ?? null, target, dtSeconds, properties);
  store.set(rig.key, lagged);
  if (!properties.enableLocationLag && !properties.enableRotationLag) {
    restoreAuthored(rig);
    rig.debug?.update(scratchTarget, scratchTarget, socketLength);
    return;
  }
  scratchLaggedPosition.fromArray(lagged.position);
  scratchLaggedRotation.set(...lagged.rotation);
  Matrix.ComposeToRef(scratchScale, scratchLaggedRotation, scratchLaggedPosition, scratchLagged);
  parentWorld.invertToRef(scratchInverse);
  scratchLagged.multiplyToRef(scratchInverse, scratchLocal);
  scratchLocal.decompose(rig.arm.scaling, rig.arm.rotationQuaternion!, rig.arm.position);
  rig.debug?.update(scratchTarget, scratchLagged, socketLength);
}

/**
 * World-space lines that show the smoothing: the target arm (yellow), the
 * lagged arm (green), the lag offsets between their pivots and sockets (red),
 * and recent socket trails for both. Every line and point is kept and written again at each frame.
 */
class SpringArmDebugLines {
  readonly mesh: LinesMesh;
  private readonly targetPivot = new Vector3();
  private readonly targetSocket = new Vector3();
  private readonly laggedPivot = new Vector3();
  private readonly laggedSocket = new Vector3();
  private readonly targetCross = crossLines(this.targetSocket);
  private readonly laggedCross = crossLines(this.laggedSocket);
  private readonly targetTrail = trailPoints();
  private readonly laggedTrail = trailPoints();
  private readonly lines: Vector3[][] = [
    [this.targetPivot, this.targetSocket],
    [this.laggedPivot, this.laggedSocket],
    [this.targetPivot, this.laggedPivot],
    [this.targetSocket, this.laggedSocket],
    ...this.targetCross,
    ...this.laggedCross,
    this.targetTrail,
    this.laggedTrail,
  ];
  private readonly redraw: { lines: Vector3[][]; instance: LinesMesh };
  private primed = false;

  constructor(arm: Mesh, key: string) {
    const scene = arm.getScene();
    const colors = this.lines.map((line, index) => line.map(() => {
      if (index === 0 || index === 4 || index === 5 || index === 6 || index === 10) return TARGET_COLOR;
      if (index === 2 || index === 3) return OFFSET_COLOR;
      return LAGGED_COLOR;
    }));
    this.mesh = CreateLineSystem(`${SPRING_ARM_DEBUG_PREFIX}${key}`, { lines: this.lines, colors, updatable: true }, scene);
    this.redraw = { lines: this.lines, instance: this.mesh };
    this.mesh.isPickable = false;
    this.mesh.receiveShadows = false;
    this.mesh.applyFog = false;
    drawWhateverTheView(this.mesh);
    this.mesh.renderingGroupId = RENDERING_GROUP.world;
    this.mesh.metadata = { ...(this.mesh.metadata ?? {}), playDebugOverlay: true };
  }

  update(target: Matrix, lagged: Matrix, armLength: number): void {
    const socketLocal = scratchSocket.fromArray(springArmSocketPosition(armLength));
    target.getTranslationToRef(this.targetPivot);
    lagged.getTranslationToRef(this.laggedPivot);
    Vector3.TransformCoordinatesToRef(socketLocal, target, this.targetSocket);
    Vector3.TransformCoordinatesToRef(socketLocal, lagged, this.laggedSocket);
    writeCross(this.targetCross, this.targetSocket);
    writeCross(this.laggedCross, this.laggedSocket);
    this.push(this.targetTrail, this.targetSocket);
    this.push(this.laggedTrail, this.laggedSocket);
    this.primed = true;
    CreateLineSystem(this.mesh.name, this.redraw);
  }

  dispose(): void {
    this.mesh.dispose();
  }

  /** The newest point goes last, into the vector of the oldest; the first one stands for all before it. */
  private push(trail: Vector3[], point: Vector3): void {
    if (!this.primed) {
      for (let index = 0; index < trail.length; index++) trail[index]!.copyFrom(point);
      return;
    }
    const oldest = trail[0]!;
    for (let index = 1; index < trail.length; index++) trail[index - 1] = trail[index]!;
    trail[trail.length - 1] = oldest.copyFrom(point);
  }
}

const scratchSocket = new Vector3();

const trailPoints = (): Vector3[] => Array.from({ length: SPRING_ARM_DEBUG_TRAIL_POINTS }, () => Vector3.Zero());

/** Moves `crossLines` to another centre. */
function writeCross(lines: readonly Vector3[][], center: Vector3): void {
  for (let axis = 0; axis < 3; axis++) for (let end = 0; end < 2; end++) {
    const size = end === 0 ? -MARKER_SIZE : MARKER_SIZE;
    lines[axis]![end]!.set(center.x + (axis === 0 ? size : 0), center.y + (axis === 1 ? size : 0), center.z + (axis === 2 ? size : 0));
  }
}
