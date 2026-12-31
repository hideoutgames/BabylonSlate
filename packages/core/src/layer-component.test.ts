import { describe, expect, it } from "vitest";
import { deprojectViewRay, withTwoDDepthReach, type CameraView } from "./cursor-ray";
import {
  layerComponentCanvasDesign,
  layerComponentCanvasRect,
  layerComponentCanvasToLayer,
  layerComponentQuad,
  layerComponentRayHit,
  layerComponentScreenCanvasPoint,
  layerComponentScreenPoint,
  layerComponentSource,
  layerComponentTargetSize,
  parseLayerComponentProperties,
  projectViewPoint,
} from "./layer-component";

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const ONE = { x: 1, y: 1, z: 1 };

/** A perspective view at the origin looking along +Z, 90° vertical field of view, square. */
const VIEW: CameraView = {
  position: { x: 0, y: 0, z: 0 }, rotation: IDENTITY, projection: "perspective",
  scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, near: 0.1, far: 1000,
};

describe("parseLayerComponentProperties", () => {
  it("fills defaults and clamps", () => {
    const parsed = parseLayerComponentProperties({ drawSize: [0, 300.4], pivot: { x: 0, y: 1 }, pixelsPerUnit: -2, space: "screen", backgroundColor: [2, 0.5, -1] });
    expect(parsed.drawSize).toEqual([500, 300]);
    expect(parsed.pivot).toEqual([0, 1]);
    expect(parsed.pixelsPerUnit).toBe(1);
    expect(parsed.space).toBe("screen");
    expect(parsed.backgroundColor).toEqual([1, 0.5, 0, 1]);
    expect(parsed.receiveInput).toBe(true);
    expect(parsed.updateRate).toBe("everyFrame");
    expect(parseLayerComponentProperties({}).backgroundColor).toEqual([0, 0, 0, 0]);
  });

  it("prefers the Class when both sources are set", () => {
    expect(layerComponentSource(parseLayerComponentProperties({ layerActorClassId: "Badge", layerAssetGuid: "hud" })))
      .toEqual({ kind: "class", classId: "Badge" });
    expect(layerComponentSource(parseLayerComponentProperties({ layerAssetGuid: " hud " }))).toEqual({ kind: "asset", assetGuid: "hud" });
    expect(layerComponentSource(parseLayerComponentProperties({ layerActorClassId: "" }))).toBeNull();
  });
});

describe("layer component geometry", () => {
  const props = parseLayerComponentProperties({ drawSize: [400, 200], pivot: [0.5, 0.5], pixelsPerUnit: 100 });

  it("sizes the quad by Draw Size over Pixels per Unit, moved by the pivot", () => {
    expect(layerComponentQuad(props)).toEqual({ width: 4, height: 2, offsetX: 0, offsetY: 0 });
    expect(layerComponentQuad({ ...props, pivot: [0, 0] })).toEqual({ width: 4, height: 2, offsetX: 2, offsetY: -1 });
  });

  it("hits the front of the quad and reports the canvas point", () => {
    const pose = { position: { x: 0, y: 0, z: 5 }, rotation: IDENTITY, scale: ONE };
    const ray = deprojectViewRay({ x: 60, y: 50 }, { width: 100, height: 100 }, VIEW);
    const hit = layerComponentRayHit(ray, pose, props)!;
    // The cursor ray reaches (1, 0) at depth 5: a quarter of the quad's 4 units right of its centre.
    expect(hit.front).toBe(true);
    expect(hit.u).toBeCloseTo(0.75);
    expect(hit.v).toBeCloseTo(0.5);
    expect(hit.location.z).toBeCloseTo(5);
  });

  it("maps u and v across a quad facing the ray and misses outside it", () => {
    const pose = { position: { x: 0, y: 0, z: 5 }, rotation: IDENTITY, scale: ONE };
    const ray = (x: number, y: number) => ({ origin: { x, y, z: 0 }, direction: { x: 0, y: 0, z: 1 }, end: { x, y, z: 100 } });
    const centre = layerComponentRayHit(ray(0, 0), pose, props)!;
    expect([centre.u, centre.v, centre.distance]).toEqual([0.5, 0.5, 5]);
    const topLeft = layerComponentRayHit(ray(-1.9, 0.9), pose, props)!;
    expect(topLeft.u).toBeCloseTo(0.025);
    expect(topLeft.v).toBeCloseTo(0.05);
    expect(layerComponentRayHit(ray(2.1, 0), pose, props)).toBeNull();
    // Scale stretches the quad.
    expect(layerComponentRayHit(ray(3, 0), { ...pose, scale: { x: 2, y: 1, z: 1 } }, props)!.u).toBeCloseTo(0.875);
  });

  it("misses the back of a one-sided quad and mirrors the back of a two-sided one", () => {
    const pose = { position: { x: 0, y: 0, z: 5 }, rotation: IDENTITY, scale: ONE };
    const back = { origin: { x: -1, y: 0, z: 10 }, direction: { x: 0, y: 0, z: -1 }, end: { x: -1, y: 0, z: 0 } };
    expect(layerComponentRayHit(back, pose, props)).toBeNull();
    const hit = layerComponentRayHit(back, pose, { ...props, twoSided: true })!;
    expect(hit.front).toBe(false);
    expect(hit.u).toBeCloseTo(0.75);
  });

  it("stops at the ray's end", () => {
    const pose = { position: { x: 0, y: 0, z: 5 }, rotation: IDENTITY, scale: ONE };
    expect(layerComponentRayHit({ origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 }, end: { x: 0, y: 0, z: 4 } }, pose, props)).toBeNull();
  });

  it("puts canvas points in layer units (design pixels) through the hosted canvas", () => {
    const canvas = layerComponentCanvasRect(layerComponentCanvasDesign([400, 200]));
    expect(canvas).toEqual({ width: 400, height: 200, center: [0, 0] });
    expect(layerComponentCanvasToLayer(canvas, 0, 0)).toEqual({ x: -200, y: 100 });
    const topLeftRoot = layerComponentCanvasRect(layerComponentCanvasDesign([400, 200], "topLeft"));
    expect(layerComponentCanvasToLayer(topLeftRoot, 0, 0)).toEqual({ x: 0, y: 0 });
  });
});

describe("projectViewPoint", () => {
  it("is the inverse of deprojectViewRay", () => {
    const view: CameraView = { ...VIEW, position: { x: 1, y: 2, z: -3 }, rotation: { x: 0, y: Math.sin(0.2), z: 0, w: Math.cos(0.2) }, scaleX: 0.8 };
    const ray = deprojectViewRay({ x: 30, y: 70 }, { width: 200, height: 100 }, view);
    const point = { x: ray.origin.x + ray.direction.x * 7, y: ray.origin.y + ray.direction.y * 7, z: ray.origin.z + ray.direction.z * 7 };
    const projected = projectViewPoint(point, { width: 200, height: 100 }, view);
    expect(projected.x).toBeCloseTo(30);
    expect(projected.y).toBeCloseTo(70);
    expect(projected.inFront).toBe(true);
  });

  it("hides points behind the camera and past Max Draw Distance", () => {
    expect(layerComponentScreenPoint({ x: 0, y: 0, z: -2 }, { width: 100, height: 100 }, VIEW, 0)).toBeNull();
    expect(layerComponentScreenPoint({ x: 0, y: 0, z: 20 }, { width: 100, height: 100 }, VIEW, 10)).toBeNull();
    expect(layerComponentScreenPoint({ x: 0, y: 0, z: 5 }, { width: 100, height: 100 }, VIEW, 10)).toEqual({ x: 50, y: 50, depth: 5, distance: 5 });
  });

  it("has nothing behind a 2D view, unlike an orthographic view of a 3D Scene", () => {
    const orthographic: CameraView = { ...VIEW, projection: "orthographic", scaleX: 0.01, scaleY: 0.01 };
    const twoD = withTwoDDepthReach(orthographic);
    for (const z of [0, -1000]) {
      const point = { x: 50, y: 0, z };
      expect(layerComponentScreenPoint(point, { width: 100, height: 100 }, twoD, 0)).toMatchObject({ x: 75, y: 50, depth: z });
      expect(layerComponentScreenPoint(point, { width: 100, height: 100 }, orthographic, 0)).toBeNull();
    }
  });

  it("maps a screen pixel onto a Screen component's canvas from its pivot", () => {
    const props = parseLayerComponentProperties({ drawSize: [200, 100], pivot: [0.5, 1] });
    // The pivot (bottom centre) shows at (400, 300); two canvas pixels per design pixel.
    expect(layerComponentScreenCanvasPoint({ x: 400, y: 300 }, { x: 400, y: 300 }, props, 2)).toEqual({ u: 0.5, v: 1 });
    expect(layerComponentScreenCanvasPoint({ x: 200, y: 100 }, { x: 400, y: 300 }, props, 2)).toEqual({ u: 0, v: 0 });
  });
});

describe("layerComponentTargetSize", () => {
  it("keeps Draw Size and scales an oversized one down uniformly", () => {
    expect(layerComponentTargetSize([500, 300])).toEqual({ width: 500, height: 300 });
    expect(layerComponentTargetSize([8192, 1024])).toEqual({ width: 4096, height: 512 });
    expect(layerComponentTargetSize([4096, 4096], 8192)).toEqual({ width: 2896, height: 2896 });
    // At the device's raster scale: two texels per design pixel, within the same limits.
    expect(layerComponentTargetSize([200, 60], 8192, 2)).toEqual({ width: 400, height: 120 });
    expect(layerComponentTargetSize([4096, 512], 8192, 2)).toEqual({ width: 4096, height: 512 });
  });
});
