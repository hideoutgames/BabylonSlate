import { expect, it } from "vitest";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { partitionShadowGeometry } from "./shadow-geometry-partitions";

it("partitions a large static ground (1 km) without changing its geometry, UVs or face order", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const ground = MeshBuilder.CreateGround(
      "terrain",
      { width: 100_000, height: 100_000, subdivisions: 64 },
      scene,
    );
    ground.computeWorldMatrix(true);
    const geometry = ground.geometry;
    const indices = Array.from(ground.getIndices()!);
    const uv = Array.from(ground.getVerticesData("uv")!);
    partitionShadowGeometry(ground);
    expect(ground.geometry).toBe(geometry);
    expect(Array.from(ground.getIndices()!)).toEqual(indices);
    expect(Array.from(ground.getVerticesData("uv")!)).toEqual(uv);
    expect(ground.subMeshes.length).toBeGreaterThan(1);
    expect(
      ground.subMeshes.reduce((sum, part) => sum + part.indexCount, 0),
    ).toBe(indices.length);
    expect(
      ground.subMeshes.every(
        (part) => part.indexCount <= 3072 && part.materialIndex === 0,
      ),
    ).toBe(true);
    const count = ground.subMeshes.length;
    partitionShadowGeometry(ground);
    expect(ground.subMeshes).toHaveLength(count);
  } finally {
    engine.dispose();
  }
});

it("leaves a dense mesh smaller than 64 m whole", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    // A 1.5 m sphere with more than 12,288 indices: dense, but small enough to cull as one part.
    const ball = MeshBuilder.CreateSphere("ball", { diameter: 150, segments: 48 }, scene);
    ball.computeWorldMatrix(true);
    expect(ball.getTotalIndices()).toBeGreaterThan(12_288);
    partitionShadowGeometry(ball);
    expect(ball.subMeshes).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});
