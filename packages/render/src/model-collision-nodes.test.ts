import { importModel, installAssetBytes, normalizeModelPayload, type ModelPayload } from "@haptic/assets";
import { buildCollisionGlb, towerWithCollisions } from "@haptic/assets/test-support/collision-gltf";
import type { SerializedComponent } from "@haptic/core";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { afterEach, describe, expect, it } from "vitest";
import { attachMeshCollisionDashes } from "./mesh-collision-dashes";
import { applyAssignMesh, createSnapshotSceneBinding, disposeSnapshotBinding } from "./snapshot-apply";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function createScene() {
  const { engine, scene } = createTestEngine();
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  return scene;
}

async function importTower(collisions: boolean): Promise<{ glb: Uint8Array; payload: ModelPayload }> {
  const results = await importModel(buildCollisionGlb(towerWithCollisions(), { collisions }), { fileName: "Tower.glb", existingGuids: new Set() });
  const model = results.find(({ type }) => type === "Model")!;
  return { glb: model.chunks[0]!.data, payload: normalizeModelPayload(model.payload) };
}

/** What Play draws of the tower: the nodes it makes, its triangles and its bounds, in world space. */
async function drawn(collisions: boolean) {
  const { glb, payload } = await importTower(collisions);
  const scene = createScene();
  const binding = createSnapshotSceneBinding();
  cleanups.push(() => disposeSnapshotBinding(binding));
  binding.modelSources = new Map([["tower", installAssetBytes(glb)]]);
  binding.modelPayloads = new Map([["tower", payload]]);
  applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: "tower" });
  await binding.slotAnimLoads!.get(1);
  const root = binding.meshes.get(1)!;
  const { min, max } = root.getHierarchyBoundingVectors(true);
  return {
    nodes: root.getDescendants(false).map((node) => node.name).sort(),
    triangles: [root, ...root.getChildMeshes()].reduce((sum, mesh) => sum + mesh.getTotalIndices() / 3, 0),
    bounds: [min, max].map((corner) => corner.asArray().map(Math.round)),
  };
}

describe("a Model with collision nodes", () => {
  it("draws the same as without them", async () => {
    const plain = await drawn(false);
    // The tower and its arm: two boxes, 3 m across, though the collisions reach out to 11 m.
    expect(plain.triangles).toBe(24);
    expect(plain.bounds).toEqual([[-300, 0, -100], [100, 400, 100]]);
    expect(await drawn(true)).toEqual(plain);
  });

  it("outlines a shape of triangles where it bends, and complex collision still by its hull", async () => {
    const { glb, payload } = await importTower(true);
    /** The middles of the dashes a Mesh shows for `mode`; every dash is a box of 24 vertices. */
    const dashes = (mode: string): Vector3[] => {
      const mesh = new Mesh("tower", createScene());
      const component = { id: "mesh", classId: "MeshComponent", properties: { assetGuid: "tower", collisionMode: mode } } as unknown as SerializedComponent;
      attachMeshCollisionDashes(mesh, component, { modelPayloads: new Map([["tower", payload]]), modelBytes: new Map([["tower", glb]]) });
      return mesh.getChildMeshes().flatMap((child) => {
        const positions = child.getVerticesData(VertexBuffer.PositionKind) ?? [];
        const world = child.computeWorldMatrix(true);
        return Array.from({ length: positions.length / 72 }, (_, dash) => {
          const middle = Vector3.Zero();
          for (let i = dash * 72; i < (dash + 1) * 72; i += 3) middle.addInPlaceFromFloats(positions[i]!, positions[i + 1]!, positions[i + 2]!);
          return Vector3.TransformCoordinates(middle.scaleInPlace(1 / 24), world);
        });
      });
    };
    // The arch stands from x -700 to -400, and its opening from -600 to -500 is 200 high.
    const arch = dashes("simple").filter(({ x }) => x < -390);
    const lintel = arch.filter(({ x, y }) => Math.abs(y - 200) < 1 && x > -599 && x < -501);
    expect(lintel.some(({ z }) => Math.abs(z) < 1)).toBe(true);
    expect(lintel.some(({ z }) => Math.abs(z - 100) < 1)).toBe(true);
    // No line crosses a flat side: each lies on two of the arch's planes.
    const planes = [[-700, -600, -500, -400], [0, 200, 300], [0, 100]];
    expect(arch.filter((dash) => dash.asArray().filter((value, axis) => planes[axis]!.some((plane) => Math.abs(value - plane) < 1)).length < 2)).toEqual([]);
    expect(dashes("complex").every(({ x }) => x > -310)).toBe(true);
  });
});
