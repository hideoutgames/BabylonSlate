import { afterEach, expect, it, vi } from "vitest";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { meshFileAxes, setMeshFileMatrix } from "./mesh-file-axes";
import { MeshAxesBlock } from "./mesh-frame-blocks";
import { createTestEngine } from "./test-support/test-engine";
import { MODEL_IMPORT_SCALE_NODE_NAME } from "./skeleton-preview";

const dispose: Array<() => void> = [];
afterEach(() => { while (dispose.length) dispose.pop()!(); });

/** A component turned 30 degrees about Z and scaled 2, 3, 1, with a model in it as an import places it. */
function placed() {
  const { scene, engine } = createTestEngine();
  dispose.push(() => { scene.dispose(); engine.dispose(); });
  const component = new TransformNode("component", scene), scale = new TransformNode(MODEL_IMPORT_SCALE_NODE_NAME, scene), root = new TransformNode("__root__", scene);
  component.position.set(50, 0, 20);
  component.rotation.z = Math.PI / 6;
  component.scaling.set(2, 3, 1);
  scale.parent = component;
  scale.scaling.setAll(100);
  root.parent = scale;
  root.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI);
  root.scaling.z = -1;
  const leaf = MeshBuilder.CreateBox("leaf", { size: 1 }, scene);
  leaf.parent = root;
  leaf.position.set(0.2, 0, 0);
  leaf.rotation.x = -Math.PI / 2;
  leaf.scaling.setAll(0.5);
  return { scene, component, root, leaf };
}
/** What Object Scale and Object Orientation make of the matrix a mesh draws with. */
function axes(mesh: AbstractMesh, world: Matrix): { scale: number[]; up: number[] } {
  const component = meshFileAxes(mesh).multiply(world), row = (index: number) => Vector3.TransformNormal(Vector3.FromArray([index === 0 ? 1 : 0, index === 1 ? 1 : 0, index === 2 ? 1 : 0]), component);
  return { scale: [0, 1, 2].map((index) => row(index).length()), up: row(1).normalize().asArray() };
}
function expectComponent(read: ReturnType<typeof axes>, scale: number[], up: number[]): void {
  read.scale.forEach((value, index) => expect(value).toBeCloseTo(scale[index]!, 4));
  read.up.forEach((value, index) => expect(value).toBeCloseTo(up[index]!, 4));
}
const UP = [-Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 0];

it("reads a model's component, not its file's nodes and Import Scale", () => {
  const { leaf } = placed();
  expectComponent(axes(leaf, leaf.computeWorldMatrix(true)), [2, 3, 1], UP);
});

it("reads a shape as it stands", () => {
  const { scene, component } = placed();
  const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
  box.parent = component;
  expect(meshFileAxes(box).isIdentity()).toBe(true);
  expectComponent(axes(box, box.computeWorldMatrix(true)), [2, 3, 1], UP);
});

it("reads what a batch's source and a level of detail draw by the mesh they stand for", () => {
  const { scene, component, root, leaf } = placed();
  const source = leaf.clone("source", null, true);
  const member = source.createInstance("member");
  member.parent = root;
  member.position.copyFrom(leaf.position);
  member.rotation.copyFrom(leaf.rotation);
  member.scaling.copyFrom(leaf.scaling);
  expectComponent(axes(source, member.computeWorldMatrix(true)), [2, 3, 1], UP);
  component.scaling.set(1, 1, 4);
  expectComponent(axes(source, member.computeWorldMatrix(true)), [1, 1, 4], UP);
  const far = MeshBuilder.CreateBox("far", { size: 1 }, scene);
  leaf.addLODLevel(1_000, far);
  expect(meshFileAxes(far)).toBe(meshFileAxes(leaf));
});

it.each([["X", [0, 3, 1]], ["Y", [2, 0, 1]], ["Z", [2, 3, 0]], ["every axis", [0, 0, 0]]])("reads a model that was first drawn at scale 0 along %s, on a turned actor, and once it has a size", (_axis, flat) => {
  const { component, leaf } = placed();
  component.rotation.set(0, 0.7, 0);
  component.scaling.fromArray(flat);
  axes(leaf, leaf.computeWorldMatrix(true)).scale.forEach((value, index) => expect(value).toBeCloseTo(flat[index]!, 4));
  component.scaling.set(2, 3, 1);
  expectComponent(axes(leaf, leaf.computeWorldMatrix(true)), [2, 3, 1], [0, 1, 0]);
});

it("asks a node that its file's clip starts at scale 0 again once it has a size, and a batch a member that has one", () => {
  const { root, leaf } = placed();
  const source = leaf.clone("source", null, true), members = [0, 1].map((index) => {
    const member = source.createInstance(`member${index}`);
    member.parent = root;
    member.scaling.setAll(index ? 0.5 : 0);
    member.rotation.copyFrom(leaf.rotation);
    return member;
  });
  expectComponent(axes(source, members[1]!.computeWorldMatrix(true)), [2, 3, 1], UP);
  leaf.scaling.y = 0;
  expect(meshFileAxes(leaf).isIdentity()).toBe(true);
  leaf.scaling.y = 0.5;
  expectComponent(axes(leaf, leaf.computeWorldMatrix(true)), [2, 3, 1], UP);
});

it("reads each plant of foliage, whose matrices hold the file's", () => {
  const { scene } = placed();
  const cell = MeshBuilder.CreateBox("cell", { size: 1 }, scene);
  const file = Matrix.RotationX(-Math.PI / 2).multiply(Matrix.Scaling(100, 100, -100));
  setMeshFileMatrix(cell, file);
  const plant = Matrix.Compose(new Vector3(1, 1.5, 1), Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 6), new Vector3(400, 0, 900));
  expectComponent(axes(cell, file.multiply(plant)), [1, 1.5, 1], UP);
});

it("binds the drawn mesh's own", () => {
  const { leaf } = placed();
  const setMatrix = vi.fn();
  new MeshAxesBlock("axes").bind({ setMatrix } as unknown as Effect, {} as NodeMaterial, leaf);
  expect(setMatrix.mock.calls[0]![1]).toBe(meshFileAxes(leaf));
});
