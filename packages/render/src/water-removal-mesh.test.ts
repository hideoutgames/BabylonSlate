import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { normalizeWaterRemoval } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { waterRemovalBounds } from "./water-material";
import { createWaterRemovalMesh, waterRemovalOutline } from "./water-removal-mesh";
import { sceneWaterBindingData } from "./water-scene-state";

describe("water removal editor volume", () => {
  it("sizes the pick box to the outline the water is cut by", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      for (const properties of [
        { shape: "sphere", width: 2, height: 6, length: 8 },
        { shape: "capsule", width: 4, height: 2, length: 8 },
        { shape: "capsule", width: 2, height: 6, length: 8 },
        { shape: "cylinder", width: 2, height: 6, length: 8 },
        { shape: "box", width: 2, height: 6, length: 8 },
      ]) {
        const mesh = createWaterRemovalMesh(scene, properties.shape, properties, { editor: true });
        const pick = mesh.getChildMeshes().find((child) => child.name.endsWith(":pick"))!;
        const box = pick.getBoundingInfo().boundingBox;
        const outline = waterRemovalOutline(normalizeWaterRemoval(properties)).flat();
        const min = outline.reduce((low, point) => Vector3.Minimize(low, point));
        const max = outline.reduce((high, point) => Vector3.Maximize(high, point));
        for (const axis of ["x", "y", "z"] as const) {
          expect(box.minimum[axis], `${properties.shape} ${axis}`).toBeCloseTo(min[axis], 5);
          expect(box.maximum[axis], `${properties.shape} ${axis}`).toBeCloseTo(max[axis], 5);
        }
      }
    } finally { scene.dispose(); engine.dispose(); }
  });
});

describe("waterRemovalBounds", () => {
  it("holds every turned and scaled volume whole, so the water skips none that cuts it, and nothing without a volume", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const bounds = new Float64Array(6);
      waterRemovalBounds([], bounds);
      expect(Math.max(...bounds.slice(3))).toBeLessThan(0);
      const placed = (["box", "sphere", "cylinder", "capsule"] as const).map((shape, index) => {
        const properties = { shape, width: 200, height: 600, length: 900 };
        const mesh = createWaterRemovalMesh(scene, shape, properties, { editor: false });
        mesh.position.set(1000 * index, -300, 400);
        mesh.rotation.set(0.6, 0.9 * index, 0.3);
        mesh.scaling.set(1, 1.5, 0.5);
        return { mesh, outline: waterRemovalOutline(normalizeWaterRemoval(properties)).flat() };
      });
      waterRemovalBounds(sceneWaterBindingData(scene).removals, bounds);
      for (const { mesh, outline } of placed) for (const local of outline) {
        const point = Vector3.TransformCoordinates(local, mesh.computeWorldMatrix(true));
        for (const [axis, value] of [point.x, point.y, point.z].entries()) {
          expect(Math.abs(value - bounds[axis]!), `${mesh.name} ${axis}`).toBeLessThanOrEqual(bounds[axis + 3]!);
        }
      }
    } finally { scene.dispose(); engine.dispose(); }
  });
});
