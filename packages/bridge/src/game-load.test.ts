import { expect, it } from "vitest";
import { gameLoadControl, type GameLoad } from "./game-load";

it("starts a game with the fields a host has and leaves the others out", () => {
  const load = { sceneAssetGuid: "level", frameCap: 0, traceDebugDraw: false, timelineClipAssets: undefined, audioMixer: null } as unknown as GameLoad;
  // 0, false and null are values; only `undefined` says that the host sends none.
  expect(Object.entries(gameLoadControl(load))).toEqual([["type", "load"], ["sceneAssetGuid", "level"], ["frameCap", 0], ["traceDebugDraw", false], ["audioMixer", null]]);
});

it("does not compile for a host that forgets a field", () => {
  const forgetting = (load: Omit<GameLoad, "timelineClipAssets">) =>
    // @ts-expect-error An exported game once started without its Timeline Clips, because nothing asked for them.
    gameLoadControl(load);
  expect(forgetting).toBeTypeOf("function");
});
