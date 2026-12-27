import { afterEach, describe, expect, it } from "vitest";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createActor, createDefaultScene } from "@haptic/core";
import { markEditorHelperMesh } from "./helper-mesh";
import { markWaterSurfaceMesh } from "./water-mesh-surface";
import {
  calculateSurfaceRestTransforms,
  traceSurfacePlacement,
} from "./editor-surface-placement";

const engines: NullEngine[] = [];
afterEach(() => {
  while (engines.length > 0) engines.pop()?.dispose();
});

function sceneWithGround(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  // Top face at y = 0.
  const ground = MeshBuilder.CreateBox("ground", { width: 20, height: 1, depth: 20 }, scene);
  ground.position.y = -0.5;
  ground.computeWorldMatrix(true);
  return scene;
}

const down = new Vector3(0, -1, 0);

describe("traceSurfacePlacement", () => {
  it("lands on the first surface in range with a normal facing the trace", () => {
    const scene = sceneWithGround();
    const placed = traceSurfacePlacement(scene, new Vector3(1, 5, 2), down, 25);
    expect(placed.position.map((v) => +v.toFixed(5))).toEqual([1, 0, 2]);
    expect(placed.normal?.map((v) => +v.toFixed(5))).toEqual([0, 1, 0]);
  });

  it("ends at the max distance with no normal when neither a surface nor the grid is in range", () => {
    const scene = sceneWithGround();
    const placed = traceSurfacePlacement(scene, new Vector3(0, 5, 0), down, 3);
    expect(placed.position.map((v) => +v.toFixed(5))).toEqual([0, 2, 0]);
    expect(placed.normal).toBeNull();
    const sky = traceSurfacePlacement(scene, new Vector3(0, 5, 0), new Vector3(0, 0.6, 0.8), 10);
    expect(sky.position.map((v) => +v.toFixed(5))).toEqual([0, 11, 8]);
    expect(sky.normal).toBeNull();
    const level = traceSurfacePlacement(scene, new Vector3(0, 0, 50), new Vector3(0, 0, 1), 10);
    expect(level.position).toEqual([0, 0, 60]);
    expect(level.normal).toBeNull();
  });

  it("stands on the grid where nothing else is under the pointer, seen from above or below", () => {
    const scene = sceneWithGround();
    // Past the ground's edge.
    const above = traceSurfacePlacement(scene, new Vector3(0, 6, 20), new Vector3(0, -0.6, 0.8), 25);
    expect(above.position[1]).toBe(0);
    expect(above.position.map((v) => +v.toFixed(5))).toEqual([0, 0, 28]);
    expect(above.normal).toEqual([0, 1, 0]);
    const below = traceSurfacePlacement(scene, new Vector3(0, -6, 20), new Vector3(0, 0.6, 0.8), 25);
    expect(below.position.map((v) => +v.toFixed(5))).toEqual([0, 0, 28]);
    expect(below.normal).toEqual([0, 1, 0]);
  });

  it("puts an actor exactly on the origin when the view looks at it", () => {
    const scene = new Scene(new NullEngine());
    engines.push(scene.getEngine() as NullEngine);
    for (const eye of [new Vector3(0, 384, -921), new Vector3(300, 700, -1100), new Vector3(-17.3, 41.9, 88.1)]) {
      expect(traceSurfacePlacement(scene, eye, eye.negate(), 2500).position).toEqual([0, 0, 0]);
    }
  });

  it("lands on a surface below the grid rather than on the grid above it", () => {
    const scene = sceneWithGround();
    const cellar = MeshBuilder.CreateBox("cellar", { width: 4, height: 1, depth: 4 }, scene);
    cellar.position.set(30, -3.5, 0);
    cellar.computeWorldMatrix(true);
    const placed = traceSurfacePlacement(scene, new Vector3(30, 5, 0), down, 25);
    expect(placed.position.map((v) => +v.toFixed(5))).toEqual([30, -3, 0]);
  });

  it("hits a wall and faces its normal back toward the trace", () => {
    const scene = sceneWithGround();
    const wall = MeshBuilder.CreateBox("wall", { width: 1, height: 4, depth: 4 }, scene);
    wall.position.set(5.5, 2, 0);
    wall.computeWorldMatrix(true);
    const placed = traceSurfacePlacement(scene, new Vector3(0, 1, 0), new Vector3(1, 0, 0), 25);
    expect(placed.position.map((v) => +v.toFixed(5))).toEqual([5, 1, 0]);
    expect(placed.normal?.map((v) => +v.toFixed(5))).toEqual([-1, 0, 0]);
  });

  it("passes through editor helpers, hidden meshes and lines", () => {
    const scene = sceneWithGround();
    const helper = MeshBuilder.CreateBox("icon", { size: 1 }, scene);
    helper.position.y = 2;
    helper.computeWorldMatrix(true);
    markEditorHelperMesh(helper);
    const hidden = MeshBuilder.CreateBox("hidden", { size: 1 }, scene);
    hidden.position.y = 3;
    hidden.computeWorldMatrix(true);
    hidden.isVisible = false;
    MeshBuilder.CreateLines("line", { points: [new Vector3(-1, 1, 0), new Vector3(1, 1, 0)] }, scene);
    const placed = traceSurfacePlacement(scene, new Vector3(0, 5, 0), down, 25);
    expect(placed.position[1]).toBeCloseTo(0, 5);
  });
});

describe("calculateSurfaceRestTransforms", () => {
  function restOne(mesh: AbstractMesh, point: [number, number, number], normal: [number, number, number]) {
    const sceneData = { ...createDefaultScene(), actors: [createActor("a", "A")] };
    sceneData.actors[0]!.transform.position = [mesh.position.x, mesh.position.y, mesh.position.z];
    return calculateSurfaceRestTransforms({
      sceneData,
      rests: [{ actorId: "a", point, normal }],
      meshForActor: (id) => (id === "a" ? mesh : null),
    });
  }

  it("lifts a centred box so its bottom rests on the floor", () => {
    const scene = sceneWithGround();
    const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
    const [change] = restOne(box, [0, 0, 0], [0, 1, 0]);
    expect(change!.position.map((v) => +v.toFixed(5))).toEqual([0, 0.5, 0]);
  });

  it("stands a box dropped on the bare grid on it", () => {
    const scene = sceneWithGround();
    const placed = traceSurfacePlacement(scene, new Vector3(40, 6, 0), down, 25);
    const box = MeshBuilder.CreateBox("box", { size: 2 }, scene);
    box.position.set(...placed.position);
    expect(restOne(box, placed.position, placed.normal!)[0]!.position.map((v) => +v.toFixed(5))).toEqual([40, 1, 0]);
  });

  it("pushes a box out of a wall along the wall's normal", () => {
    const scene = sceneWithGround();
    const box = MeshBuilder.CreateBox("box", { size: 2 }, scene);
    box.position.set(5, 1, 0);
    const [change] = restOne(box, [5, 1, 0], [-1, 0, 0]);
    expect(change!.position.map((v) => +v.toFixed(5))).toEqual([4, 1, 0]);
  });

  it("leaves geometry that already sits on the surface, and lowers geometry floating above it", () => {
    const scene = sceneWithGround();
    const feet = MeshBuilder.CreateBox("feet", { size: 1 }, scene);
    feet.bakeTransformIntoVertices(feet.getWorldMatrix().clone().setTranslationFromFloats(0, 0.5, 0));
    expect(restOne(feet, [0, 0, 0], [0, 1, 0])).toEqual([]);
    const floating = MeshBuilder.CreateBox("floating", { size: 1 }, scene);
    floating.bakeTransformIntoVertices(floating.getWorldMatrix().clone().setTranslationFromFloats(0, 2.5, 0));
    const [change] = restOne(floating, [0, 0, 0], [0, 1, 0]);
    expect(change!.position.map((v) => +v.toFixed(5))).toEqual([0, -2, 0]);
  });

  it("leaves actors without visible geometry where the trace put them", () => {
    const scene = sceneWithGround();
    const empty = MeshBuilder.CreateBox("empty", { size: 1 }, scene);
    empty.metadata = { editorPickProxy: true };
    expect(restOne(empty, [0, 0, 0], [0, 1, 0])).toEqual([]);
  });

  it("keeps a water surface on the point it was placed at, whatever its bounds span, and rests what stands on it", () => {
    const scene = sceneWithGround();
    // Waves 75 high over an endless surface.
    const water = MeshBuilder.CreateBox("water", { width: 2_400_000, height: 150, depth: 2_400_000 }, scene);
    markWaterSurfaceMesh(water);
    expect(restOne(water, [0, 0, 0], [0, 1, 0])).toEqual([]);
    expect(restOne(water, [0, 0, 0], [0, 0, -1])).toEqual([]);
    const boat = MeshBuilder.CreateBox("boat", { size: 1 }, scene);
    boat.parent = water;
    expect(restOne(water, [0, 0, 0], [0, 1, 0])[0]!.position.map((v) => +v.toFixed(5))).toEqual([0, 0.5, 0]);
  });
});
