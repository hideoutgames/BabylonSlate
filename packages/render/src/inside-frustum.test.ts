import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InsideFrustumWatches } from "./inside-frustum";
import { SlotRootMap } from "./snapshot-binding";
import { rememberPlayVisualComponents } from "./snapshot-component-commands";

let engine: NullEngine;
let scene: Scene;
let camera: FreeCamera;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  // Looks down +Z from the origin, 0.8 rad vertical field of view, on the Null Engine's 512 × 256 view: at 10 m the
  // view reaches 8.46 m to either side.
  camera = new FreeCamera("camera", new Vector3(0, 0, 0), scene);
  camera.setTarget(new Vector3(0, 0, 10));
  scene.activeCamera = camera;
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

function box(name: string, position: Vector3, parent?: Mesh): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { size: 1 }, scene);
  if (parent) mesh.parent = parent;
  mesh.position.copyFrom(position);
  mesh.computeWorldMatrix(true);
  return mesh;
}

function move(mesh: Mesh, position: Vector3): void {
  mesh.position.copyFrom(position);
  mesh.computeWorldMatrix(true);
}

function setup(view: () => Camera | null = () => scene.activeCamera) {
  const binding = { meshes: new SlotRootMap(), primaryComponentIds: new Map<number, string>() };
  const reports: Array<{ bits: number[]; maxWatchId: number; serial: number }> = [];
  const watches = new InsideFrustumWatches(binding, view, (inside, maxWatchId, serial) =>
    reports.push({ bits: [...inside], maxWatchId, serial }));
  let serial = 0;
  const watch = (watchId: number, slotId: number, componentId: string) =>
    watches.watch({ type: "watchInsideFrustum", watchId, serial: ++serial, slotId, componentId });
  /** A slot whose root is the component's own visual (one visual component). */
  const primary = (slotId: number, componentId: string, at: Vector3) => {
    const root = box(`slot-${slotId}`, at);
    binding.meshes.set(slotId, root);
    binding.primaryComponentIds.set(slotId, componentId);
    return root;
  };
  return { binding, watches, reports, watch, primary };
}

const microtask = () => Promise.resolve();

describe("InsideFrustumWatches", () => {
  it("measures nothing while no component is watched", () => {
    let cameraReads = 0;
    const { watches, reports, primary } = setup(() => { cameraReads++; return camera; });
    primary(1, "mesh", new Vector3(0, 0, 10));
    watches.flush();
    expect(reports).toEqual([]);
    expect(cameraReads).toBe(0);
  });

  it("answers a new watch without a frame, then reports only when the answer changes", async () => {
    const { watches, reports, watch, primary } = setup();
    const root = primary(3, "mesh", new Vector3(0, 0, 10));
    watch(5, 3, "mesh");
    expect(reports).toEqual([]);
    await microtask();
    expect(reports).toEqual([{ bits: [1 << 5], maxWatchId: 5, serial: 1 }]);
    watches.flush();
    expect(reports).toHaveLength(1);
    // Behind the camera.
    move(root, new Vector3(0, 0, -10));
    watches.flush();
    expect(reports.at(-1)).toEqual({ bits: [0], maxWatchId: 5, serial: 1 });
    // Straddling the right edge of the view still meets it.
    move(root, new Vector3(8.8, 0, 10));
    watches.flush();
    expect(reports.at(-1)).toEqual({ bits: [1 << 5], maxWatchId: 5, serial: 1 });
    // Wholly past the right edge.
    move(root, new Vector3(10, 0, 10));
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0]);
    // Past the far clip.
    camera.maxZ = 50;
    move(root, new Vector3(0, 0, 60));
    watches.flush();
    expect(reports).toHaveLength(4);
  });

  it("tests a Model's drawn children, not its empty root, and stops at another slot's root", async () => {
    const { binding, watches, reports, watch } = setup();
    const model = new Mesh("model-root", scene);
    model.position.set(0, 0, 10);
    model.computeWorldMatrix(true);
    const part = box("model-part", new Vector3(0, 0, 0), model);
    binding.meshes.set(1, model);
    binding.primaryComponentIds.set(1, "mesh");
    watch(0, 1, "mesh");
    await microtask();
    expect(reports.at(-1)!.bits).toEqual([1]);
    move(part, new Vector3(0, 0, -30));
    // An actor attached to the Model's bone, drawn in view, is its own slot's.
    const attached = box("attached", new Vector3(0, 0, 0), model);
    binding.meshes.set(2, attached);
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0]);
  });

  it("follows a Model part that loads after the watch", async () => {
    const { binding, watches, reports, watch } = setup();
    const model = new Mesh("model-root", scene);
    model.position.set(0, 0, 10);
    model.computeWorldMatrix(true);
    binding.meshes.set(1, model);
    binding.primaryComponentIds.set(1, "mesh");
    watch(0, 1, "mesh");
    await microtask();
    // An empty root draws nothing.
    expect(reports.at(-1)!.bits).toEqual([0]);
    box("loaded-part", new Vector3(0, 0, 0), model);
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([1]);
  });

  it("answers for the watched component of an actor that draws several", async () => {
    const { binding, watches, reports, watch } = setup();
    const origin = new Mesh("origin", scene);
    const left = box("left", new Vector3(0, 0, 10), origin);
    const right = box("right", new Vector3(0, 0, -10), origin);
    binding.meshes.set(4, origin);
    rememberPlayVisualComponents(origin, new Map([["left", left], ["right", right]]));
    watch(0, 4, "left");
    watch(1, 4, "right");
    watch(2, 4, "missing");
    await microtask();
    expect(reports).toEqual([{ bits: [0b001], maxWatchId: 2, serial: 3 }]);
    move(right, new Vector3(0, 0, 20));
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0b011]);
  });

  it("frames an orthographic camera by its extent", async () => {
    const { watches, reports, watch, primary } = setup();
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -2; camera.orthoRight = 2; camera.orthoTop = 1; camera.orthoBottom = -1;
    const root = primary(1, "mesh", new Vector3(2.4, 0, 10));
    watch(0, 1, "mesh");
    await microtask();
    expect(reports.at(-1)!.bits).toEqual([1]);
    // The same distance up is past the top of a view twice as wide as it is tall.
    move(root, new Vector3(0, 2.4, 10));
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0]);
  });

  it("reads false for a disabled visual and without a camera", async () => {
    let view: Camera | null = camera;
    const { watches, reports, watch, primary } = setup(() => view);
    const root = primary(1, "mesh", new Vector3(0, 0, 10));
    watch(0, 1, "mesh");
    await microtask();
    expect(reports.at(-1)!.bits).toEqual([1]);
    root.setEnabled(false);
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0]);
    root.setEnabled(true);
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([1]);
    view = null;
    watches.flush();
    expect(reports.at(-1)!.bits).toEqual([0]);
  });

  it("ends a slot's watches at its despawn and reports a recycled id's newer serial even when no bit changed", async () => {
    const { binding, watches, reports, watch, primary } = setup();
    primary(1, "mesh", new Vector3(0, 0, 10));
    watch(0, 1, "mesh");
    await microtask();
    expect(reports.at(-1)).toEqual({ bits: [1], maxWatchId: 0, serial: 1 });
    watches.releaseSlot(1);
    binding.meshes.delete(1);
    // The worker ends its own watches with the slot: nothing to report, and nothing measured.
    watches.flush();
    expect(reports).toHaveLength(1);
    primary(2, "other", new Vector3(0, 0, 12));
    watch(0, 2, "other");
    await microtask();
    expect(reports.at(-1)).toEqual({ bits: [1], maxWatchId: 0, serial: 2 });
    const count = reports.length;
    watches.dispose();
    watches.flush();
    expect(reports).toHaveLength(count);
  });
});
