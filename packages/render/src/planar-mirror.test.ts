import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { drawPlanarMirrorPass, footprintArea, PlanarMirrorMath, projectHullInFront, type MirrorPlane } from "./planar-mirror";

const engines: NullEngine[] = [];
afterEach(() => {
  while (engines.length) engines.pop()!.dispose();
});

it("covers every target pixel a footprint touches, from the bottom left, and none outside the target", () => {
  const area = (rect: number[]) => footprintArea(Float64Array.from(rect), 200, 100, { x: 0, y: 0, width: 0, height: 0 });
  // A quarter to a half across, the lower half: exact pixel edges.
  expect(area([-0.5, -1, 0, 0])).toEqual({ x: 50, y: 0, width: 50, height: 50 });
  // Edges inside a pixel take the whole pixel on both sides.
  expect(area([-0.496, -0.99, 0.004, 0.01])).toEqual({ x: 50, y: 0, width: 51, height: 51 });
  expect(area([-1, -1, 1, 1])).toEqual({ x: 0, y: 0, width: 200, height: 100 });
});

it("bounds on screen the part of a box in front of the eye, its edges cut where they cross the eye plane", () => {
  // Eye at the origin looking down +z, 90° field of view: a point (x, y, z) in front lands at (x/z, y/z).
  const viewProjection = Matrix.PerspectiveFovLH(Math.PI / 2, 1, 0.1, 100, false);
  const box = (min: Vector3, max: Vector3) => [0, 1, 2, 3, 4, 5, 6, 7].map((corner) =>
    new Vector3(corner & 1 ? max.x : min.x, corner & 2 ? max.y : min.y, corner & 4 ? max.z : min.z));
  const rect = new Float64Array(4);
  projectHullInFront(viewProjection, box(new Vector3(1, -1, 2), new Vector3(2, 1, 4)), rect);
  expect([...rect].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.25, -0.5, 1, 0.5]);
  // Wholly behind the eye: empty.
  projectHullInFront(viewProjection, box(new Vector3(-1, -1, -4), new Vector3(1, 1, -2)), rect);
  expect(rect[0]! > rect[2]!).toBe(true);
  // Reaching behind the eye beside it: the cut at the eye plane runs out to the side, past any finite crop.
  projectHullInFront(viewProjection, box(new Vector3(1, -1, -2), new Vector3(2, 1, 2)), rect);
  expect(rect[2]!).toBeGreaterThan(1e3);
  expect(rect[0]!).toBeCloseTo(0.5, 6);
});

/** Where an eye sees `object` in the mirror plane: the ray from the eye to the object's reflection meets the plane. */
function seenAt(eye: Vector3, object: Vector3, plane: MirrorPlane): Vector3 {
  const n = new Vector3(plane.nx, plane.ny, plane.nz);
  const reflected = object.subtract(n.scale(2 * (Vector3.Dot(n, object) + plane.d)));
  const from = Vector3.Dot(n, eye) + plane.d, to = Vector3.Dot(n, reflected) + plane.d;
  return Vector3.Lerp(eye, reflected, from / (from - to));
}

function mirrored(eye: Vector3, target: Vector3, plane: MirrorPlane, depth: { reverse: boolean }) {
  const view = Matrix.LookAtLH(eye, target, Vector3.Up());
  const near = 0.1, far = 100;
  const projection = Matrix.PerspectiveFovLH(0.9, 16 / 9, depth.reverse ? far : near, depth.reverse ? near : far, false, 0, depth.reverse);
  const math = new PlanarMirrorMath();
  const mirrorView = new Matrix(), oblique = new Matrix(), scratch = new Matrix(), viewProjection = new Matrix();
  const drawn = math.mirror(view, eye, plane, projection, depth.reverse, mirrorView, oblique);
  math.relativeViewProjection(Vector3.Zero(), oblique, scratch, viewProjection);
  return { drawn, math, viewProjection, mainViewProjection: view.multiply(projection) };
}

const unit = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();

it.each([
  { range: "full-range", reverse: false, near: -1, far: 1 },
  { range: "reverse full-range", reverse: true, near: 1, far: -1 },
])("reflects a wall mirror's view so each surface point reads what it reflects, for $range depth", ({ reverse, near, far }) => {
  // The wall z = 5 with its reflective side toward −Z: n = (0, 0, −1), d = 5.
  const plane = { nx: 0, ny: 0, nz: -1, d: 5 };
  const eye = new Vector3(1, 2, -5);
  const { drawn, math, viewProjection, mainViewProjection } = mirrored(eye, new Vector3(1, 2, 5), plane, { reverse });
  expect(drawn).toBe(true);
  // The mirror camera sits at the eye reflected through the wall.
  expect([...math.eye]).toEqual([1, 2, 15]);
  // An object at Q = (0, 1, −3) is seen where the ray to its reflection (0, 1, 13) meets the wall: (4/9, 13/9, 5).
  const q = new Vector3(0, 1, -3), p = new Vector3(4 / 9, 13 / 9, 5);
  expect(seenAt(eye, q, plane).subtract(p).length()).toBeLessThan(1e-12);
  const object = Vector3.TransformCoordinates(q, viewProjection), surface = Vector3.TransformCoordinates(p, viewProjection);
  expect(object.x).toBeCloseTo(surface.x, 6);
  expect(object.y).toBeCloseTo(surface.y, 6);
  // The wall is the near plane: its points sit at this convention's near depth, the object within range, and
  // anything behind the wall is clipped away.
  const inRange = (z: number) => (z - near) * (z - far) <= 1e-9;
  expect(surface.z).toBeCloseTo(near, 5);
  expect(inRange(object.z)).toBe(true);
  expect(inRange(Vector3.TransformCoordinates(new Vector3(1, 2, 7), viewProjection).z)).toBe(false);
  // The rigid mirror flips the image horizontally: surface points land at the view's x mirrored.
  const seen = Vector3.TransformCoordinates(p, mainViewProjection);
  expect(surface.x).toBeCloseTo(-seen.x, 6);
  expect(surface.y).toBeCloseTo(seen.y, 6);
});

it("mirrors across a tilted plane and keeps the mirror camera rigid", () => {
  // A mirror leaning back, through (0, 1, 4), reflective side toward the eye.
  const n = unit(0, 0.5, -1);
  const plane = { nx: n.x, ny: n.y, nz: n.z, d: -Vector3.Dot(n, new Vector3(0, 1, 4)) };
  const eye = new Vector3(-1, 1.5, -2);
  const { drawn, math, viewProjection } = mirrored(eye, new Vector3(0, 1, 4), plane, { reverse: false });
  expect(drawn).toBe(true);
  // The reflected eye is as far behind the plane as the eye is in front of it.
  const reflectedEye = Vector3.FromArray([...math.eye]);
  expect(Vector3.Dot(n, reflectedEye) + plane.d).toBeCloseTo(-(Vector3.Dot(n, eye) + plane.d), 9);
  expect(reflectedEye.add(eye).scale(0.5).subtract(eye).normalize().subtract(n.negate()).length()).toBeLessThan(1e-9);
  // A rotation, not a reflection: winding and back-face culling are unchanged.
  const q = math.rotation;
  const determinant = q[0]! * (q[4]! * q[8]! - q[5]! * q[7]!) - q[1]! * (q[3]! * q[8]! - q[5]! * q[6]!) + q[2]! * (q[3]! * q[7]! - q[4]! * q[6]!);
  expect(determinant).toBeCloseTo(1, 6);
  for (const object of [new Vector3(0.5, 0.8, 1), new Vector3(-2, 2.5, 0)]) {
    const p = seenAt(eye, object, plane);
    const a = Vector3.TransformCoordinates(object, viewProjection), b = Vector3.TransformCoordinates(p, viewProjection);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
    expect(b.z).toBeCloseTo(-1, 5);
  }
});

it("refuses to mirror an eye on or behind the plane", () => {
  const plane = { nx: 0, ny: 0, nz: -1, d: 5 };
  for (const eye of [new Vector3(0, 1, 5), new Vector3(0, 1, 8)]) {
    expect(mirrored(eye, new Vector3(0, 1, 20), plane, { reverse: false }).drawn).toBe(false);
  }
});

it("restores the view's transform as it found it, even when the pass recomputes the view camera's matrices in place", () => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const view = new FreeCamera("view", new Vector3(0, 5, -10), scene);
  view.setTarget(Vector3.Zero());
  scene.setTransformMatrix(view.getViewMatrix(), view.getProjectionMatrix());
  const found = scene.getTransformMatrix().clone();
  const mirror = new FreeCamera("mirror", new Vector3(0, -5, -10), scene);
  scene.activeCamera = view;
  const target = new RenderTargetTexture("mirror target", { width: 64, height: 16 }, scene);
  target.activeCamera = mirror;
  drawPlanarMirrorPass(scene, target, () => {
    // A pass draws with its own camera, and Babylon can recompute the view camera's projection in place while the
    // pass's target is bound (ObjectRenderer.finishRender forces it for a target whose camera is not the scene's):
    // the scene holds those same matrix objects, so they now carry the target's aspect ratio.
    engine.bindFramebuffer(target.renderTarget!);
    scene.setTransformMatrix(mirror.getViewMatrix(), mirror.getProjectionMatrix(true));
    view.getProjectionMatrix(true);
  }, { restoreAlpha: true, wrapDrawFailure: false, message: "mirror pass failed" });
  expect(scene.activeCamera).toBe(view);
  expect(scene.getTransformMatrix().equals(found)).toBe(true);
  target.dispose();
});
