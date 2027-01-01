import { setHostedFileVersion } from "@haptic/render";
import { afterEach, expect, it, vi } from "vitest";
import { debugMemoryUrl } from "./debug-memory-loader";

afterEach(() => { setHostedFileVersion(""); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("asks for the counters' file by the page's build, so that an updated game on a host never runs the old one", () => {
  vi.stubEnv("DEV", false);
  vi.stubGlobal("document", { baseURI: "https://game.example/play/index.html?from=ad" });
  expect(debugMemoryUrl()).toBe("https://game.example/play/player-debug-memory.js");
  setHostedFileVersion("0f1e2d");
  expect(debugMemoryUrl()).toBe("https://game.example/play/player-debug-memory.js?v=0f1e2d");
});
