import { describe, expect, it } from "vitest";
import { createDefaultBlendSpacePayload, createDefaultSpriteBlendSpacePayload, type BlendSpacePayload, type SpriteBlendSpacePayload } from "@haptic/assets";
import { animClipCatalogFromAssets } from "./anim-clip-catalog";
import { BlendSpacePreviewSession } from "./blend-space-preview-session";
import {
  addBlendSpaceSample,
  blendSpaceAxisCentre,
  blendSpaceNodeDataOf,
  blendSpacePreviewPoint,
  moveBlendSpaceSample,
  patchBlendSpaceAxis,
  removeBlendSpaceSample,
  setBlendSpaceAxisCount,
  snapToBlendSpaceGrid,
} from "./blend-space-editing";

const speedAxis = { name: "Speed", min: 0, max: 6, gridDivisions: 6, smoothingSeconds: 0, wrap: false };
const directionAxis = { name: "Direction", min: -180, max: 180, gridDivisions: 8, smoothingSeconds: 0, wrap: true };

function twoAxes(): BlendSpacePayload {
  return { skeletonGuid: "rig", previewModelGuid: null, axes: [speedAxis, directionAxis], samples: [], eventMode: "highestWeight" };
}

describe("snapToBlendSpaceGrid", () => {
  it.each([
    [2.4, 2],
    [2.6, 3],
    [-1, 0],
    [9, 6],
  ])("snaps %d to %d on a 0–6 axis of 6 divisions", (value, expected) => {
    expect(snapToBlendSpaceGrid(speedAxis, value)).toBe(expected);
  });

  it("snaps to steps that are not whole numbers without float noise", () => {
    expect(snapToBlendSpaceGrid({ ...speedAxis, max: 1, gridDivisions: 10 }, 0.31)).toBe(0.3);
    expect(snapToBlendSpaceGrid(directionAxis, 50)).toBe(45);
  });
});

describe("Blend Space samples", () => {
  it("adds an Animation snapped to the grid, with Rate Scale 1", () => {
    const payload = addBlendSpaceSample(twoAxes(), "walk", { x: 2.3, y: 100 });
    expect(payload.samples).toEqual([{ animationGuid: "walk", x: 2, y: 90, rateScale: 1 }]);
  });

  it("keeps y at 0 on one axis", () => {
    expect(addBlendSpaceSample(createDefaultBlendSpacePayload("rig"), "walk", { x: 420, y: 50 }).samples[0]).toMatchObject({ x: 400, y: 0 });
  });

  it("moves a sample snapped to the grid, and returns the same payload when the snap does not change it", () => {
    const placed = addBlendSpaceSample(twoAxes(), "walk", { x: 2, y: 0 });
    const moved = moveBlendSpaceSample(placed, 0, { x: 4.9, y: -50 });
    expect(moved.samples[0]).toMatchObject({ x: 5, y: -45 });
    expect(moveBlendSpaceSample(moved, 0, { x: 5.1, y: -40 })).toBe(moved);
    expect(moveBlendSpaceSample(moved, 3, { x: 1, y: 1 })).toBe(moved);
  });

  it("removes a sample by index", () => {
    const payload = addBlendSpaceSample(addBlendSpaceSample(twoAxes(), "walk", { x: 2, y: 0 }), "run", { x: 6, y: 0 });
    expect(removeBlendSpaceSample(payload, 0).samples.map((sample) => sample.animationGuid)).toEqual(["run"]);
  });
});

describe("Blend Space axes", () => {
  it("adds a Direction axis with samples at its centre, and drops it back to one axis keeping X", () => {
    const one = addBlendSpaceSample(createDefaultBlendSpacePayload("rig"), "walk", { x: 200, y: 0 });
    const two = setBlendSpaceAxisCount(one, 2);
    expect(two.axes[1]).toMatchObject({ name: "Direction", min: -180, max: 180, wrap: true });
    // The one-axis Grid draws samples on the middle line; they stay there, at 0°.
    expect(two.samples[0]).toMatchObject({ x: 200, y: 0 });
    const back = setBlendSpaceAxisCount(two, 1);
    expect(back.axes).toHaveLength(1);
    expect(back.samples[0]).toMatchObject({ x: 200, y: 0 });
    expect(setBlendSpaceAxisCount(back, 1)).toBe(back);
  });

  it("gives a Sprite Blend Space, whose one axis is Direction, a Speed axis as its second", () => {
    const two = setBlendSpaceAxisCount(createDefaultSpriteBlendSpacePayload(), 2);
    expect(two.axes.map((axis) => axis.name)).toEqual(["Direction", "Speed"]);
    expect(two.axes[1]).toMatchObject({ min: 0, max: 500, wrap: false });
  });

  it("changes an axis but refuses an empty or reversed range", () => {
    const payload = twoAxes();
    expect(patchBlendSpaceAxis(payload, 1, { name: "Turn", smoothingSeconds: 0.25 }).axes[1]).toMatchObject({ name: "Turn", smoothingSeconds: 0.25 });
    expect(patchBlendSpaceAxis(payload, 0, { max: 0 })).toBe(payload);
    expect(patchBlendSpaceAxis(payload, 0, { min: 7 })).toBe(payload);
    expect(patchBlendSpaceAxis(payload, 0, { gridDivisions: 2.6 }).axes[0].gridDivisions).toBe(3);
  });
});

describe("blendSpaceAxisCentre", () => {
  it.each([
    [{ ...directionAxis }, 0],
    [{ ...speedAxis }, 3],
    // Three divisions of 0–6 put grid lines at 2 and 4, not at 3: the centre rounds up to the line at 4.
    [{ ...speedAxis, gridDivisions: 3 }, 4],
  ])("puts %o's centre on a grid line at %d", (axis, expected) => {
    expect(blendSpaceAxisCentre(axis)).toBe(expected);
  });
});

describe("blendSpacePreviewPoint", () => {
  it("starts at the first axis's minimum and the second axis's centre until the point is placed", () => {
    expect(blendSpacePreviewPoint(twoAxes(), null)).toEqual({ x: 0, y: 0 });
    expect(blendSpacePreviewPoint(createDefaultBlendSpacePayload(null), null)).toEqual({ x: 0, y: 0 });
    expect(blendSpacePreviewPoint(twoAxes(), { x: 3, y: 10 })).toEqual({ x: 3, y: 10 });
  });
});

describe("blendSpaceNodeDataOf", () => {
  const clips = (type: string, payloads: Record<string, unknown>) => new Map(animClipCatalogFromAssets(
    Object.entries(payloads).map(([guid, payload]) => ({ header: { guid, type, name: guid, payload } })),
  ).map((entry) => [entry.guid, entry]));
  const step = { id: "e", name: "Step", timeMs: 300, durationMs: 0, triggerWeight: 0.5, action: null };

  it("plays each sample as a game does: its clip and Duration, events, root motion bone and additive base", () => {
    const payload: BlendSpacePayload = {
      ...twoAxes(),
      eventMode: "all",
      samples: [
        { animationGuid: "walk", x: 2, y: 0, rateScale: 1 },
        { animationGuid: "gone", x: 4, y: 0, rateScale: 1 },
        { animationGuid: "run", x: 6, y: 90, rateScale: 0.5 },
      ],
    };
    expect(blendSpaceNodeDataOf(payload, "3d", clips("Animation", {
      // A stored header names the root motion's bone only.
      walk: { clipName: "Walk", durationMs: 1200, events: [step], rootMotionBone: "hips" },
      run: { clipName: "Run", additive: { base: "firstFrame" } },
    }))).toEqual({
      axes: [
        { min: 0, max: 6, wrap: false, smoothingSeconds: 0 },
        { min: -180, max: 180, wrap: true, smoothingSeconds: 0 },
      ],
      samples: [
        {
          animationGuid: "walk", clipName: "Walk", durationMs: 1200, x: 2, y: 0, rateScale: 1,
          events: [expect.objectContaining({ name: "Step", timeMs: 300 })], rootMotion: { bone: "hips" },
        },
        {
          animationGuid: "run", clipName: "Run", durationMs: 1000, x: 6, y: 90, rateScale: 0.5,
          additive: { base: "clip", clipAssetGuid: "run", clipName: "Run", normalisedTime: 0 },
        },
      ],
      eventMode: "all",
    });
  });

  it("fires the samples' events in the Preview, as Event Mode chooses", () => {
    const play = (eventMode: BlendSpacePayload["eventMode"]) => {
      const session = new BlendSpacePreviewSession("3d");
      session.setBlendSpace(blendSpaceNodeDataOf(
        { ...createDefaultBlendSpacePayload("rig"), eventMode, samples: [{ animationGuid: "walk", x: 0, y: 0, rateScale: 1 }] },
        "3d",
        clips("Animation", { walk: { clipName: "Walk", durationMs: 1000, events: [{ ...step, timeMs: 50 }] } }),
      ));
      session.advanceRealTime(0.08);
      return session.firedEvents()?.map((event) => event.name) ?? [];
    };
    expect(play("highestWeight")).toEqual(["Step"]);
    expect(play("none")).toEqual([]);
  });

  it("fills a Sprite Animation's length and frame events, and carries the hysteresis and Keep Time", () => {
    const data = blendSpaceNodeDataOf(
      {
        axes: [{ name: "Speed", min: 0, max: 1, gridDivisions: 2, smoothingSeconds: 0, wrap: false }],
        samples: [
          { animationGuid: "idle", x: 0, y: 0, rateScale: 1 },
          { animationGuid: "gone", x: 1, y: 0, rateScale: 1 },
        ],
        hysteresis: 0.1,
        keepTime: false,
      } as SpriteBlendSpacePayload,
      "2d",
      clips("SpriteAnimation", { idle: { frameDurationMs: 250, frames: [{ textureGuid: "t", events: [{ id: "e", name: "Blink", triggerWeight: 0, action: null }] }] } }),
    );
    expect(data.samples).toEqual([{
      animationGuid: "idle", clipName: "", durationMs: 250, x: 0, y: 0, rateScale: 1, events: [expect.objectContaining({ name: "Blink", timeMs: 0 })],
    }]);
    expect(data).toMatchObject({ hysteresis: 0.1, keepTime: false });
  });
});
