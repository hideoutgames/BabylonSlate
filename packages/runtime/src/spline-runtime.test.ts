import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings } from "@haptic/core";
import { createInProcessRuntime } from "./driver";

describe("runtime splines", () => {
  it("travels a Spline in world space through the actor and component transforms", async () => {
    const turn = Math.SQRT1_2;
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Paths", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("rail", "Rail", { classId: "Rider",
          // A quarter turn about Y carries local +X onto world -Z.
          transform: { position: [10, 2, 0], rotation: [0, turn, 0, turn], scale: [1, 1, 1] },
          components: [{ id: "path", classId: "SplineComponent", parentId: null,
            transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] },
            properties: { points: [[0, 0, 0], [2, 0, 0]], curvature: 0, closed: false } }] }),
      ] } });
    try {
      await runtime.loadScripts([{ assetGuid: "rider", classId: "Rider", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "Sample", event: "Sample", isAsync: false }],
        source: `
          export function Sample(ctx) {
            const path = ctx.getComponentById(ctx.self, "path");
            ctx.$setVariable("length", ctx.callComponentFunction(path, "getSplineLength", {}).length);
            ctx.$setVariable("inside", ctx.callComponentFunction(path, "getSplineLocationAtDistance", { distance: 1 }));
            ctx.$setVariable("past", ctx.callComponentFunction(path, "getSplineLocationAtDistance", { distance: 9 }));
          }
        ` }]);
      runtime.realizePlayWorld(); runtime.start();
      const rail = runtime.getWorld().findActor("rail")!;
      runtime.invokeScriptEvent("Rider", "Sample", rail);
      expect(rail.getVariable("length")).toBeCloseTo(4, 6);
      const inside = rail.getVariable("inside") as { location: Record<string, number>; direction: Record<string, number> };
      expect(inside.location.x).toBeCloseTo(10, 6);
      expect(inside.location.y).toBeCloseTo(2, 6);
      expect(inside.location.z).toBeCloseTo(-2, 6);
      expect(inside.direction.z).toBeCloseTo(-1, 6);
      // An open path stops at its last point.
      expect((rail.getVariable("past") as typeof inside).location.z).toBeCloseTo(-5, 6);
      // The measured path follows a write to the points and a move of the actor.
      const spline = rail.components.find((component) => component.classId === "SplineComponent")!;
      spline.setVariable("points", [[0, 0, 0], [4, 0, 0]]);
      runtime.invokeScriptEvent("Rider", "Sample", rail);
      expect(rail.getVariable("length")).toBeCloseTo(8, 6);
      rail.transform.position.y = 5;
      runtime.invokeScriptEvent("Rider", "Sample", rail);
      expect((rail.getVariable("inside") as typeof inside).location.y).toBeCloseTo(5, 6);
      expect((rail.getVariable("past") as typeof inside).location.z).toBeCloseTo(-9, 6);
    } finally { runtime.stop(); }
  });

  it("starts a Spline under a Spring Arm at the arm's socket, where it is drawn", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Paths", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
        createActor("rail", "Rail", { classId: "Rider", components: [
          { id: "arm", classId: "SpringArmComponent", parentId: null, properties: { armLength: 300 } },
          { id: "path", classId: "SplineComponent", parentId: "arm", properties: { points: [[0, 0, 0], [2, 0, 0]], curvature: 0, closed: false } },
        ] }),
      ] } });
    try {
      await runtime.loadScripts([{ assetGuid: "rider", classId: "Rider", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "Sample", event: "Sample", isAsync: false }],
        source: `export function Sample(ctx) {
          ctx.$setVariable("start", ctx.callComponentFunction(ctx.getComponentById(ctx.self, "path"), "getSplineLocationAtDistance", { distance: 0 }).location);
        }` }]);
      runtime.realizePlayWorld(); runtime.start();
      const rail = runtime.getWorld().findActor("rail")!;
      runtime.invokeScriptEvent("Rider", "Sample", rail);
      expect(rail.getVariable("start")).toMatchObject({ x: 0, y: 0, z: -300 });
    } finally { runtime.stop(); }
  });
});
