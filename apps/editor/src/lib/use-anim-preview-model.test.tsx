import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAnimPreviewModel } from "./use-anim-preview-model";

const animation = (guid: string, modelGuid: string, clipName: string, rest: object = {}) =>
  ({ path: `assets/${guid}.animation.hasset`, header: { guid, name: guid, type: "Animation", payload: { modelGuid, clipName, skeletonGuid: "rig", ...rest } } });
const assets = [
  { path: "assets/hero.model.hasset", header: { guid: "hero", name: "Hero", type: "Model", payload: { skeletonGuid: "rig" } } },
  animation("idle", "hero", "Idle"),
  animation("flinch", "hero", "Flinch", { additive: { base: "animation", animationGuid: "guard" } }),
  animation("guard", "poses", "Guard"),
];
const registry = { list: () => assets, getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid) };

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({ assetRegistry: registry })));

// The hook reads the Model's file: unmounted, that read ends without rendering after the test.
afterEach(cleanup);

it("loads the base Animation an additive one is a change from, once, beside the ones it is asked for", () => {
  const clips = (animationGuids: string[]) =>
    renderHook(() => useAnimPreviewModel({ skeletonGuid: "rig", animationGuids, previewModelGuid: null })).result.current.clips;
  const guard = { animationGuid: "guard", clipName: "Guard", source: { kind: "bind", modelGuid: "poses" } };
  expect(clips(["idle"]).map((clip) => clip.animationGuid)).toEqual(["idle"]);
  expect(clips(["idle", "flinch"])).toEqual([
    { animationGuid: "idle", clipName: "Idle", source: { kind: "own" } },
    { animationGuid: "flinch", clipName: "Flinch", source: { kind: "own" } },
    guard,
  ]);
  expect(clips(["guard", "flinch"]).map((clip) => clip.animationGuid)).toEqual(["guard", "flinch"]);
});
