import { afterEach, expect, it } from "vitest";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { meshFileAxes, meshFileMatrix, noteModelFile, setMeshFileMatrix } from "./mesh-file-axes";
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
  noteModelFile(scale);
  return { scene, component, scale, root, leaf };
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

it("counts a node that its file starts at scale 0 as it is once it has grown", () => {
  const { scale, leaf } = placed();
  const grown = leaf.clone("grown", leaf.parent, true);
  grown.makeGeometryUnique();
  grown.scaling.y = 0;
  noteModelFile(scale);
  // The file says a width and depth of a half for it, and a clip grows it to its full height.
  grown.scaling.y = 1;
  expectComponent(axes(grown, grown.computeWorldMatrix(true)), [2, 3, 1], UP);
});

it("reads every copy of a model's mesh as the mesh, wherever the copy stands and whatever its nodes do meanwhile", () => {
  const { scene, root, leaf } = placed(), rest = meshFileMatrix(leaf).clone();
  // As a clip that poses the model before its first draw.
  root.position.y = 2;
  leaf.rotation.x = 1;
  const beyond = leaf.clone("portalCopy", null, true, false);
  beyond.parent = null;
  const pooled = leaf.clone("source", null, true, false), member = pooled.createInstance("member");
  const far = MeshBuilder.CreateBox("far", { size: 1 }, scene);
  leaf.addLODLevel(1_000, far);
  for (const copy of [leaf, beyond, pooled, member, pooled.createInstance("portalCopy"), far, leaf.clone("again", null, true, false)]) {
    expect(meshFileMatrix(copy).equalsWithEpsilon(rest, 1e-9), copy.name).toBe(true);
    expect(meshFileAxes(copy).multiply(rest).equalsWithEpsilon(Matrix.Identity(), 1e-6), copy.name).toBe(true);
  }
});

it("reads the first of a file's meshes for all that share its vertices, and its Import Scale as it is now", () => {
  const { scale, root, leaf } = placed(), second = leaf.clone("second", root, true);
  second.position.x = 5;
  noteModelFile(scale);
  expect(meshFileMatrix(second)).toBe(meshFileMatrix(leaf));
  const before = meshFileMatrix(leaf).getTranslation().x;
  scale.scaling.setAll(1);
  noteModelFile(scale);
  expect(meshFileMatrix(leaf).getTranslation().x).toBeCloseTo(before / 100, 6);
});

it("reads each plant of foliage, whose matrices hold the file's", () => {
  const { scene } = placed();
  const cell = MeshBuilder.CreateBox("cell", { size: 1 }, scene);
  const file = Matrix.RotationX(-Math.PI / 2).multiply(Matrix.Scaling(100, 100, -100));
  setMeshFileMatrix(cell, file);
  const plant = Matrix.Compose(new Vector3(1, 1.5, 1), Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 6), new Vector3(400, 0, 900));
  expectComponent(axes(cell, file.multiply(plant)), [1, 1.5, 1], UP);
});

it("puts a model's own vertices in its component's space, and a shape's are there", () => {
  const { scene, component, leaf } = placed(), corner = new Vector3(0.5, 0.5, 0.5);
  const local = Vector3.TransformCoordinates(corner, meshFileMatrix(leaf));
  // Half the corner, (0.25, 0.25, 0.25), turned by -90 degrees about X: (0.25, 0.25, -0.25). Then 0.2 to the side, mirrored
  // in Z and turned half about up: (-0.45, 0.25, -0.25), by an Import Scale of 100.
  expect(local.asArray().map((value) => Math.round(value * 1e4) / 1e4)).toEqual([-45, 25, -25]);
  const world = Vector3.TransformCoordinates(local, component.computeWorldMatrix(true));
  expect(Vector3.Distance(world, Vector3.TransformCoordinates(corner, leaf.computeWorldMatrix(true)))).toBeLessThan(1e-3);
  expect(meshFileMatrix(MeshBuilder.CreateBox("box", { size: 1 }, scene)).isIdentity()).toBe(true);
});
