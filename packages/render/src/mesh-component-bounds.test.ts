import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createDefaultWaterDefinition, DynamicRuntimeMeshGeometry, normalizeWaterBody } from "@haptic/core";
import { applyCableFrame, createCableMesh } from "./cable-mesh";
import { applyDynamicRuntimeMeshUpdate, createDynamicRuntimeMesh, flushDynamicRuntimeMeshes } from "./dynamic-runtime-mesh";
import { meshComponentBounds } from "./mesh-component-bounds";
import { noteModelFile, setMeshFileMatrix } from "./mesh-file-axes";
import { createTestEngine } from "./test-support/test-engine";
import { createWaterMesh, setSceneWaterTime, updateSceneWater } from "./water-mesh";

const dispose: Array<() => void> = [];
afterEach(() => { vi.restoreAllMocks(); while (dispose.length) dispose.pop()!(); });
function scene() {
  const created = createTestEngine();
  dispose.push(() => { created.scene.dispose(); created.engine.dispose(); });
  return created.scene;
}
function expectBounds(mesh: AbstractMesh, center: number[], extent: number[], radius: number): void {
  const bounds = meshComponentBounds(mesh);
  bounds.center.asArray().forEach((value, axis) => expect(value, `center ${axis}`).toBeCloseTo(center[axis]!, 3));
  bounds.extent.asArray().forEach((value, axis) => expect(value, `extent ${axis}`).toBeCloseTo(extent[axis]!, 3));
  expect(bounds.radius).toBeCloseTo(radius, 3);
}

/** A file of two boxes, in metres: one 1 m large at its origin, and one of 1 by 1 by 1 turned by 45 degrees about Z, 3 m up. */
function installed(importScale = 100) {
  const host = scene(), component = new TransformNode("component", host), scale = new TransformNode("__importScale", host), root = new TransformNode("__root__", host);
  component.position.set(50, 0, 20);
  component.scaling.setAll(7);
  scale.parent = component;
  scale.scaling.setAll(importScale);
  root.parent = scale;
  const body = MeshBuilder.CreateBox("body", { size: 1 }, host), head = MeshBuilder.CreateBox("head", { size: 1 }, host);
  body.parent = head.parent = root;
  head.position.y = 3;
  head.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 4);
  noteModelFile(scale);
  return { host, scale, body, head };
}

it("holds a whole Model, by its vertices at rest, for every mesh of it", () => {
  const { host, body, head } = installed();
  // A clip has no part in it.
  head.position.y = 20;
  const top = 300 + 50 * Math.SQRT2, middle = (top - 50) / 2, half = (top + 50) / 2;
  const radius = Math.hypot(50, half, 50);
  for (const mesh of [body, head, head.createInstance("instance"), head.clone("copy", null)!]) expectBounds(mesh, [0, middle, 0], [50 * Math.SQRT2, half, 50], radius);
  const level = MeshBuilder.CreateBox("level", { size: 4 }, host);
  head.addLODLevel(100, level);
  expectBounds(level, [0, middle, 0], [50 * Math.SQRT2, half, 50], radius);
});

it("measures a Model once, and anew under another Import Scale", () => {
  const { scale, body, head } = installed();
  const read = vi.spyOn(body.geometry!, "getVerticesData");
  meshComponentBounds(body);
  const times = read.mock.calls.length;
  meshComponentBounds(head);
  meshComponentBounds(body);
  expect(read).toHaveBeenCalledTimes(times);
  scale.scaling.setAll(50);
  noteModelFile(scale);
  expect(meshComponentBounds(head).extent.z).toBeCloseTo(25, 3);
});

it("holds a shape by its own vertices, and again once they change", () => {
  const host = scene(), ball = MeshBuilder.CreateSphere("ball", { diameter: 10, updatable: true }, host);
  ball.scaling.setAll(4);
  // The box's corners stand further out than the ball does.
  expectBounds(ball, [0, 0, 0], [5, 5, 5], 5);
  const read = vi.spyOn(ball.geometry!, "getVerticesData");
  meshComponentBounds(ball);
  expect(read).not.toHaveBeenCalled();
  ball.updateVerticesData("position", ball.getVerticesData("position")!.map((value, index) => index % 3 === 1 ? value * 3 + 15 : value), true);
  expectBounds(ball, [0, 15, 0], [5, 15, 5], 15);
  expectBounds(new TransformNode("nothing", host) as unknown as AbstractMesh, [0, 0, 0], [0, 0, 0], 0);
});

/** What `mesh` holds now: the box of its vertices, and the farthest of them from its middle. */
function expectOwnVertices(mesh: Mesh): void {
  const positions = mesh.getVerticesData("position")!, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  positions.forEach((value, index) => { const axis = index % 3; min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
  const center = min.map((value, axis) => (value + max[axis]!) / 2);
  let furthest = 0;
  for (let at = 0; at < positions.length; at += 3) furthest = Math.max(furthest, Math.hypot(...center.map((value, axis) => positions[at + axis]! - value)));
  expectBounds(mesh, center, min.map((value, axis) => (max[axis]! - value) / 2), furthest);
}

it("follows a cable as it swings, and measures it again only when it does", () => {
  const host = scene(), cable = createCableMesh(host, "cable", { numSegments: 2, numSides: 4, cableWidth: 2 }, 7);
  const swing = (x: number, y: number, frame: number) => {
    applyCableFrame(host, new Float32Array([7, 3, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, x / 2, y / 2, 0, x, y, 0]), frame);
    host.onBeforeRenderObservable.notifyObservers(host);
  };
  swing(0, -300, 1);
  expect(meshComponentBounds(cable).center.y).toBeCloseTo(-150, 0);
  expectOwnVertices(cable);
  swing(300, 0, 2);
  expect(meshComponentBounds(cable).center.x).toBeCloseTo(150, 0);
  expect(meshComponentBounds(cable).center.y).toBeCloseTo(0, 0);
  expectOwnVertices(cable);
  const read = vi.spyOn(cable.geometry!, "getVerticesData");
  for (let frame = 3; frame < 6; frame++) { host.onBeforeRenderObservable.notifyObservers(host); void meshComponentBounds(cable).radius; }
  expect(read).not.toHaveBeenCalled();
});

it("follows a mesh that a script changes, also where its box stays and only a vertex inside it moves", () => {
  const host = scene(), data = new DynamicRuntimeMeshGeometry();
  data.setGeometry([-10, 0, 0, 10, 0, 0, 0, 10, 0, 0, 5, 0], [0, 1, 2, 0, 1, 3]);
  const mesh = createDynamicRuntimeMesh(host, "mesh", { meshId: 1, update: data.takeUpdate() });
  const change = (edit: () => void) => { edit(); applyDynamicRuntimeMeshUpdate(host, 1, data.takeUpdate()); flushDynamicRuntimeMeshes(host); };
  expectBounds(mesh, [0, 5, 0], [10, 5, 0], Math.hypot(10, 5));
  change(() => data.updateVertices(1, [30, 0, 0]));
  expectBounds(mesh, [10, 5, 0], [20, 5, 0], Math.hypot(20, 5));
  // The apex goes to a corner of the box: the box is what it was, the farthest vertex another.
  change(() => data.setGeometry([-10, 5, 0, 30, 5, 0, 10, 10, 0, 10, 0, 0], [0, 1, 2, 0, 1, 3]));
  expectBounds(mesh, [10, 5, 0], [20, 5, 0], 20);
  change(() => data.updateVertices(3, [-10, 0, 0]));
  expectBounds(mesh, [10, 5, 0], [20, 5, 0], Math.hypot(20, 5));
  const read = vi.spyOn(mesh.geometry!, "getVerticesData");
  flushDynamicRuntimeMeshes(host);
  void meshComponentBounds(mesh).radius;
  expect(read).not.toHaveBeenCalled();
});

it("follows water whose waves the CPU moves", () => {
  const host = scene();
  new FreeCamera("camera", new Vector3(0, 400, -2000), host);
  const water = { ...createDefaultWaterDefinition(), steepness: 0.8 };
  const lake = createWaterMesh(host, "lake", normalizeWaterBody({ width: 3000, length: 3000, waveScale: 1 }), water, new StandardMaterial("no waves of its own", host));
  const told = [1, 2.5].map((time) => {
    setSceneWaterTime(host, time);
    updateSceneWater(host);
    expectOwnVertices(lake);
    return meshComponentBounds(lake).extent.y;
  });
  expect(told[0]).toBeGreaterThan(1);
  expect(told[1]).not.toBe(told[0]);
});

it("holds a plant of foliage with all the meshes of its Model", () => {
  const { host, body, head } = installed();
  const cell = MeshBuilder.CreateBox("cell", { size: 1 }, host), at = (y: number) => body.computeWorldMatrix(true).clone().setTranslationFromFloats(0, y, 0);
  setMeshFileMatrix(cell, at(0), [{ geometry: body.geometry!, file: at(0) }, { geometry: head.geometry!, file: at(1400) }]);
  expectBounds(cell, [0, 700, 0], [350, 1050, 350], Math.hypot(350, 1050, 350));
});
