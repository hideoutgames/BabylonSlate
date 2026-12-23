import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { createDefaultScene, type SerializedScene } from "@haptic/core";
import { useOpenSceneClips } from "./use-open-scene-clips";

const clip = { id: "intro" } as unknown as NonNullable<SerializedScene["timelineClips"]>[number];

it("stays the same while an edit changes anything but a Scene's clips, and follows those", () => {
  const scene: SerializedScene = { ...createDefaultScene(), timelineClips: [clip] };
  const open = (content: SerializedScene) => [{ ref: { kind: "scene" as const, path: "assets/Level.scene.hasset" }, content }];
  const { result, rerender } = renderHook(({ documents }) => useOpenSceneClips(documents), { initialProps: { documents: open(scene) } });
  const first = result.current;
  rerender({ documents: open({ ...scene, script: { nodes: [], edges: [] } }) });
  expect(result.current).toBe(first);
  rerender({ documents: open({ ...scene, timelineClips: [] }) });
  expect(result.current).not.toBe(first);
  expect((result.current[0]!.content as SerializedScene).timelineClips).toEqual([]);
  rerender({ documents: [] });
  expect(result.current).toEqual([]);
});
