import { afterEach, describe, expect, it } from "vitest";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { gltfByNumbers, type GltfNumbers } from "@haptic/assets/test-support/gltf-by-numbers";
import { createTestEngine } from "./test-support/test-engine";
import { instantiateModelContainer, loadModelContainer } from "./model-container";

const POINTS = 0, LINES = 1, LINE_LOOP = 2, LINE_STRIP = 3, TRIANGLES = 4, TRIANGLE_STRIP = 5, TRIANGLE_FAN = 6;

const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

/** A mesh of `corners` drawn in `mode`, placed as a Model is. */
async function placed(corners: number[][], mode: number, order?: number[]) {
  const accessors: GltfNumbers[] = [{ values: corners.flat(), size: 3 }];
  if (order) accessors.push({ values: Uint16Array.from(order), size: 1 });
  const bytes = gltfByNumbers({
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode, ...(order ? { indices: 1 } : {}) }] }],
  }, accessors);
  const { scene, engine } = createTestEngine();
  const container = await loadModelContainer(scene, bytes, "primitive.glb");
  const instance = instantiateModelContainer(container, (name) => name);
  disposers.push(() => { instance.dispose(); container.dispose(); scene.dispose(); engine.dispose(); });
  return instance.rootNodes.flatMap((root) => root.getChildMeshes(false)).filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() > 0);
}

/** Each triangle a mesh draws: its corners' sum, which names it, and the z of the normal it is lit with. */
function faces(mesh: Mesh) {
  const positions = mesh.getVerticesData("position")!, normals = mesh.getVerticesData("normal")!;
  const indices = mesh.getIndices()!;
  const order = indices.length > 0 ? Array.from(indices) : Array.from({ length: positions.length / 3 }, (_, i) => i);
  return Array.from({ length: order.length / 3 }, (_, face) => {
    const corners = order.slice(face * 3, face * 3 + 3).map((at) => Vector3.FromArray(positions, at * 3));
    const sum = corners.reduce((total, corner) => total.add(corner), Vector3.Zero());
    const across = Vector3.Cross(corners[1]!.subtract(corners[0]!), corners[2]!.subtract(corners[0]!));
    return { sum: sum.asArray(), front: Math.sign(across.z), normal: normals[order[face * 3]! * 3 + 2] };
  });
}

/**
 * Seven Khronos MeshPrimitiveModes shapes: a Model draws triangle lists, strips and fans alike, and no points or lines.
 * Each of these drew as if it were a list, or was hidden and came back with the actor's visibility.
 */
describe("glTF primitive modes", () => {
  // Counter-clockwise from +Z, so every face's front looks along +Z.
  const lower = { sum: [2, 1, 0], front: 1, normal: 1 }, upper = { sum: [1, 2, 0], front: 1, normal: 1 };

  it.each([
    ["a strip", [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], TRIANGLE_STRIP, undefined, [{ ...lower, sum: [1, 1, 0] }, { ...upper, sum: [2, 2, 0] }]],
    ["an indexed strip", [[1, 1, 0], [0, 1, 0], [1, 0, 0], [0, 0, 0]], TRIANGLE_STRIP, [3, 2, 1, 0], [{ ...lower, sum: [1, 1, 0] }, { ...upper, sum: [2, 2, 0] }]],
    ["a fan", [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], TRIANGLE_FAN, undefined, [lower, upper]],
    ["an indexed fan", [[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]], TRIANGLE_FAN, [3, 2, 1, 0], [lower, upper]],
    ["a list", [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], TRIANGLES, [0, 1, 2, 0, 2, 3], [lower, upper]],
  ] as const)("draws %s as the square it holds, front to the front", async (_, corners, mode, order, expected) => {
    const [mesh, ...others] = await placed(corners.map((corner) => [...corner]), mode, order ? [...order] : undefined);
    expect(others).toEqual([]);
    expect(faces(mesh!)).toEqual(expected);
  });

  it.each([["points", POINTS], ["lines", LINES], ["a line loop", LINE_LOOP], ["a line strip", LINE_STRIP]])("draws nothing for %s", async (_, mode) => {
    expect(await placed([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], mode)).toHaveLength(0);
  });
});
