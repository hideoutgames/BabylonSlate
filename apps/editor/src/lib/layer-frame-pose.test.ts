import { expect, it } from "vitest";
import { layerFramePose } from "./layer-frame-pose";

const FRAME = { width: 1920, height: 1080, center: [40, -20] as const };

it.each([
  // A wide view is bound by the frame's height, a tall one by its width.
  ["wide", { clientWidth: 2400, clientHeight: 900 }, 594],
  ["tall", { clientWidth: 600, clientHeight: 900 }, 1584],
])("shows a whole frame in a %s view, centred, in both zoom readings", (_, canvas, halfHeight) => {
  const { pose3d, pose2d } = layerFramePose(FRAME, canvas);
  expect(pose3d).toBeNull();
  expect(pose2d!.target).toEqual({ x: 40, y: -20, z: 0 });
  expect(pose2d!.orthoHalfHeight).toBeCloseTo(halfHeight, 6);
  // Both axes hold the frame.
  expect(pose2d!.orthoHalfHeight).toBeGreaterThan(FRAME.height / 2);
  expect(pose2d!.orthoHalfHeight * canvas.clientWidth / canvas.clientHeight).toBeGreaterThan(FRAME.width / 2);
  // Pixel-Perfect Mode's zoom shows the same half-height in this view.
  expect(canvas.clientHeight / (2 * pose2d!.pixelZoom)).toBeCloseTo(halfHeight, 6);
});
