import { describe, expect, it } from "vitest";
import type { SerializedComponent, ViewportMode } from "@haptic/core";
import { cameraPropertyRows } from "./camera-property-rows";

const camera = (projectionMode: string): SerializedComponent =>
  ({ id: "lens", classId: "CameraComponent", properties: { projectionMode, nearClip: 10, farClip: 1000 } });

const labels = (projectionMode: string, viewportMode?: ViewportMode) => cameraPropertyRows("a", camera(projectionMode), () => {}, {
  sortingLayers: [], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "2d", onPickAsset: () => {}, viewportMode,
}).map((row) => row.label);

describe("Camera clip plane rows", () => {
  it("hides Near Clip and Far Clip only for an orthographic camera in a 2D Scene, which fits its planes to the content", () => {
    expect(labels("orthographic", "2d")).not.toContain("Near Clip");
    expect(labels("orthographic", "2d")).not.toContain("Far Clip");
    for (const [projection, mode] of [["perspective", "2d"], ["orthographic", "3d"], ["orthographic", undefined]] as const) {
      expect(labels(projection, mode)).toEqual(expect.arrayContaining(["Near Clip", "Far Clip"]));
    }
  });
});
