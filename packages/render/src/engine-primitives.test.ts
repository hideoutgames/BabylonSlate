import { afterEach, describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { createEngineBox, createEngineCylinder, createEngineGround, createEnginePlane, createEngineSphere } from "./engine-primitives";

type Vec = [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

type Face = "x+" | "x-" | "y+" | "y-" | "z+" | "z-";

/**
 * How U and V run across the vertices of one face, as seen from outside: sides with +Y up, the top with +Z up, the
 * bottom with -Z up (right is up × forward in Babylon's left-handed frame). Each is the sign of the covariance of the
 * coordinate with the screen direction over the face's vertices, so a curved face reads as a whole.
 */
function faceAxes(mesh: Mesh, face: Face): { uRight: number; vDown: number } {
  const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const n = mesh.getVerticesData(VertexBuffer.NormalKind)!;
  const uv = mesh.getVerticesData(VertexBuffer.UVKind)!;
  const axis = "xyz".indexOf(face[0]!);
  const sign = face[1] === "+" ? 1 : -1;
  const normal: Vec = [0, 0, 0];
  normal[axis] = sign;
  const forward: Vec = [-normal[0], -normal[1], -normal[2]];
  const up: Vec = axis === 1 ? [0, 0, sign] : [0, 1, 0];
  const right = cross(up, forward);
  const ids: number[] = [];
  for (let i = 0; i * 3 < p.length; i += 1) {
    const nn: Vec = [n[i * 3]!, n[i * 3 + 1]!, n[i * 3 + 2]!];
    if (dot(nn, normal) > 0.7) ids.push(i);
  }
  expect(ids.length).toBeGreaterThan(2);
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const x = ids.map((i) => dot([p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!], right));
  const y = ids.map((i) => -dot([p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!], up));
  const u = ids.map((i) => uv[i * 2]!);
  const v = ids.map((i) => uv[i * 2 + 1]!);
  const covariance = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); return mean(a.map((value, i) => (value - ma) * (b[i]! - mb))); };
  return { uRight: Math.sign(Math.round(covariance(u, x) * 1e6)), vDown: Math.sign(Math.round(covariance(v, y) * 1e6)) };
}

let scene: Scene | undefined;
afterEach(() => { scene?.getEngine().dispose(); scene = undefined; });
const host = () => (scene = new Scene(new NullEngine()));

describe("engine primitives", () => {
  // Each face must read U rightward and V downward from outside: the image upright and unmirrored.
  const upright = { uRight: 1, vDown: 1 };

  it("lays a plane's UVs from its top left as seen from the front", () => {
    expect(faceAxes(createEnginePlane("plane", { width: 2, height: 1 }, host()), "z-")).toEqual(upright);
  });

  it.each(["x+", "x-", "y+", "y-", "z+", "z-"] as const)("shows the image upright on a box's %s face", (face) => {
    expect(faceAxes(createEngineBox("box", { width: 2, height: 3, depth: 4 }, host()), face)).toEqual(upright);
  });

  it("puts each box face's top-left corner at UV (0, 0) and its bottom-right at (1, 1)", () => {
    const box = createEngineBox("box", { size: 2 }, host());
    const uv = box.getVerticesData(VertexBuffer.UVKind)!;
    for (const value of uv) expect([0, 1]).toContain(Math.round(value * 1e6) / 1e6);
  });

  it.each(["z-", "y+", "y-"] as const)("shows the image upright on a cylinder's %s side", (face) => {
    expect(faceAxes(createEngineCylinder("cylinder", { height: 2, diameter: 2, tessellation: 16 }, host()), face)).toEqual(upright);
  });

  it("shows the image upright on a sphere's front", () => {
    expect(faceAxes(createEngineSphere("sphere", { diameter: 2, segments: 8 }, host()), "z-")).toEqual(upright);
  });

  it("lays a ground's UVs from its north-west corner seen from above", () => {
    expect(faceAxes(createEngineGround("ground", { width: 2, height: 2 }, host()), "y+")).toEqual(upright);
  });
});
