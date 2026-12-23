import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.scene.dispose();
    handle.engine.dispose();
  }
});

function icon(scene: Scene, mode: number = Mesh.BILLBOARDMODE_ALL) {
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  scene.activeCamera = camera;
  const parent = new TransformNode("parent", scene);
  const mesh = MeshBuilder.CreatePlane("icon", { size: 1 }, scene);
  mesh.parent = parent;
  mesh.position.set(1, 2, 3);
  mesh.billboardMode = mode;
  let updates = 0;
  mesh.onAfterWorldMatrixUpdateObservable.add(() => { updates++; });
  return { camera, parent, mesh, updates: () => { const count = updates; updates = 0; return count; } };
}

function open(): Scene {
  const handle = createTestEngine();
  handles.push(handle);
  return handle.scene;
}

it("computes a billboard's world matrix once while neither it nor the camera's turn changes", () => {
  const scene = open();
  const { camera, updates } = icon(scene);
  scene.render();
  expect(updates()).toBeGreaterThan(0);
  for (let frame = 0; frame < 3; frame++) scene.render();
  // Facing the camera is its turn alone: a camera that slides leaves the billboard as it is.
  camera.position.x += 5;
  scene.render();
  expect(updates()).toBe(0);
  camera.rotation.y = 0.4;
  scene.render();
  expect(updates()).toBeGreaterThan(0);
});

it("gives a billboard the world matrix Babylon computes for it after every change it follows", () => {
  const scene = open();
  const { camera, parent, mesh } = icon(scene);
  const child = new TransformNode("child", scene);
  child.parent = mesh;
  child.position.x = 2;
  const other = new FreeCamera("other", new Vector3(4, 4, 4), scene);
  other.setTarget(Vector3.Zero());
  scene.render();
  const changes: Record<string, () => void> = {
    "the camera turns": () => { camera.rotation.set(0.3, 0.8, 0); },
    "it moves": () => { mesh.position.y = -4; },
    "it scales": () => { mesh.scaling.set(2, 1, 1); },
    "it turns": () => { mesh.rotation.z = 0.5; },
    "its parent moves": () => { parent.position.x = 7; },
    "its parent scales": () => { parent.scaling.set(1, 3, 1); },
    "another camera draws": () => { scene.activeCamera = other; },
    "the first camera draws again": () => { scene.activeCamera = camera; },
    "its pivot moves": () => { mesh.setPivotPoint(new Vector3(1, 0, 0)); },
    "it faces the camera around one axis": () => { mesh.billboardMode = Mesh.BILLBOARDMODE_Y; },
    "it stops facing the camera": () => { mesh.billboardMode = Mesh.BILLBOARDMODE_NONE; },
  };
  for (const [change, apply] of Object.entries(changes)) {
    apply();
    scene.incrementRenderId();
    const kept = [mesh, child].map((node) => [...node.getWorldMatrix().asArray()]);
    const computed = [mesh, child].map((node) => [...node.computeWorldMatrix(true).asArray()]);
    expect(kept, change).toEqual(computed);
  }
});

it("recomputes a billboard that faces the camera's position when the camera slides", () => {
  const scene = open();
  const { camera, mesh } = icon(scene, Mesh.BILLBOARDMODE_ALL | TransformNode.BILLBOARDMODE_USE_POSITION);
  scene.render();
  const before = [...mesh.getWorldMatrix().asArray()];
  camera.position.x += 5;
  scene.render();
  expect([...mesh.getWorldMatrix().asArray()]).not.toEqual(before);
});

it("answers for a billboard that carries the camera it faces", () => {
  const scene = open();
  const { camera, parent, mesh } = icon(scene);
  camera.parent = mesh;
  for (let frame = 0; frame < 3; frame++) {
    parent.position.x += 1;
    scene.render();
    expect(mesh.getAbsolutePosition().x).toBeCloseTo(1 + parent.position.x);
  }
});
