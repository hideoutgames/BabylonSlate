import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it } from "vitest";
import { aimOrbitCamera, drawnTexts2D, liveEngineCount, meshViewFraction } from "./viewport-probe";

let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => engine.dispose());

it("places a mesh in the view of an aimed camera, from its top left corner", () => {
  const box = MeshBuilder.CreateBox("box", {}, scene);
  expect(meshViewFraction(box)).toBeNull();

  const camera = new ArcRotateCamera("camera", 0, 1, 10, Vector3.Zero(), scene);
  aimOrbitCamera(camera, [0, 0, -10], [0, 0, 0]);
  expect(meshViewFraction(box)!.x).toBeCloseTo(0.5);
  expect(meshViewFraction(box)!.y).toBeCloseTo(0.5);

  box.position.set(2, 2, 0);
  const moved = meshViewFraction(box)!;
  expect(moved.x).toBeGreaterThan(0.5);
  expect(moved.y).toBeLessThan(0.5);
});

it("lists the 2D texts of the live Engines", () => {
  MeshBuilder.CreateBox("box", {}, scene);
  MeshBuilder.CreatePlane("title", {}, scene).metadata = { text2d: true, text2dRenderer: "msdf", text2dFontStack: "Inter", text2dLayoutWidth: 40 };

  expect(liveEngineCount()).toBe(1);
  expect(drawnTexts2D()).toEqual([{ name: "title", renderer: "msdf", fontStack: "Inter", width: 40 }]);
});
