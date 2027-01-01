import { expect, it } from "vitest";
import { startupSceneAdvice } from "./startup-scene-advice";

it("tells an unset Startup Scene from one the editor cannot find, such as one in a disabled plugin", () => {
  for (const unset of [null, undefined, "", "  "]) expect(startupSceneAdvice(unset)).toBe("Set Startup Scene in Project Settings.");
  expect(startupSceneAdvice("scene")).toBe("The Startup Scene is missing or in a disabled plugin. Enable the plugin, or choose another Scene in Project Settings.");
});
