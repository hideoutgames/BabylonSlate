import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import { parsePortalProperties, portalFrame, portalMap } from "@haptic/core";
import { afterEach, describe, expect, it } from "vitest";
import { meshFileMatrix, noteModelFile } from "./mesh-file-axes";
import { markPlayDebugOverlay } from "./play-debug-overlay";
import { PlayPortals } from "./play-portals";
import { createPortalSurfaceMesh } from "./portals";
import { admitSceneMeshWith, admittedSceneMeshes, createSceneStreamAdmission } from "./scene-stream-admission";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import type { SnapshotCarry, SnapshotSampler } from "./snapshot-sync";

/** To whole centimetres, without a negative zero. */
const whole = (value: number) => Math.round(value) + 0;
const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const PLACES = { a: [0, 0, 0], b: [5000, 0, 0], c: [0, 0, 9000] } as const;

/** Three portals facing -Z, a → b → c → b, and an actor (slot 1) whose camera (slot 2) stands 300 behind it. */
function play() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  for (const [key, link] of [["a", "b"], ["b", "c"], ["c", "b"]] as const) {
    const mesh = createPortalSurfaceMesh(scene, key, { key, link, properties: parsePortalProperties({ width: 200, height: 300 }) });
    mesh.position.fromArray(PLACES[key]);
  }
  const root = new TransformNode("actor", scene) as unknown as Mesh;
  const camera = new FreeCamera("game", Vector3.Zero(), scene);
  const binding = { meshes: new Map([[1, root]]), cameras: new Map([[2, camera]]), lights: new Map(), possessedCameraSlotId: 2 } as unknown as SnapshotSceneBinding;
  const carries: SnapshotCarry[] = [];
  let settled = 0;
  const portals = new PlayPortals(scene, binding, { carry: (carry: SnapshotCarry) => { carries.push(carry); } } as unknown as SnapshotSampler, () => { settled++; });
  const near = (travelers: { slotId: number; slots: number[]; near: boolean }[]) =>
    portals.apply({ type: "portalTravelers", view: 1, travelers: travelers.map((traveler) => ({ ...traveler, middle: [0, 0, 0] })) } as unknown as CommandMessage);
  near([{ slotId: 1, slots: [1, 2], near: true }]);
  /** The actor at `at` facing `yaw`, the camera behind it. */
  const stand = (at: readonly [number, number, number], yaw: number, back = 300) => {
    root.position.fromArray(at as unknown as number[]);
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
    camera.position.set(at[0] - Math.sin(yaw) * back, at[1] + 40, at[2] - Math.cos(yaw) * back);
    camera.rotation.set(0, yaw, 0);
    camera.rotationQuaternion = null as unknown as Quaternion;
  };
  /** Where the camera is while a frame draws. */
  const drawn = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    camera.getViewMatrix(true);
    const at = camera.globalPosition.asArray().map(whole), forward = camera.getForwardRay(1).direction.asArray().map((value) => Math.round(value * 100) / 100 + 0);
    scene.onAfterRenderObservable.notifyObservers(scene);
    return { at, forward };
  };
  const map = (into: keyof typeof PLACES, out: keyof typeof PLACES) => {
    const frame = (key: keyof typeof PLACES) => {
      const [x, y, z] = PLACES[key];
      return portalFrame({ position: { x, y, z }, rotation: IDENTITY, scale: { x: 1, y: 1, z: 1 } }, 200, 300);
    };
    return portalMap(frame(into), frame(out));
  };
  const travel = (into: keyof typeof PLACES, out: keyof typeof PLACES) => {
    const { rotation: r, translation: t } = map(into, out);
    portals.apply({ type: "portalTravel", frameId: 9, slotId: 1, slots: [1, 2], into, out, rotation: [r.x, r.y, r.z, r.w], translation: [t.x, t.y, t.z], yaw: 180 } as unknown as CommandMessage);
    return carries.at(-1)!;
  };
  return { scene, binding, camera, root, portals, stand, drawn, travel, near, settled: () => settled };
}

describe("the game's camera around portals", () => {
  it("stays in its own place while nothing is between it and its actor", () => {
    const { stand, drawn, settled } = play();
    stand([0, 0, -200], 0);
    expect(drawn()).toEqual({ at: [0, 40, -500], forward: [0, 0, 1] });
    expect(settled()).toBe(1);
  });

  it("is drawn where the actor came from until it has followed, and is back in the actor's place after each draw", () => {
    const { stand, drawn, travel, camera } = play();
    travel("a", "b").onThrough();
    // 50 out of b, walking on in -Z: the camera is still 250 behind b's plane, so before a.
    stand([5000, 0, -50], Math.PI);
    expect(drawn()).toEqual({ at: [0, 40, -250], forward: [0, 0, 1] });
    expect(camera.position.asArray().map(whole)).toEqual([5000, 40, 250]);
    expect(camera.rotationQuaternion).toBeNull();
    // Out of b too.
    stand([5000, 0, -400], Math.PI);
    expect(drawn()).toEqual({ at: [5000, 40, -100], forward: [0, 0, -1] });
  });

  it("goes back by the portal the actor used, though two lead there", () => {
    const { stand, drawn, travel } = play();
    travel("a", "b").onThrough();
    travel("b", "c").onThrough();
    travel("c", "b").onThrough();
    // Behind b again: this time it came from c, not a.
    stand([5000, 0, -50], Math.PI);
    expect(drawn().at).toEqual([0, 40, 8750]);
  });

  it("goes first when it stands ahead of its actor", () => {
    const { stand, drawn } = play();
    // An eye 40 before a body whose middle is still 10 short of a's plane.
    stand([0, 0, -10], 0, -40);
    expect(drawn()).toEqual({ at: [5000, 40, -30], forward: [0, 0, -1] });
    // One that looks back at its actor out of a, where nothing leads, has nowhere to look from.
    stand([0, 0, -100], Math.PI);
    expect(drawn()).toEqual({ at: [0, 40, 200], forward: [0, 0, -1] });
  });

  it("lets what belongs to the game use the camera where the game has it, within a draw", () => {
    const { scene, stand, travel, portals, camera } = play();
    travel("a", "b").onThrough();
    stand([5000, 0, -50], Math.PI);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(whole(camera.globalPosition.x)).toBe(0);
    portals.withGameCamera(() => expect(whole(camera.globalPosition.x)).toBe(5000));
    expect(whole(camera.globalPosition.x)).toBe(0);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(whole(camera.globalPosition.x)).toBe(5000);
  });

  it("holds the camera back only once the shown pose is through, by where its middle is", () => {
    const { travel } = play(), carry = travel("a", "b");
    expect(carry).toMatchObject({ frameId: 9, slotId: 1, slots: [1, 2] });
    expect(carry.isThrough({ x: 5000, y: 0, z: 5 }, IDENTITY)).toBe(false);
    expect(carry.isThrough({ x: 5000, y: 0, z: -5 }, IDENTITY)).toBe(true);
  });
});

describe("an actor that stands in an opening", () => {
  function body(root: Mesh, scene: Scene) {
    const mesh = MeshBuilder.CreateBox("body", { size: 80 }, scene);
    mesh.material = new StandardMaterial("skin", scene);
    mesh.parent = root;
    return mesh;
  }

  it("shows on both sides at once, sharing its geometry and Material, and only while it reaches through", () => {
    const { scene, root, stand, drawn } = play(), mesh = body(root, scene);
    const copy = () => scene.getMeshByName("portalCopy:body") as Mesh;
    stand([0, 0, -200], 0);
    drawn();
    expect(copy().isEnabled()).toBe(false);
    // Its middle is 10 short of a's plane: 30 of it is past.
    stand([30, 0, -10], 0);
    drawn();
    expect(copy().isEnabled()).toBe(true);
    expect(copy().getWorldMatrix().getTranslation().asArray().map(whole)).toEqual([4970, 0, 10]);
    expect([copy().geometry, copy().material]).toEqual([mesh.geometry, mesh.material]);
    // Beside the opening it goes past it, not through.
    stand([400, 0, -10], 0);
    drawn();
    expect(copy().isEnabled()).toBe(false);
  });

  it("is drawn on both sides while another Scene loads, and so is a debug line; what loads is not", () => {
    const { scene, root, stand, drawn, binding } = play();
    const admission = createSceneStreamAdmission(scene, binding), identity = { actorGuid: "stream", streamLoadId: 1 };
    admission.receive({ type: "sceneStreamLoading", ...identity });
    const before = admittedSceneMeshes(scene)!.length;
    admission.receive({ type: "spawn", actorGuid: "child", classId: "Actor", slotId: 3, sceneStreamActorGuid: "stream", streamLoadId: 1 });
    binding.meshes.set(3, MeshBuilder.CreateBox("loading", {}, scene));
    expect(admittedSceneMeshes(scene)).toHaveLength(before);
    const mesh = body(root, scene);
    stand([30, 0, -10], 0);
    drawn();
    const copy = scene.getMeshByName("portalCopy:body")!;
    expect(copy.isEnabled()).toBe(true);
    // The body and its copy, once each.
    expect(admittedSceneMeshes(scene)!.filter((entry) => entry === mesh || entry === copy)).toHaveLength(2);
    const line = MeshBuilder.CreateLines("trace", { points: [Vector3.Zero(), Vector3.Up()] }, scene);
    markPlayDebugOverlay(line);
    expect(admittedSceneMeshes(scene)).toContain(line);
    // One that stands for something still loading waits with it.
    const early = MeshBuilder.CreateBox("early", {}, scene);
    admitSceneMeshWith(early, binding.meshes.get(3)!);
    expect(admittedSceneMeshes(scene)).not.toContain(early);
    admission.publish([3], identity);
    expect(admittedSceneMeshes(scene) ?? scene.meshes).toContain(early);
    admission.clear();
  });

  it("is told its own space by its Material on both sides, as a model with a file's units is", () => {
    const { scene, root, stand, drawn } = play(), mesh = body(root, scene), importScale = new TransformNode("__importScale", scene);
    importScale.parent = root;
    importScale.scaling.setAll(100);
    mesh.parent = importScale;
    mesh.scaling.setAll(0.01);
    mesh.position.y = 0.2;
    noteModelFile(importScale);
    stand([30, 0, -10], 0);
    drawn();
    expect(meshFileMatrix(mesh).getTranslation().y).toBeCloseTo(20, 6);
    expect(meshFileMatrix(scene.getMeshByName("portalCopy:body")!)).toBe(meshFileMatrix(mesh));
  });

  it("shows what is still behind it where it came from, not where the exit leads", () => {
    const { scene, root, stand, drawn, travel } = play();
    body(root, scene);
    stand([0, 0, -10], 0);
    drawn();
    travel("a", "b").onThrough();
    stand([5000, 0, -10], Math.PI);
    drawn();
    const copy = scene.getMeshByName("portalCopy:body")!;
    expect(copy.getWorldMatrix().getTranslation().asArray().map(whole)).toEqual([0, 0, 10]);
    // Wholly out, and then into b: now it is c it reaches.
    stand([5000, 0, -300], 0);
    drawn();
    expect(copy.isEnabled()).toBe(false);
    stand([5000, 0, -10], 0);
    drawn();
    expect(copy.getWorldMatrix().getTranslation().asArray().map(whole)).toEqual([0, 0, 9010]);
  });

  it("leaves no copy, and the actor's own geometry and Material untouched, once it is away or gone", () => {
    const { scene, root, stand, drawn, near } = play(), mesh = body(root, scene);
    stand([0, 0, -10], 0);
    drawn();
    near([{ slotId: 1, slots: [1, 2], near: false }]);
    expect(scene.getMeshByName("portalCopy:body")).toBeNull();
    expect(scene.materials).toContain(mesh.material);
    expect(mesh.geometry!.getTotalVertices()).toBeGreaterThan(0);
    near([{ slotId: 1, slots: [1, 2], near: true }]);
    drawn();
    expect(scene.getMeshByName("portalCopy:body")).not.toBeNull();
    mesh.dispose();
    drawn();
    expect(scene.getMeshByName("portalCopy:body")).toBeNull();
  });
});
