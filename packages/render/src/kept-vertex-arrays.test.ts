import { afterEach, expect, it, vi } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { keepVertexArrays, setKeptVertexArrays } from "./kept-vertex-arrays";

const engines: NullEngine[] = [];
afterEach(() => {
  setKeptVertexArrays(true);
  for (const engine of engines.splice(0)) engine.dispose();
});

/** An updatable ribbon-like mesh drawn by two programs, with the vertex arrays recorded for it and still alive. */
function drawnMesh() {
  keepVertexArrays();
  const engine = new NullEngine();
  engines.push(engine);
  engine.getCaps().vertexArrayObject = true;
  const live = new Set<object>();
  let records = 0;
  vi.spyOn(engine, "recordVertexArrayObject").mockImplementation(() => { const array = {}; records += 1; live.add(array); return array as WebGLVertexArrayObject; });
  vi.spyOn(engine, "releaseVertexArrayObject").mockImplementation((array) => { expect(live.delete(array)).toBe(true); });
  vi.spyOn(engine, "bindVertexArrayObject").mockImplementation((array) => { expect(live.has(array)).toBe(true); });
  const mesh = MeshBuilder.CreateBox("cable", { updatable: true }, new Scene(engine));
  /** Draws the mesh with both programs: how many vertex arrays that recorded. */
  const draw = () => {
    const before = records;
    for (const key of ["objects", "shadows"]) mesh._bindDirect({ key } as Effect, mesh.geometry!.getIndexBuffer());
    return records - before;
  };
  return { mesh, live, draw, positions: mesh.getVerticesData(VertexBuffer.PositionKind)! };
}

it("keeps a mesh's vertex arrays while its vertices are written every frame", () => {
  const { mesh, draw, positions, live } = drawnMesh();
  expect(draw()).toBe(2);
  for (let frame = 0; frame < 3; frame += 1) {
    mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
    mesh.geometry!.updateVerticesDataDirectly(VertexBuffer.NormalKind, new Float32Array(positions.length), 0);
    expect(draw()).toBe(0);
  }
  expect(live.size).toBe(2);
});

it("records them again once a buffer is replaced, also by an observer of the update", () => {
  const { mesh, draw, positions, live } = drawnMesh();
  draw();
  mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
  expect(draw()).toBe(2);
  mesh.setIndices([0, 1, 2]);
  expect(draw()).toBe(2);
  mesh.geometry!.onGeometryUpdated = (_geometry, kind) => {
    if (kind === VertexBuffer.PositionKind) mesh.setVerticesData(VertexBuffer.UVKind, new Float32Array(positions.length / 3 * 2), true);
  };
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  expect(draw()).toBe(2);
  expect(live.size).toBe(2);
});

it("releases them with the mesh, and at every update while switched off", () => {
  const { mesh, draw, positions, live } = drawnMesh();
  draw();
  setKeptVertexArrays(false);
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  expect([live.size, draw()]).toEqual([0, 2]);
  setKeptVertexArrays(true);
  mesh.geometry!.onGeometryUpdated = () => mesh.dispose();
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  expect(live.size).toBe(0);
});
