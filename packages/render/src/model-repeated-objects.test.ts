import { afterEach, describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { importModel } from "@haptic/assets";
import { gltfByNumbers } from "@haptic/assets/test-support/gltf-by-numbers";
import { setSceneInstancing } from "./instance-pool";
import { instantiateModelContainer, loadModelContainer, parentContainerRoots } from "./model-container";
import { poolModelLeaves } from "./pooled-model-leaves";
import { createTestEngine } from "./test-support/test-engine";

const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const HALF = Math.SQRT1_2;
const PLACES = [
  { at: [10, 0, 0], turn: [0, 0, 0, 1], size: [1, 1, 1] },
  { at: [0, 10, 0], turn: [0, 0, HALF, HALF], size: [1, 1, 1] },
  { at: [0, 0, 10], turn: [0, HALF, 0, HALF], size: [-1, 2, 3] },
];
/** The file's object is itself moved, turned and mirrored. */
const NODE = { translation: [5, 0, 0], rotation: [HALF, 0, 0, HALF], scale: [2, 2, -2] };

/** glTF's own arithmetic, in its right-handed space, with X turned over as the loader's root does. */
function expectedCorners(place: (typeof PLACES)[number]): number[][] {
  const matrix = (at: number[], turn: number[], size: number[]) => Matrix.Compose(Vector3.FromArray(size), Quaternion.FromArray(turn), Vector3.FromArray(at));
  const world = matrix(place.at, place.turn, place.size).multiply(matrix(NODE.translation, NODE.rotation, NODE.scale));
  return CORNERS.map((corner) => Vector3.TransformCoordinates(Vector3.FromArray(corner), world)).map(({ x, y, z }) => [-x, y, z]);
}

async function repeatedModel(pooling: boolean) {
  const [model] = await importModel(gltfByNumbers({
    extensionsUsed: ["EXT_mesh_gpu_instancing"], extensionsRequired: ["EXT_mesh_gpu_instancing"],
    nodes: [{ name: "Rock", mesh: 0, ...NODE, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 2, ROTATION: 3, SCALE: 4 } } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  }, [
    { values: CORNERS.flat(), size: 3 }, { values: Uint16Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), size: 1 },
    { values: PLACES.flatMap(({ at }) => at), size: 3 }, { values: PLACES.flatMap(({ turn }) => turn), size: 4 }, { values: PLACES.flatMap(({ size }) => size), size: 3 },
  ]), { fileName: "Rocks.glb", existingGuids: new Set() });
  const { scene, engine } = createTestEngine();
  engine.getCaps().instancedArrays = true;
  setSceneInstancing(scene, pooling);
  const container = await loadModelContainer(scene, model!.chunks[0]!.data, "rocks.glb");
  const instance = instantiateModelContainer(container, (name) => name);
  const root = new Mesh("actor", scene);
  parentContainerRoots(root, { rootNodes: instance.rootNodes, transformNodes: [], meshes: [] });
  poolModelLeaves(root, container, { retain: () => () => {} });
  disposers.push(() => { root.dispose(); instance.dispose(); container.dispose(); scene.dispose(); engine.dispose(); });
  return { scene, root, parts: root.getChildMeshes(false).filter((mesh) => mesh.getTotalVertices() > 0) };
}

describe("a Model whose file repeats an object (EXT_mesh_gpu_instancing)", () => {
  it.each([["without", false], ["with", true]])("draws, bounds and picks each copy at its place, in one batch, in a Scene %s an instance pool", async (_, pooling) => {
    const { scene, root, parts } = await repeatedModel(pooling);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -100), scene);
    scene.activeCamera = camera;
    scene.render();
    expect(parts.map((part) => part.name).sort()).toEqual(["Rock_1", "Rock_2", "Rock_3"]);
    expect(new Set(parts.map((part) => part instanceof InstancedMesh ? part.sourceMesh : part)).size).toBe(1);
    for (const part of parts) {
      const expected = expectedCorners(PLACES[Number(part.name.at(-1)) - 1]!);
      const world = part.computeWorldMatrix(true), positions = part.getVerticesData("position")!;
      // Flat normals unfold the mesh: each of its corners is still one of the four.
      const drawn = Array.from({ length: positions.length / 3 }, (_corner, at) => Vector3.TransformCoordinates(Vector3.FromArray(positions, at * 3), world).asArray());
      for (const corner of expected) expect(drawn.some((point) => point.every((value, axis) => Math.abs(value - corner[axis]!) < 1e-4))).toBe(true);
      for (const point of drawn) expect(expected.some((corner) => point.every((value, axis) => Math.abs(value - corner[axis]!) < 1e-4))).toBe(true);
      const { minimumWorld, maximumWorld } = part.getBoundingInfo().boundingBox;
      for (const axis of [0, 1, 2]) {
        expect(minimumWorld.asArray()[axis]).toBeCloseTo(Math.min(...expected.map((corner) => corner[axis]!)), 3);
        expect(maximumWorld.asArray()[axis]).toBeCloseTo(Math.max(...expected.map((corner) => corner[axis]!)), 3);
      }
      const middle = expected.reduce((sum, corner) => sum.add(Vector3.FromArray(corner)), Vector3.Zero()).scale(1 / 4);
      const hit = scene.pickWithRay(new Ray(middle.add(new Vector3(0, 0, -50)), Vector3.Forward(), 100), (mesh) => parts.includes(mesh));
      expect(hit?.pickedMesh).toBe(part);
      expect(part.isDescendantOf(root)).toBe(true);
    }
  });
});
