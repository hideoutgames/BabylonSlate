import { afterEach, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PerformanceConfigurator } from "@babylonjs/core/Engines/performanceConfigurator";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { markEditorHelperMesh } from "./helper-mesh";
import { PIXEL_ART_OBJECT_FLOATS, PixelArtObjects } from "./pixel-art-objects";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  PerformanceConfigurator.SetMatrixPrecision(false);
});

function fixture() {
  const engine = new NullEngine();
  // As every Haptic Engine: 64-bit matrices.
  PerformanceConfigurator.SetMatrixPrecision(true);
  engines.push(engine);
  const scene = new Scene(engine), camera = new FreeCamera("camera", new Vector3(0, 0, -500), scene);
  const objects = new PixelArtObjects(scene);
  /** One drawn frame: every world matrix is computed, then the rows are read. */
  const frame = () => {
    camera.computeWorldMatrix();
    camera.getViewMatrix(true);
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    objects.update(camera);
    const rows = Array.from({ length: objects.count }, (_, at) => Array.from(objects.rows.subarray(at * PIXEL_ART_OBJECT_FLOATS, (at + 1) * PIXEL_ART_OBJECT_FLOATS)));
    return rows.map((row) => {
      const place = (at: number) => [row[at]! + objects.base.x, row[at + 1]! + objects.base.y, row[at + 2]! + objects.base.z];
      return { half: [row.slice(0, 3), row.slice(4, 7), row.slice(8, 11)], middle: [row[3]! + objects.base.x, row[7]! + objects.base.y, row[11]! + objects.base.z],
        point: place(12), moves: row[15] === 1, last: place(16) };
    });
  };
  return { scene, camera, objects, frame };
}
const box = (scene: Scene, name: string, x: number, parent?: TransformNode | AbstractMesh) => {
  const mesh = MeshBuilder.CreateBox(name, { width: 20, height: 40, depth: 60 }, scene);
  mesh.position.x = x;
  if (parent) mesh.parent = parent;
  return mesh;
};

it("gives a still object its box and its own middle, and writes nothing for it in later frames", () => {
  const { scene, objects, frame } = fixture();
  box(scene, "post", 100);
  expect(frame()).toEqual([{ half: [[10, 0, 0], [0, 20, 0], [0, 0, 30]], middle: [100, 0, 0], point: [100, 0, 0], moves: false, last: [100, 0, 0] }]);
  expect(objects.takeWritten()).toEqual([0, 1]);
  frame();
  frame();
  expect(objects.takeWritten()).toEqual([0, 0]);
});

it("moves everything a moving node carries with that node's own point, and says where it was, until it stands", () => {
  const { scene, frame } = fixture();
  const root = new TransformNode("character", scene), body = box(scene, "body", 0, root), hand = box(scene, "hand", 30, body);
  frame();
  // One move places it: a spawned actor is posed once.
  root.position.x = 5;
  expect(frame().map((row) => row.moves)).toEqual([false, false]);
  root.position.x = 8;
  hand.position.y = 4;
  for (const row of frame()) expect(row).toMatchObject({ moves: true, point: [8, 0, 0], last: [5, 0, 0] });
  // The first frame it stands in, it was where it is.
  for (const row of frame()) expect(row).toMatchObject({ moves: true, point: [8, 0, 0], last: [8, 0, 0] });
});

it("lets a part that moves by itself in a still actor go with its own point", () => {
  const { scene, frame } = fixture();
  const actor = new TransformNode("door frame", scene);
  box(scene, "frame", 0, actor);
  const door = box(scene, "door", 50, actor);
  frame();
  for (const z of [3, 6]) { door.position.z = z; frame(); }
  door.position.z = 9;
  expect(frame()).toMatchObject([{ moves: false, point: [0, 0, 0] }, { moves: true, point: [50, 0, 9], last: [50, 0, 6] }]);
});

it("holds no row for what draws nothing: hidden, disabled, helpers, and meshes that are gone", () => {
  const { scene, objects, frame } = fixture();
  const [first, second, third] = [box(scene, "first", 0), box(scene, "second", 100), box(scene, "third", 200)];
  const helper = box(scene, "gizmo", 300);
  markEditorHelperMesh(helper);
  const middles = () => frame().map((row) => row.middle[0]).sort((a, b) => a! - b!);
  expect(middles()).toEqual([0, 100, 200]);
  first.isVisible = false;
  second.setEnabled(false);
  expect(middles()).toEqual([200]);
  first.isVisible = true;
  second.setEnabled(true);
  expect(middles()).toEqual([0, 100, 200]);
  second.dispose();
  expect(middles()).toEqual([0, 200]);
  third.position.x = 250;
  expect(middles()).toEqual([0, 250]);
  objects.dispose();
});

it("keeps the rows exact far from the world's origin", () => {
  const { scene, camera, frame } = fixture();
  camera.position.set(9_000_000, 0, 0);
  const far = box(scene, "far", 9_000_100.25);
  frame();
  for (const x of [9_000_100.5, 9_000_100.75]) { far.position.x = x; frame(); }
  far.position.x = 9_000_101;
  expect(frame()).toMatchObject([{ point: [9_000_101, 0, 0], last: [9_000_100.75, 0, 0] }]);
});

it("follows a skinned character that appears later and walks, by its root", () => {
  const { scene, frame } = fixture();
  const root = new TransformNode("character", scene), body = box(scene, "body", 0, root);
  body.skeleton = new Skeleton("bones", "bones", scene);
  root.setEnabled(false);
  frame();
  expect(frame()).toEqual([]);
  root.setEnabled(true);
  for (const x of [10, 12, 14]) { root.position.x = x; frame(); }
  root.position.x = 16;
  expect(frame()).toMatchObject([{ moves: true, point: [16, 0, 0], last: [14, 0, 0] }]);
});
