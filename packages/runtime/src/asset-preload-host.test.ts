import { expect, it, vi } from "vitest";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import { createAssetPreloadHost } from "./asset-preload-host";

it("lets go of a load that ends well after its preload was dropped, and answers nothing", async () => {
  const posted: ControlMessage[] = [];
  let finish!: (release: () => void) => void;
  const host = createAssetPreloadHost({
    worker: () => ({ postControl: (control) => { posted.push(control); } }), runtime: () => null, ready: () => false, unavailable: "",
    // A loader that does not listen to its signal.
    load: () => new Promise((resolve) => { finish = resolve; }),
    failure: () => ({ error: "" }), started: () => {}, loaded: () => { throw new Error("not loaded any more"); }, failing: () => {}, dropped: () => {}, repeated: "ignore", waitersFirst: true,
  });
  const release = vi.fn();
  host.receive({ type: "assetPreload", preloadId: "a", ownerId: "actor", assetGuids: ["enemy"], priority: "preload" } as CommandMessage);
  host.receive({ type: "assetPreloadRelease", preloadId: "a" } as CommandMessage);
  finish(release);
  await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  expect(posted).toEqual([]);
});
