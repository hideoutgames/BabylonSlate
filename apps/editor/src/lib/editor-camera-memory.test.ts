import { describe, expect, it } from "vitest";
import type { EditorCameraSessionState } from "@haptic/render/editor-camera-state";
import { EditorCameraMemory, MAX_REMEMBERED_EDITOR_CAMERAS } from "./editor-camera-memory";

function pose(x: number): EditorCameraSessionState {
  return {
    pose3d: { target: { x, y: 1, z: 2 }, alpha: 0.5, beta: 1.2, radius: 3000 },
    pose2d: { target: { x: -x, y: 4, z: 0 }, orthoHalfHeight: 3, pixelZoom: 2 },
  };
}

describe("EditorCameraMemory", () => {
  it("round-trips its poses through the layout.json field", () => {
    const memory = new EditorCameraMemory();
    memory.set("scene-guid", pose(1));
    memory.set("layer-guid", pose(2));

    const reread = new EditorCameraMemory(JSON.parse(JSON.stringify(memory.toLayout())));

    expect(reread.get("scene-guid")).toEqual(pose(1));
    expect(reread.get("layer-guid")).toEqual(pose(2));
    expect(reread.get("other-guid")).toBeNull();
  });

  it("writes no field when nothing is remembered", () => {
    expect(new EditorCameraMemory().toLayout()).toBeUndefined();
  });

  it("ignores stored entries that are not a usable pose", () => {
    const memory = new EditorCameraMemory({
      good: pose(1),
      nan: { pose3d: { ...pose(1).pose3d, radius: Number.NaN }, pose2d: null },
      zeroZoom: { pose3d: null, pose2d: { ...pose(1).pose2d, orthoHalfHeight: 0 } },
      junk: "camera",
    });
    expect(memory.toLayout()).toEqual({ good: pose(1) });
    expect(new EditorCameraMemory("not an object").toLayout()).toBeUndefined();
  });

  it("keeps a copy, so later changes to the written pose do not reach it", () => {
    const memory = new EditorCameraMemory();
    const written = pose(1);
    memory.set("scene-guid", written);
    written.pose3d!.target.x = 99;
    expect(memory.get("scene-guid")).toEqual(pose(1));
  });

  it("drops the least recently written cameras beyond its bound", () => {
    const memory = new EditorCameraMemory();
    for (let index = 0; index < MAX_REMEMBERED_EDITOR_CAMERAS; index += 1) memory.set(`guid-${index}`, pose(index));
    // Rewriting the oldest makes it the newest, so the second-oldest goes first.
    memory.set("guid-0", pose(0));
    memory.set("new-guid", pose(-1));

    const kept = Object.keys(memory.toLayout()!);
    expect(kept).toHaveLength(MAX_REMEMBERED_EDITOR_CAMERAS);
    expect(memory.get("guid-1")).toBeNull();
    expect(memory.get("guid-0")).toEqual(pose(0));
    expect(memory.get("new-guid")).toEqual(pose(-1));
  });
});
