import "@babylonjs/core/Meshes/instancedMesh";
import type { Light } from "@babylonjs/core/Lights/light";
import { afterEach, expect, it } from "vitest";
import { syncDirectionalLightPolicy } from "./light-policy";
import { syncSceneLighting } from "./scene-lighting";
import { applyAssignMesh, applySnapshotToScene, createSnapshotSceneBinding, retirePlaySlot, type AssignMeshCommand } from "./snapshot-apply";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

type Part = NonNullable<AssignMeshCommand["parts"]>[number];
const at = { parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as Pick<Part, "parentId" | "position" | "rotation" | "scale">;

it.each(["light:hemispheric", "light:directional"])("keeps the first %s of the scene lit when its actor's visual is built again in Play", (meshKind) => {
  const { engine, scene } = createTestEngine();
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  const binding = createSnapshotSceneBinding();
  const light = { color: [1, 1, 1] as [number, number, number], intensity: 1, enabled: true };
  const lamp: Part = { ...at, componentId: "lamp", meshKind, meshAssetGuid: null, light };
  const assign = (slotId: number, ...parts: Part[]) => applyAssignMesh(scene, binding, { type: "assignMesh", slotId, meshKind: parts[0]!.meshKind, meshAssetGuid: null,
    primaryComponentId: parts[0]!.componentId, light, parts });
  let frameId = 0;
  /** The slots whose light lights the scene. */
  const lit = (...slots: number[]) => {
    applySnapshotToScene(scene, binding, { frameId: ++frameId, tickIndex: frameId, actorCount: slots.length, actors: slots.map((slotId) => ({
      slotId, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 })) });
    syncDirectionalLightPolicy(scene);
    syncSceneLighting(scene);
    return slots.filter((slotId) => (binding.lights.get(slotId) as Light).isEnabled());
  };
  assign(4, lamp);
  assign(7, lamp);
  expect(lit(4, 7)).toEqual([4]);
  // A script adds a mesh to the first light's actor, which makes a new light.
  const before = binding.lights.get(4);
  assign(4, lamp, { ...at, componentId: "bulb", meshKind: "sphere", meshAssetGuid: null });
  expect(lit(4, 7)).toEqual([4]);
  expect(binding.lights.get(4)).not.toBe(before);
  // The first actor goes, and a new one takes its slot: that one comes after.
  retirePlaySlot(binding, 4);
  expect(lit(7)).toEqual([7]);
  assign(4, lamp);
  expect(lit(4, 7)).toEqual([7]);
});
