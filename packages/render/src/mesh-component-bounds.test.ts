import { afterEach, expect, it, vi } from "vitest";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { meshComponentBounds } from "./mesh-component-bounds";
import { noteModelFile, setMeshFileMatrix } from "./mesh-file-axes";
import { createTestEngine } from "./test-support/test-engine";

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

it("holds a plant of foliage with all the meshes of its Model", () => {
  const { host, body, head } = installed();
  const cell = MeshBuilder.CreateBox("cell", { size: 1 }, host), at = (y: number) => body.computeWorldMatrix(true).clone().setTranslationFromFloats(0, y, 0);
  setMeshFileMatrix(cell, at(0), [{ geometry: body.geometry!, file: at(0) }, { geometry: head.geometry!, file: at(1400) }]);
  expectBounds(cell, [0, 700, 0], [350, 1050, 350], Math.hypot(350, 1050, 350));
});
