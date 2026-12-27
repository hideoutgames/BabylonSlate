import { setHostedFileVersion } from "@haptic/render";
import { afterEach, expect, it } from "vitest";
import { pageBuildId, pageFileUrl, pageIsOutdated } from "./build-id";

afterEach(() => setHostedFileVersion(""));

it("reads the build a web page names its player by, and none from any other module URL", () => {
  expect(pageBuildId("https://game.example/play/player.js?v=0f1e2d")).toBe("0f1e2d");
  expect(pageBuildId("app://game/player.js")).toBe("");
  // The dev server marks modules with its own queries.
  expect(pageBuildId("http://localhost:5174/src/main.ts?v=77")).toBe("");
});

it("asks for a fixed-name file by the page's build", () => {
  expect(pageFileUrl("havok/HavokPhysics.wasm", "https://game.example/play/")).toBe("https://game.example/play/havok/HavokPhysics.wasm");
  setHostedFileVersion("0f1e2d");
  expect(pageFileUrl("game.json", "https://game.example/play/index.html?from=ad")).toBe("https://game.example/play/game.json?v=0f1e2d");
});

it("loads an outdated page again once", () => {
  expect(pageIsOutdated("old", "new", "navigate")).toBe(true);
  expect(pageIsOutdated("old", "new", "reload")).toBe(false);
  expect(pageIsOutdated("new", "new", "navigate")).toBe(false);
  // Desktop and mobile games and Preview Builds name no build.
  expect(pageIsOutdated("", "new", "navigate")).toBe(false);
  expect(pageIsOutdated("old", undefined, "navigate")).toBe(false);
});
