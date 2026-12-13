import { describe, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { createPlayNavigationOverlay } from "./play-navigation-overlay";

describe("createPlayNavigationOverlay", () => {
  it("labels agent speed in metres per second, in half steps, so jitter reuses the label", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayNavigationOverlay(scene);
    const agent = {
      actorGuid: "guard", actorName: "Guard", position: { x: 0, y: 0, z: 0 },
      velocity: { x: 350, y: 0, z: 0 }, radius: 50, height: 200, target: null, path: [], state: "moving",
    };
    const label = () => scene.getMeshByName("playConsoleViz:nav:guard:label")!;
    const update = (speed: number) => overlay.applyCommand({
      type: "debugNavigation", world: "3d", agents: [{ ...agent, velocity: { x: speed, y: 0, z: 0 } }],
    });
    try {
      overlay.applyCommand({ type: "setShowNavAgent", enabled: true });
      update(350);
      const first = label();
      expect(first.metadata.label).toContain("3.5 m/s");
      // Crowd steering wobbles the speed a little every update.
      update(330);
      update(370);
      expect(label().uniqueId).toBe(first.uniqueId);
      update(250);
      expect(label().metadata.label).toContain("2.5 m/s");
      update(0);
      expect(label().metadata.label).toContain("0.0 m/s");
      // A slow walk after standing still is not labelled as stopped.
      update(40);
      expect(label().metadata.label).toContain("0.5 m/s");
    } finally {
      overlay.dispose();
      engine.dispose();
    }
  });
});
