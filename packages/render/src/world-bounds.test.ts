import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { openRenderChangeReader } from "./render-change-journal";
import { coverScaledMeshesWithSpheres } from "./scaled-sphere-bounds";
import { isInPlanes, pointBounds, setBoundsInNumbers, worldBounds } from "./world-bounds";

let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  // A Scene's first journal reader has every write of a bounding box heard.
  openRenderChangeReader(scene);
  coverScaledMeshesWithSpheres();
  setBoundsInNumbers(scene, true);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** What `mesh`'s bounding info holds once Babylon brought it up to date, without a negative zero. */
function stock(mesh: AbstractMesh): number[] {
  const { boundingBox: { minimumWorld: min, maximumWorld: max }, boundingSphere: { centerWorld: centre, radiusWorld } } = mesh.getBoundingInfo();
  return [min.x, min.y, min.z, max.x, max.y, max.z, centre.x, centre.y, centre.z, radiusWorld].map((value) => value + 0);
}
const kept = (mesh: AbstractMesh) => Array.from(worldBounds(mesh)!, (value) => value + 0);
const due = (mesh: AbstractMesh) => (mesh as unknown as { _boundingInfoIsDirty: boolean })._boundingInfoIsDirty;

/** A repeatable pseudo-random number in -1 to 1. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return state / 2 ** 31;
  };
}

describe("worldBounds", () => {
  it("gives a moved mesh the exact numbers of Babylon's update, and leaves that update due", () => {
    const next = sequence(7), parent = new TransformNode("parent", scene);
    const box = MeshBuilder.CreateBox("box", { width: 3, height: 90, depth: 0.4 }, scene), instance = box.createInstance("instance");
    const root = new Mesh("root", scene);
    root.getBoundingInfo();
    for (const mesh of [box, instance, root]) mesh.parent = parent;
    for (let step = 0; step < 500; step++) {
      const far = step % 7 ? 1 : 1e6;
      parent.scaling.set(1 + next(), 2 + next(), step % 3 ? 1 : -1.5);
      parent.rotationQuaternion = new Quaternion(next(), next(), next(), next()).normalize();
      for (const mesh of [box, instance, root]) {
        mesh.position.set(next() * 500 * far, next() * 500, next() * 500);
        mesh.scaling.set(next() * 3, next() * 3, step % 5 ? next() * 3 : 1);
        mesh.rotationQuaternion = new Quaternion(next(), next(), next(), next()).normalize();
        mesh.computeWorldMatrix(true);
        const numbers = kept(mesh);
        expect(due(mesh)).toBe(true);
        expect(numbers).toEqual(stock(mesh));
        // Brought up to date, its bounding info answers for it.
        expect(worldBounds(mesh)).toBeNull();
      }
    }
  });

  it("answers for no mesh of a Scene whose view keeps its own copies", () => {
    const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
    box.position.x = 5;
    box.computeWorldMatrix(true);
    setBoundsInNumbers(scene, false);
    expect(worldBounds(box)).toBeNull();
    expect(due(box)).toBe(true);
    setBoundsInNumbers(scene, true);
    expect(kept(box).slice(0, 3)).toEqual([4.5, -0.5, -0.5]);
  });

  it("follows local bounds rewritten or replaced while the update is due", () => {
    const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
    box.position.x = 5;
    box.computeWorldMatrix(true);
    expect(kept(box).slice(0, 6)).toEqual([4.5, -0.5, -0.5, 5.5, 0.5, 0.5]);
    (box as unknown as { _boundingInfo: BoundingInfo })._boundingInfo.reConstruct(new Vector3(-2, -2, -2), new Vector3(2, 2, 2), box.getWorldMatrix());
    expect(due(box)).toBe(true);
    expect(kept(box).slice(0, 6)).toEqual([3, -2, -2, 7, 2, 2]);
    box.setBoundingInfo(new BoundingInfo(new Vector3(0, 0, 0), new Vector3(1, 1, 1)));
    expect(kept(box).slice(0, 6)).toEqual([5, 0, 0, 6, 1, 1]);
  });

  it("leaves to the mesh what it cannot answer: no or locked bounds, a perspective matrix, endless bounds, another update", () => {
    const moved = (name: string) => {
      const mesh = MeshBuilder.CreateBox(name, { size: 1 }, scene);
      mesh.position.x = 5;
      mesh.computeWorldMatrix(true);
      return mesh;
    };
    expect(worldBounds(new Mesh("unread", scene))).toBeNull();
    const locked = moved("locked");
    locked.getBoundingInfo().isLocked = true;
    locked.position.x = 9;
    locked.computeWorldMatrix(true);
    expect(worldBounds(locked)).toBeNull();
    const perspective = moved("perspective");
    perspective.freezeWorldMatrix(Matrix.PerspectiveFovLH(1, 1, 0.1, 10));
    expect(worldBounds(perspective)).toBeNull();
    const endless = moved("endless");
    endless.setBoundingInfo(new BoundingInfo(new Vector3(-Infinity, 0, 0), new Vector3(Infinity, 1, 1)));
    expect(worldBounds(endless)).toBeNull();
    const own = moved("own");
    own._updateBoundingInfo = () => own;
    expect(worldBounds(own)).toBeNull();
  });
});

describe("pointBounds", () => {
  it("is where a moved root stands, and null once it is up to date, has geometry, or has bounds of its own", () => {
    const parent = new TransformNode("parent", scene), root = new Mesh("root", scene);
    root.parent = parent;
    parent.position.set(3, 4, 5);
    root.position.x = 2;
    const point = () => { const m = pointBounds(root); return m && [m[12], m[13], m[14]]; };
    root.computeWorldMatrix(true);
    // Before anything read its bounds, and after.
    expect(point()).toEqual([5, 4, 5]);
    expect(stock(root).slice(0, 6)).toEqual([5, 4, 5, 5, 4, 5]);
    expect(point()).toBeNull();
    parent.position.x = 10;
    root.computeWorldMatrix(true);
    expect(point()).toEqual([12, 4, 5]);
    root.setBoundingInfo(new BoundingInfo(new Vector3(-1, 0, 0), new Vector3(1, 0, 0)));
    expect(point()).toBeNull();
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.position.x = 1;
    box.computeWorldMatrix(true);
    expect(pointBounds(box)).toBeNull();
    expect(pointBounds(box.createInstance("instance"))).toBeNull();
  });
});

describe("isInPlanes", () => {
  it("answers as Babylon's isInFrustum for every strategy, moved and settled, in, out and across the planes", () => {
    const next = sequence(11);
    const planes = Frustum.GetPlanes(Matrix.LookAtLH(new Vector3(3, 2, -20), new Vector3(0, 0, 10), Vector3.Up()).multiply(Matrix.PerspectiveFovLH(0.9, 1.6, 0.5, 120)));
    const box = MeshBuilder.CreateBox("box", { width: 1, height: 30, depth: 2 }, scene), instance = box.createInstance("instance");
    const answers = { shown: 0, hidden: 0, spared: 0 };
    for (let step = 0; step < 3_000; step++) {
      const mesh = step % 2 ? box : instance;
      mesh.position.set(next() * 60, next() * 40, 40 + next() * 90);
      mesh.rotationQuaternion = new Quaternion(next(), next(), next(), next()).normalize();
      mesh.cullingStrategy = step % 4;
      mesh.computeWorldMatrix(true);
      // One in three was already brought up to date.
      if (step % 3 === 0) mesh.getBoundingInfo();
      const moved = due(mesh), shown = isInPlanes(mesh, planes);
      if (moved && due(mesh)) answers.spared++;
      expect(shown).toBe(mesh.isInFrustum(planes));
      answers[shown ? "shown" : "hidden"]++;
    }
    expect(answers.shown).toBeGreaterThan(300);
    expect(answers.hidden).toBeGreaterThan(300);
    // Its bounding info was left alone where the sphere decided.
    expect(answers.spared).toBeGreaterThan(1_000);
  });

  it("asks a mesh whose class tests itself", () => {
    const mesh = MeshBuilder.CreateBox("own", {}, scene);
    mesh.isInFrustum = () => false;
    expect(isInPlanes(mesh, Frustum.GetPlanes(Matrix.Identity()))).toBe(false);
  });
});
