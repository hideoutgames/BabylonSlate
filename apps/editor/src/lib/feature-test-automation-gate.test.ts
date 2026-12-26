import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { featureTestAutomationAllowed } from "./feature-test-automation-gate";

describe("featureTestAutomationAllowed", () => {
  beforeEach(() => { vi.stubGlobal("Capacitor", { getPlatform: () => "ios" }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  // A build outside distribution carries no manifest, whatever its native configuration (the dev app is a Release one).
  it.each([
    ["a build outside distribution", null, true],
    ["a test-channel distribution build", { channel: "test" }, true],
    ["a release-channel distribution build", { channel: "release" }, false],
  ])("answers for %s", (_, identity, allowed) => {
    vi.stubGlobal("__HAPTIC_BUILD__", identity);
    expect(featureTestAutomationAllowed()).toBe(allowed);
  });

  it.each(["web", "android"])("is off on %s", (platform) => {
    vi.stubGlobal("Capacitor", { getPlatform: () => platform });
    vi.stubGlobal("__HAPTIC_BUILD__", null);
    expect(featureTestAutomationAllowed()).toBe(false);
  });
});
