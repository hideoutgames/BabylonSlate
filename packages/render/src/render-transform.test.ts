import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createActor, createDefaultScene, renderTransformOf, type SerializedActor } from "@haptic/core";
import { EditorSceneSync } from "./editor-scene-sync";
import { applyRenderTransformsCommand, forgetPlayRenderTransforms, syncPlayRenderTransforms } from "./play-render-transforms";
import { renderLayoutWorldBounds, renderLayoutWorldMatrix, setNodeRenderTransform, syncSceneRenderTransforms } from "./render-transform";
import type { SnapshotSceneBinding } from "./snapshot-binding";

const at = (matrix: Matrix, x: number, y: number) => {
  const point = Vector3.TransformCoordinates(new Vector3(x, y, 0), matrix);
  return [Number(point.x.toFixed(6)) + 0, Number(point.y.toFixed(6)) + 0];
};
const roll = (degrees: number) => Quaternion.RotationAxis(Vector3.Forward(), degrees * Math.PI / 180);
const rollZ = (degrees: number): [number, number, number, number] => {
  const q = roll(degrees);
  return [q.x, q.y, q.z, q.w];
};

describe("render transforms on Babylon nodes", () => {
  let engine: NullEngine;
  let scene: Scene;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it("turns the drawn quad about its centre in layer units on a non-uniformly scaled visual, keeping the laid-out pose", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.position.set(3, 1, 0);
    quad.scaling.set(4, 2, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ rotation: 90 }) });
    const world = quad.computeWorldMatrix(true);
    // The right edge's middle (5, 1) turns rigidly to (3, 3); the top-right corner (5, 2) to (2, 3).
    expect(at(world, 0.5, 0)).toEqual([3, 3]);
    expect(at(world, 0.5, 0.5)).toEqual([2, 3]);
    expect(at(renderLayoutWorldMatrix(quad), 0.5, 0)).toEqual([5, 1]);
    // Culling reads the drawn bounds; layout reads the laid-out ones.
    const box = quad.getBoundingInfo().boundingBox;
    expect([box.minimumWorld.x, box.maximumWorld.x, box.minimumWorld.y, box.maximumWorld.y].map((v) => Number(v.toFixed(6)))).toEqual([2, 4, -1, 3]);
    const laidOut = renderLayoutWorldBounds(quad);
    expect([laidOut.minX, laidOut.maxX, laidOut.minY, laidOut.maxY].map((v) => Number(v.toFixed(6)))).toEqual([1, 5, 0, 2]);
  });

  it("translates in layer units, follows a scale change on the next frame and clears back to the pose", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.scaling.set(2, 2, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ translation: [1, 0], scale: [2, 1], pivot: [0, 0] }) });
    // Pivot at the top-left (-1, 1): the bottom-right corner (1, -1) scales to (3, -1), then moves 1 right.
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([4, -1]);
    quad.scaling.set(4, 4, 1);
    syncSceneRenderTransforms(scene);
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([7, -2]);
    setNodeRenderTransform(quad, null);
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([2, -2]);
  });

  it("turns counter-clockwise on screen and pivots on the drawn top-left under a mirroring negative scale", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.scaling.set(-2, 1, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ rotation: 90 }) });
    // The drawn left edge's middle (-1, 0) turns counter-clockwise to (0, -1).
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([0, -1]);
    // Pivot 0, 0 is the drawn top-left (-1, 0.5): doubling about it sends the drawn bottom-right (1, -0.5) to (3, -1.5).
    setNodeRenderTransform(quad, { actor: renderTransformOf({ scale: [2, 2], pivot: [0, 0] }) });
    expect(at(quad.computeWorldMatrix(true), -0.5, -0.5)).toEqual([3, -1.5]);
  });

  it("draws a flat child root as a Babylon child of its parent would (Play matches the editor)", () => {
    const parentTransform = renderTransformOf({ rotation: 20, scale: [1.2, 1.2], shear: [10, 0], translation: [0.5, -0.25] });
    const childTransform = renderTransformOf({ rotation: -45 });
    // Editor: the child actor is a Babylon child of its parent.
    const parent = MeshBuilder.CreatePlane("parent", { size: 1 }, scene);
    parent.position.set(1, 2, 0);
    parent.rotationQuaternion = roll(30);
    parent.scaling.set(3, 2, 1);
    const child = MeshBuilder.CreatePlane("child", { size: 1 }, scene);
    child.parent = parent;
    child.position.set(0.25, 0.1, 0);
    child.scaling.set(0.2, 0.3, 1);
    setNodeRenderTransform(parent, { actor: parentTransform });
    setNodeRenderTransform(child, { actor: childTransform });
    // Play: both roots are flat, posed at their laid-out world poses, and the child follows its parent's slot.
    const flatParent = MeshBuilder.CreatePlane("flat-parent", { size: 1 }, scene);
    flatParent.position.copyFrom(parent.position);
    flatParent.rotationQuaternion = parent.rotationQuaternion.clone();
    flatParent.scaling.copyFrom(parent.scaling);
    const flatChild = MeshBuilder.CreatePlane("flat-child", { size: 1 }, scene);
    const childLayout = renderLayoutWorldMatrix(child);
    const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3();
    childLayout.decompose(scale, rotation, position);
    flatChild.position.copyFrom(position);
    flatChild.rotationQuaternion = rotation;
    flatChild.scaling.copyFrom(scale);
    setNodeRenderTransform(flatParent, { actor: parentTransform });
    setNodeRenderTransform(flatChild, { actor: childTransform, inherit: flatParent });
    syncSceneRenderTransforms(scene);
    const same = (actual: number[], expected: number[]) => expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25], [0, -0.5]] as const) {
      same(at(flatParent.computeWorldMatrix(true), x, y), at(parent.computeWorldMatrix(true), x, y));
      same(at(flatChild.computeWorldMatrix(true), x, y), at(child.computeWorldMatrix(true), x, y));
    }
    // The child draws moved by its parent's transform, not at its laid-out pose.
    expect(at(child.computeWorldMatrix(true), 0, 0)).not.toEqual(at(renderLayoutWorldMatrix(child), 0, 0));
  });

  it("composes a component transform under an existing pose pivot and puts the pose back when cleared", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.setPreTransformMatrix(Matrix.Translation(2, 0, 0));
    setNodeRenderTransform(quad, { component: renderTransformOf({ scale: [2, 2] }) });
    // The visual sits at (2, 0); it doubles about its own centre there.
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([3, 0]);
    expect(at(renderLayoutWorldMatrix(quad), 0.5, 0)).toEqual([2.5, 0]);
    setNodeRenderTransform(quad, null);
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([2.5, 0]);
  });

  it("keeps the Play slot's transforms across a rebuilt root and drops them on despawn", () => {
    const meshes = new Map<number, ReturnType<typeof MeshBuilder.CreatePlane>>();
    const binding = { meshes } as unknown as SnapshotSceneBinding;
    meshes.set(1, MeshBuilder.CreatePlane("actor-1", { size: 1 }, scene));
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 1, actor: renderTransformOf({ translation: [2, 0] }) });
    expect(at(meshes.get(1)!.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
    const rebuilt = MeshBuilder.CreatePlane("actor-1", { size: 1 }, scene);
    meshes.get(1)!.dispose();
    meshes.set(1, rebuilt);
    syncPlayRenderTransforms(binding);
    expect(at(rebuilt.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
    forgetPlayRenderTransforms(binding, 1);
    expect(at(rebuilt.computeWorldMatrix(true), 0, 0)).toEqual([0, 0]);
  });
});

describe("editor render transforms", () => {
  let engine: NullEngine;
  let scene: Scene;
  let sync: EditorSceneSync;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    sync = new EditorSceneSync(scene);
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  const actor = (id: string, extra: Partial<SerializedActor>): SerializedActor =>
    ({ ...createActor(id, id, { classId: "SceneLayerActor", ...extra }), ...extra });

  it("carries an actor's transform to its component visuals and child actors, and a component's to its own visual only", () => {
    const button = actor("button", {
      transform: { position: [2, 0, 0], rotation: rollZ(0), scale: [2, 1, 1] },
      renderTransform: renderTransformOf({ translation: [0, 1] }),
      components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }],
    });
    const label = actor("label", {
      parentId: "button",
      transform: { position: [0, 0, 0], rotation: rollZ(0), scale: [0.5, 1, 1] },
      components: [{ id: "material", classId: "2DMaterialComponent", properties: { renderTransform: renderTransformOf({ scale: [2, 2] }) } }],
    });
    sync.apply({ ...createDefaultScene("2d"), actors: [button, label] });
    const panel = sync.visualMeshesForActor("button")[0]!;
    const material = sync.visualMeshesForActor("label")[0]!;
    // The panel draws 1 unit up; its laid-out quad stays at (2, 0).
    expect(at(panel.computeWorldMatrix(true), 0, 0)).toEqual([2, 1]);
    expect(at(renderLayoutWorldMatrix(panel), 0, 0)).toEqual([2, 0]);
    // The slotted child (0.5 wide, centred on the panel) follows the parent's move and doubles about its own centre.
    expect(at(renderLayoutWorldMatrix(material), 0.5, 0)).toEqual([2.25, 0]);
    expect(at(material.computeWorldMatrix(true), 0.5, 0)).toEqual([2.5, 1]);
    // Cleared: back to the laid-out pose.
    sync.apply({ ...createDefaultScene("2d"), actors: [{ ...button, renderTransform: undefined }, label] });
    expect(at(sync.visualMeshesForActor("button")[0]!.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
  });
});
