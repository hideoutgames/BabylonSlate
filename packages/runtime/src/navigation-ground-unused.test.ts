import { expect, it, vi } from "vitest";
import { createActor, createDefaultSceneSettings } from "@haptic/core";
import { initNavigation } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { createInProcessRuntime } from "./driver";

/** How often the code that builds a Dynamic NavMesh was loaded, and the builder's own. */
const loads = vi.hoisted(() => ({ ground: 0, tiles: 0 }));
vi.mock("./navigation-ground", async (importOriginal) => { loads.ground += 1; return importOriginal<object>(); });
vi.mock("@haptic/navigation/dynamic", async (importOriginal) => { loads.tiles += 1; return importOriginal<object>(); });

it.each(["static", "dynamicObstacles", null] as const)("loads nothing of a Dynamic NavMesh for a Scene with a %s one", async (type) => {
  await initNavigation();
  const floor = { positions: [-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000], indices: [0, 3, 2, 0, 2, 1] };
  const runtime = createInProcessRuntime({ seed: 1, playScene: {
    name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [],
    actors: [
      ...(type ? [createActor("navmesh", "navmesh", { components: [{ id: "n", classId: "NavMeshComponent", properties: { type } }] })] : []),
      createActor("floor", "floor", { components: [{ id: "m", classId: "MeshComponent", properties: { meshKind: "ground" } }] }),
      createActor("walker", "walker", { components: [{ id: "a", classId: "NavAgentComponent", properties: {} }] }),
    ],
  } });
  if (type) await runtime.loadNavMesh(await generateNavMesh({ ...floor, settings: { type } }));
  runtime.start();
  await runtime.realizePlayWorld();
  expect(runtime.setNavAgentTarget("walker", { x: 500, y: 0, z: 0 })).toBe(type !== null);
  for (let tick = 0; tick < 30; tick++) runtime.tick();
  expect(loads).toEqual({ ground: 0, tiles: 0 });
  expect((runtime as unknown as { navigation: { ground: unknown } }).navigation.ground).toBeNull();
  runtime.stop();
});
