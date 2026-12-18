import { describe, expect, it } from "vitest";
import { createDefaultSceneSettings, type SerializedScene } from "@haptic/core";
import { DEFAULT_NAV_MESH_SETTINGS, navMeshGenerateSettings, navMeshRecastConfig } from "@haptic/navigation";
import { featureTestNavBakeInput } from "./ai";
import { actor, comp, meshComp, tf } from "./context";

describe("featureTestNavBakeInput", () => {
  it("bakes with the settings and Recast cells Bake NavMesh uses for the same component", () => {
    const properties = {
      cellSize: 25,
      cellHeight: 25,
      walkableHeight: 160,
      walkableClimb: 25,
      walkableRadius: 45,
      tiled: true,
      supportDynamicObstacles: true,
    };
    const scene: SerializedScene = {
      name: "Nav",
      viewportMode: "3d",
      settings: createDefaultSceneSettings(),
      folders: [],
      actors: [
        actor("floor", "Floor", tf([0, 0, 0], { scale: [10, 0.1, 10] }), [meshComp("floor-mesh", "box")]),
        actor("navmesh", "NavMesh", tf(), [comp("navmesh-component", "NavMeshComponent", properties)]),
      ],
    };
    const settings = featureTestNavBakeInput(scene)?.settings;
    expect(settings).toEqual(navMeshGenerateSettings(properties));
    // Centimetres in, cells out: 160 / 25 rounds up to 7, 25 / 25 is 1, 45 / 25 rounds up to 2.
    expect(navMeshRecastConfig({ ...DEFAULT_NAV_MESH_SETTINGS, ...settings })).toMatchObject({
      walkableHeight: 7,
      walkableClimb: 1,
      walkableRadius: 2,
    });
  });
});
